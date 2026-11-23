// The dev servers of a session's `.diffra/launch.json` (launch-config.ts): each runs in a Terminal tab of its own,
// named after it, through the session's TerminalService, so its output is a tab the user can read and type into.
// A server is starting until its port answers on this machine, then running until its process exits: stopped
// when the user or Diffra stopped it (or closed its tab), exited with its code and last line otherwise.
import { connect } from "node:net";
import { setTimeout as sleep } from "node:timers/promises";
import type { DevServer, DevServerStatus, LaunchFile } from "../shared/browser.ts";
import { type LaunchRead, type LaunchServer, launchPath, readLaunchFile } from "./launch-config.ts";
import type { TerminalService } from "./terminal-service.ts";

/** The part of a session's TerminalService dev servers use. */
export type DevServerTerminals = Pick<
	TerminalService,
	"openCommand" | "stop" | "whenExited" | "lastLines" | "close" | "state"
>;

export interface DevServersOptions {
	/** The session's folder, whose launch.json lists the servers. */
	cwd: () => string;
	terminals: DevServerTerminals;
	/** Whether something answers on a port of this machine; `probePort` unless a test passes a fake. */
	probe?: (port: number) => Promise<boolean>;
	/** The servers or launch.json changed. */
	onChange: () => void;
}

/** A server that was started: its tab, where it stands, and whether it was asked to stop. */
interface Run {
	tabId: string;
	status: DevServerStatus;
	stopping: boolean;
}

// A starting server's port is tried this often.
const POLL_MS = 500;

/** The dev servers of one session. */
export class DevServers {
	private readonly options: DevServersOptions;
	private launch: LaunchRead = { file: { kind: "missing" }, servers: [] };
	private readonly runs = new Map<string, Run>();
	// Called whenever a server's status changes, for the calls that wait for one.
	private readonly waiters = new Set<() => void>();

	constructor(options: DevServersOptions) {
		this.options = options;
	}

	/** What launch.json held when it was last read. */
	file(): LaunchFile {
		return this.launch.file;
	}

	/** The servers launch.json lists, with where each stands. */
	list(): DevServer[] {
		return this.launch.servers.map((server) => ({
			...server,
			status: this.runs.get(server.name)?.status ?? { kind: "stopped" },
		}));
	}

	/** Reads launch.json again. */
	async reload(): Promise<void> {
		this.launch = await readLaunchFile(this.options.cwd());
		this.options.onChange();
	}

	/**
	 * Starts a server (reading launch.json again first) unless it is starting or running; a server that exited
	 * starts again in a new tab. Returns at once; `settled` waits for its port.
	 */
	async start(name: string, openedBy: "user" | "diffra"): Promise<DevServer> {
		await this.reload();
		const server = this.config(name);
		const known = this.runs.get(name);
		if (known && (known.status.kind === "starting" || known.status.kind === "running")) return this.describe(server);
		if (known && this.options.terminals.state().tabs.some((tab) => tab.id === known.tabId)) {
			this.options.terminals.close(known.tabId);
		}
		const tab = this.options.terminals.openCommand(name, server.command, openedBy);
		const run: Run = { tabId: tab.id, status: { kind: "starting" }, stopping: false };
		this.runs.set(name, run);
		this.changed();
		void this.follow(name, run, server.port);
		return this.describe(server);
	}

	/**
	 * Resolves once a server no longer starts (its port answered, or it exited), `timeoutMs` passed or `signal`
	 * stopped the wait; with the server as it then stands.
	 */
	settled(name: string, timeoutMs: number, signal: AbortSignal | undefined): Promise<DevServer> {
		return new Promise((resolve) => {
			const finish = () => {
				clearTimeout(timer);
				this.waiters.delete(check);
				signal?.removeEventListener("abort", finish);
				resolve(this.describe(this.config(name)));
			};
			const check = () => {
				if (this.runs.get(name)?.status.kind !== "starting") finish();
			};
			const timer = setTimeout(finish, timeoutMs);
			signal?.addEventListener("abort", finish, { once: true });
			this.waiters.add(check);
			check();
		});
	}

	/** Stops a server that is starting or running, as Ctrl C does in its tab. */
	stop(name: string): void {
		const run = this.runs.get(name);
		if (!run || (run.status.kind !== "starting" && run.status.kind !== "running")) {
			throw new Error(`${name} is not running.`);
		}
		run.stopping = true;
		this.options.terminals.stop(run.tabId);
	}

	/** The Terminal tab a server runs or ran in, while that tab is open. */
	tabOf(name: string): string {
		const run = this.runs.get(name);
		if (!run || !this.options.terminals.state().tabs.some((tab) => tab.id === run.tabId)) {
			throw new Error(`${name} has no open Terminal tab.`);
		}
		return run.tabId;
	}

	/** The page a server serves, on this machine. */
	url(server: DevServer): string {
		return `http://localhost:${server.port}${server.path}`;
	}

	private config(name: string): LaunchServer {
		const server = this.launch.servers.find((candidate) => candidate.name === name);
		if (server) return server;
		const file = this.launch.file;
		const path = launchPath(this.options.cwd());
		if (file.kind === "missing") throw new Error(`There is no ${path}.`);
		if (file.kind === "invalid") throw new Error(`${path} is not valid: ${file.error}`);
		const names = this.launch.servers.map((candidate) => candidate.name).join(", ");
		throw new Error(`${path} has no server named "${name}"${names ? `; it has ${names}` : ""}.`);
	}

	private describe(server: LaunchServer): DevServer {
		return { ...server, status: this.runs.get(server.name)?.status ?? { kind: "stopped" } };
	}

	// Tries the port until it answers or the process ends, and records how the process ends.
	private async follow(name: string, run: Run, port: number): Promise<void> {
		const probe = this.options.probe ?? probePort;
		void this.options.terminals.whenExited(run.tabId).then(async (code) => {
			// A tab the user closed right after its server exited has no lines left to read.
			const lines = code === null ? [] : await this.options.terminals.lastLines(run.tabId, 30).catch(() => []);
			run.status =
				run.stopping || code === null ? { kind: "stopped" } : { kind: "exited", code, line: failureLine(lines) };
			this.changed(name, run);
		});
		while (run.status.kind === "starting") {
			if (await probe(port)) {
				if (run.status.kind === "starting") run.status = { kind: "running" };
				this.changed(name, run);
				return;
			}
			await sleep(POLL_MS);
		}
	}

	// A run that a later start replaced changes nothing.
	private changed(name?: string, run?: Run): void {
		if (name !== undefined && this.runs.get(name) !== run) return;
		this.options.onChange();
		for (const waiter of [...this.waiters]) waiter();
	}
}

/**
 * The line that says why a server exited: the last error with its message (Node ends a crash with its stack and its
 * version), else the last line about a failure, else the last line.
 */
export function failureLine(lines: readonly string[]): string | null {
	return (
		lines.findLast((line) => /^\w*Error: /.test(line)) ??
		lines.findLast((line) => /error|in use|failed|cannot|denied|not found/i.test(line)) ??
		lines.at(-1) ??
		null
	);
}

/** Whether something answers on a port of this machine, over IPv4 or IPv6 (Vite listens on `localhost`, often ::1). */
export function probePort(port: number): Promise<boolean> {
	const attempt = (host: string) =>
		new Promise<boolean>((resolve) => {
			const socket = connect({ host, port });
			const done = (answered: boolean) => {
				socket.destroy();
				resolve(answered);
			};
			socket.setTimeout(1000, () => done(false));
			socket.once("connect", () => done(true));
			socket.once("error", () => done(false));
		});
	return Promise.all([attempt("127.0.0.1"), attempt("::1")]).then((answers) => answers.some(Boolean));
}
