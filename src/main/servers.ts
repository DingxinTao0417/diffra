// The machines besides this one (design §3, Machines): the SSH servers kept in the desktop store and the WSL distros
// found on this machine, each with its Machine, its connection state and its last error, and the questions their
// connections ask (machine-prompts.ts). An alias is resolved from `~/.ssh/config` each time it connects, so edits
// there apply; a typed host takes the config's settings for that host too (`Host *` defaults, ProxyJump), with the
// port, user and key file the user gave. The SSH view lists them; remote workspaces' sessions run on their machines
// through `handle`, which follows a server's edits.
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { join } from "node:path";
import {
	type ConnectionState,
	distroId,
	type ImportableHosts,
	type PromptAnswer,
	type RemoteFolder,
	type ServerSpec,
	type ServersView,
	type ServerTest,
	type ServerView,
	type WslView,
} from "../shared/servers.ts";
import { type Machine, runChecked } from "./machine.ts";
import { MachinePrompts } from "./machine-prompts.ts";
import { concreteAliases, hasAlias, parseJump, readSshConfig, resolveHost } from "./ssh-config.ts";
import { localUser, SshConnection, type SshEndpoint, type SshRoute } from "./ssh-connection.ts";
import { SshMachine } from "./ssh-machine.ts";
import type { DesktopStore, StoredServer } from "./store.ts";
import type { SpawnPty } from "./terminal-service.ts";
import { listDistros, type SpawnWsl, type WslDistros, WslMachine } from "./wsl-machine.ts";

export interface ServersOptions {
	store: DesktopStore;
	/** The user's `~/.ssh`: config, known_hosts and the default key files. */
	sshDir: string;
	/** The user's home folder, for `~` in the ssh config. */
	home: string;
	/** The ssh agent to ask for keys when the config names none (`defaultAgent`), or null for none. */
	agent: string | null;
	/** Starts wsl.exe; null where there is no WSL (macOS). */
	spawnWsl: SpawnWsl | null;
	spawnPty: SpawnPty;
	/** How long a question waits for the user before the connection gives up. */
	promptTimeoutMs: number;
	/** The servers, their states, WSL or the open questions changed. */
	onChange: () => void;
}

// OpenSSH's default key files, tried in this order when the config names none.
const DEFAULT_KEYS = ["id_rsa", "id_ecdsa", "id_ecdsa_sk", "id_ed25519", "id_ed25519_sk", "id_dsa"];
// A folder of the folder picker lists this many entries.
const MAX_ENTRIES = 2000;

/** The agent OpenSSH would use: $SSH_AUTH_SOCK, else on Windows the OpenSSH agent's pipe when it runs. */
export function defaultAgent(platform: NodeJS.Platform): string | null {
	if (process.env.SSH_AUTH_SOCK) return process.env.SSH_AUTH_SOCK;
	const pipe = "\\\\.\\pipe\\openssh-ssh-agent";
	return platform === "win32" && existsSync(pipe) ? pipe : null;
}

/** The servers and distros. */
export class Servers {
	readonly prompts: MachinePrompts;
	private readonly options: ServersOptions;
	private readonly connections = new Map<string, { connection: SshConnection; machine: SshMachine }>();
	private readonly distroMachines = new Map<string, WslMachine>();
	private readonly distroStates = new Map<string, ConnectionState>();
	private readonly lastErrors = new Map<string, string>();
	private distros: WslDistros | null = null;

	constructor(options: ServersOptions) {
		this.options = options;
		this.prompts = new MachinePrompts(options.onChange, options.promptTimeoutMs);
	}

	/** The ssh config file. */
	get configFile(): string {
		return join(this.options.sshDir, "config");
	}

	/** What the settings page shows. */
	view(): ServersView {
		const { config } = this.readConfig();
		const servers = (this.options.store.state.servers ?? []).map(
			(server): ServerView => ({
				id: server.id,
				name: server.name,
				spec: server.spec,
				address: this.address(server.spec, config),
				state: this.connections.get(server.id)?.connection.state ?? { kind: "disconnected", reason: null },
				lastError: this.lastErrors.get(server.id) ?? null,
			}),
		);
		return { servers, wsl: this.wslView(), configFile: this.configFile, prompts: this.prompts.list() };
	}

	/** Looks for WSL's distros again (and the ssh config, which every view reads). */
	async refresh(): Promise<ServersView> {
		if (this.options.spawnWsl) {
			this.distros = await listDistros(this.options.spawnWsl);
			this.options.onChange();
		}
		return this.view();
	}

	/** The concrete aliases of the ssh config that are not servers yet. */
	importable(): ImportableHosts {
		const { config, errors } = this.readConfig();
		const added = new Set(this.stored().flatMap(({ spec }) => (spec.kind === "alias" ? [spec.alias] : [])));
		return {
			file: this.configFile,
			exists: existsSync(this.configFile),
			hosts: concreteAliases(config)
				.filter((alias) => !added.has(alias))
				.map((alias) => ({ alias, address: this.address({ kind: "alias", alias }, config) ?? alias })),
			errors,
		};
	}

	/** Adds a server; an alias is added once. */
	add(name: string, spec: ServerSpec): string {
		if (spec.kind === "alias" && this.stored().some((server) => sameAlias(server.spec, spec.alias))) {
			throw new Error(`${spec.alias} is added already.`);
		}
		const id = randomUUID();
		this.save([...this.stored(), { id, name: name.trim(), spec }]);
		return id;
	}

	/** Adds aliases of the ssh config, each named after itself; those added already or gone from it are refused. */
	importAliases(aliases: string[]): void {
		const { config } = this.readConfig();
		for (const alias of aliases) {
			if (!hasAlias(config, alias)) throw new Error(`${alias} is not a Host of ${this.configFile}.`);
		}
		const added = this.stored();
		const fresh = [...new Set(aliases)].filter((alias) => !added.some((server) => sameAlias(server.spec, alias)));
		this.save([
			...added,
			...fresh.map((alias) => ({ id: randomUUID(), name: alias, spec: { kind: "alias", alias } as const })),
		]);
	}

	/** Changes a server's name and how it is reached; a changed address disconnects it. */
	update(serverId: string, name: string, spec: ServerSpec): void {
		const current = this.requireServer(serverId);
		if (
			spec.kind === "alias" &&
			this.stored().some((server) => server.id !== serverId && sameAlias(server.spec, spec.alias))
		) {
			throw new Error(`${spec.alias} is added already.`);
		}
		if (JSON.stringify(current.spec) !== JSON.stringify(spec) || current.name !== name.trim()) this.forget(serverId);
		this.save(
			this.stored().map((server) => (server.id === serverId ? { ...server, name: name.trim(), spec } : server)),
		);
	}

	/** Removes a server after disconnecting it. */
	remove(serverId: string): void {
		this.requireServer(serverId);
		this.forget(serverId);
		this.lastErrors.delete(serverId);
		this.save(this.stored().filter((server) => server.id !== serverId));
	}

	/** The machine of a server or distro, by its id. */
	machine(id: string): Machine {
		const distro = this.distroName(id);
		if (distro !== null) return this.distroMachine(distro);
		return this.sshMachine(this.requireServer(id)).machine;
	}

	/**
	 * A machine for a session to keep: each call goes to the server's or distro's machine as it is then, so an edited
	 * server's next call uses its new address, and a removed one's fails.
	 */
	handle(id: string): Machine {
		const current = () => this.machine(id);
		return {
			kind: id.startsWith("wsl:") ? "wsl" : "ssh",
			facts: () => current().facts(),
			run: (command, options) => current().run(command, options),
			shell: (options) => current().shell(options),
			readFile: (path, maxBytes) => current().readFile(path, maxBytes),
			writeFile: (path, data) => current().writeFile(path, data),
			stat: (path) => current().stat(path),
			list: (path) => current().list(path),
			mkdir: (path) => current().mkdir(path),
			remove: (path, recursive) => current().remove(path, recursive),
			rename: (from, to) => current().rename(from, to),
			realPath: (path) => current().realPath(path),
			home: () => current().home(),
			hasCommand: (name) => current().hasCommand(name),
			close: () => current().close(),
		};
	}

	/** The name a server or distro is shown with. */
	name(id: string): string {
		const distro = this.distroName(id);
		return distro ?? this.requireServer(id).name;
	}

	/** Looks for WSL's distros once, when a distro's machine is wanted before the SSH view ever looked. */
	async ready(id: string): Promise<void> {
		if (id.startsWith("wsl:") && this.distros === null) await this.refresh();
	}

	/** Connects (now, whatever the wait after failures), runs `uname -a` and reports the system and home folder. */
	async test(id: string): Promise<ServerTest> {
		await this.connect(id);
		const machine = this.machine(id);
		const facts = await machine.facts();
		const uname = (await runChecked(machine, "uname -a", facts.home)).trim();
		return { uname, os: facts.os, home: facts.home };
	}

	/** Connects a server, or checks that a distro answers. */
	async connect(id: string): Promise<void> {
		const distro = this.distroName(id);
		if (distro === null) {
			await this.sshMachine(this.requireServer(id)).connection.connect();
			return;
		}
		this.setDistroState(id, { kind: "connecting" });
		try {
			await this.distroMachine(distro).facts();
			this.setDistroState(id, { kind: "connected" });
		} catch (error) {
			this.setDistroState(id, { kind: "failed", reason: error instanceof Error ? error.message : String(error) });
			throw error;
		}
	}

	disconnect(id: string): void {
		const distro = this.distroName(id);
		if (distro === null) {
			this.requireServer(id);
			this.connections.get(id)?.connection.disconnect();
			return;
		}
		this.distroMachines.get(distro)?.close();
		this.setDistroState(id, { kind: "disconnected", reason: null });
	}

	/** A folder of a machine for the folder picker (its home folder for null), folders first. */
	async listDir(id: string, path: string | null): Promise<RemoteFolder> {
		const machine = this.machine(id);
		const folder = await machine.realPath(path ?? (await machine.home()));
		const entries = await machine.list(folder);
		const rank = (kind: string) => (kind === "directory" ? 0 : 1);
		return {
			path: folder,
			entries: entries
				.map(({ name, kind }) => ({ name, kind }))
				.sort((a, b) => rank(a.kind) - rank(b.kind) || a.name.localeCompare(b.name))
				.slice(0, MAX_ENTRIES),
		};
	}

	/** Answers an open question. */
	answer(promptId: string, answer: PromptAnswer): void {
		this.prompts.answer(promptId, answer);
	}

	/** Ends every connection, as the app quits. */
	dispose(): void {
		for (const id of [...this.connections.keys()]) this.forget(id);
	}

	private stored(): StoredServer[] {
		return this.options.store.state.servers ?? [];
	}

	private save(servers: StoredServer[]): void {
		this.options.store.update((state) => ({ ...state, servers }));
		this.options.onChange();
	}

	private requireServer(serverId: string): StoredServer {
		const server = this.stored().find(({ id }) => id === serverId);
		if (!server) throw new Error(`No server ${serverId}.`);
		return server;
	}

	// Ends a server's connection and drops it, so the next use builds it from the stored server again.
	private forget(serverId: string): void {
		this.connections.get(serverId)?.machine.close();
		this.connections.delete(serverId);
	}

	private sshMachine(server: StoredServer): { connection: SshConnection; machine: SshMachine } {
		const existing = this.connections.get(server.id);
		if (existing) return existing;
		const connection = new SshConnection({
			serverId: server.id,
			name: server.name,
			route: () => this.route(server.spec),
			knownHosts: join(this.options.sshDir, "known_hosts"),
			prompts: this.prompts,
			onState: (state) => {
				const reason = state.kind === "failed" || state.kind === "disconnected" ? state.reason : null;
				if (reason) this.lastErrors.set(server.id, reason);
				this.options.onChange();
			},
		});
		const entry = { connection, machine: new SshMachine(connection) };
		this.connections.set(server.id, entry);
		return entry;
	}

	// Where a server is, read from the ssh config now.
	private route(spec: ServerSpec): SshRoute {
		const { config } = this.readConfig();
		const { home, sshDir } = this.options;
		const user = localUser();
		const name = spec.kind === "alias" ? spec.alias : spec.host;
		if (spec.kind === "alias" && !hasAlias(config, spec.alias)) {
			throw new Error(`${spec.alias} is no longer a Host of ${this.configFile}.`);
		}
		const resolved = resolveHost(config, name, home, user);
		const endpoint = (host: ReturnType<typeof resolveHost>, overrides: Partial<SshEndpoint>): SshEndpoint => ({
			host: host.host,
			port: host.port,
			user: host.user ?? user,
			identityFiles:
				host.identityFiles.length > 0 ? host.identityFiles : DEFAULT_KEYS.map((key) => join(sshDir, key)),
			agent: this.agentFor(host.identityAgent, host.identitiesOnly && host.identityFiles.length > 0),
			...overrides,
		});
		const target =
			spec.kind === "alias"
				? endpoint(resolved, {})
				: endpoint(resolved, {
						host: spec.host,
						port: spec.port,
						...(spec.user ? { user: spec.user } : {}),
						...(spec.identityFile ? { identityFiles: [this.expandHome(spec.identityFile)] } : {}),
					});
		const jumps = resolved.jumps.map((hop) => {
			const parsed = parseJump(hop);
			return endpoint(resolveHost(config, parsed.host, home, user), {
				...(parsed.user ? { user: parsed.user } : {}),
				...(parsed.port ? { port: parsed.port } : {}),
			});
		});
		return { jumps, target };
	}

	// The agent for a host: its IdentityAgent (none, the environment's, or a socket), else the default one.
	private agentFor(identityAgent: string | null, keysOnly: boolean): string | null {
		if (keysOnly) return null;
		if (identityAgent === null) return this.options.agent;
		if (/^none$/i.test(identityAgent)) return null;
		if (identityAgent === "SSH_AUTH_SOCK") return process.env.SSH_AUTH_SOCK ?? null;
		return this.expandHome(identityAgent);
	}

	// A path the user typed with `~/`, as ssh reads it.
	private expandHome(path: string): string {
		return path === "~" ? this.options.home : /^~[\\/]/.test(path) ? join(this.options.home, path.slice(2)) : path;
	}

	// How the page shows where a server is: `user@host:port`, with an alias first.
	private address(spec: ServerSpec, config: ReturnType<typeof readSshConfig>["config"]): string | null {
		if (spec.kind === "host") return `${spec.user ? `${spec.user}@` : ""}${spec.host}:${spec.port}`;
		if (!hasAlias(config, spec.alias)) return null;
		const host = resolveHost(config, spec.alias, this.options.home, localUser());
		return `${host.user ? `${host.user}@` : ""}${host.host}:${host.port}`;
	}

	private readConfig() {
		return readSshConfig(this.configFile, this.options.sshDir, this.options.home);
	}

	private wslView(): WslView {
		if (!this.options.spawnWsl) return { kind: "absent" };
		if (this.distros === null) return { kind: "available", distros: [] };
		if (this.distros.kind === "unavailable") return { kind: "unavailable", reason: this.distros.reason };
		return {
			kind: "available",
			distros: this.distros.names.map((name) => {
				const id = distroId(name);
				return {
					id,
					name,
					state: this.distroStates.get(id) ?? { kind: "disconnected", reason: null },
					lastError: this.lastErrors.get(id) ?? null,
				};
			}),
		};
	}

	// The distro an id names, or null for a server's id; a distro must be one WSL listed.
	private distroName(id: string): string | null {
		if (!id.startsWith("wsl:")) return null;
		const name = id.slice(4);
		if (this.distros?.kind !== "available" || !this.distros.names.includes(name))
			throw new Error(`No WSL distro ${name}.`);
		return name;
	}

	private distroMachine(name: string): WslMachine {
		const { spawnWsl, spawnPty } = this.options;
		// distroName only names distros WSL listed, so WSL is there.
		const machine = this.distroMachines.get(name) ?? new WslMachine(name, spawnWsl as SpawnWsl, spawnPty);
		this.distroMachines.set(name, machine);
		return machine;
	}

	private setDistroState(id: string, state: ConnectionState): void {
		this.distroStates.set(id, state);
		if (state.kind === "failed") this.lastErrors.set(id, state.reason);
		this.options.onChange();
	}
}

function sameAlias(spec: ServerSpec, alias: string): boolean {
	return spec.kind === "alias" && spec.alias === alias;
}
