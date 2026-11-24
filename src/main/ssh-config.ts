// The user's `~/.ssh/config`, read as OpenSSH reads it for what Diffra needs: `Include` (globs, nested, relative to
// `~/.ssh`), `Host` patterns (a concrete alias is offered as a server; wildcard-only and negated entries are
// patterns, not hosts), and for one host its `HostName`, `User`, `Port`, `IdentityFile`, `IdentitiesOnly`,
// `IdentityAgent` and `ProxyJump`. `ssh-config` parses and computes; `Match exec` is never run. The file is read
// again each time a server connects, so edits there apply.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import SSHConfig, { type Line, LineType, type Section } from "ssh-config";
import { SSH_ALIAS } from "../shared/servers.ts";

/** The ssh config with every `Include` read in place, and why a file could not be read. */
export interface SshConfigFile {
	config: SSHConfig;
	errors: string[];
}

/** One host as the config resolves it: where to connect, as whom, with which keys, through which jump hosts. */
export interface SshHostConfig {
	host: string;
	port: number;
	/** Null when the config names no user. */
	user: string | null;
	identityFiles: string[];
	identitiesOnly: boolean;
	/** The `IdentityAgent` setting as written (`none`, `SSH_AUTH_SOCK`, a socket or pipe), or null. */
	identityAgent: string | null;
	/** The jump hosts in order, as written (`[user@]host[:port]` or an alias); empty without ProxyJump. */
	jumps: string[];
}

// OpenSSH stops at this depth of nested includes.
const MAX_INCLUDE_DEPTH = 16;
const CONCRETE = new RegExp(SSH_ALIAS);

/** Reads `file` (a missing file is an empty config) with its includes; `sshDir` is where relative includes are. */
export function readSshConfig(file: string, sshDir: string, home: string): SshConfigFile {
	const errors: string[] = [];
	let text = "";
	try {
		text = readFileSync(file, "utf8");
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code !== "ENOENT") errors.push(`${file}: ${(error as Error).message}`);
	}
	const config = SSHConfig.parse(text);
	expandIncludes(config, { sshDir, home, errors }, 0);
	return { config, errors };
}

/** The concrete aliases of the config's `Host` lines, in order, each once. */
export function concreteAliases(config: SSHConfig): string[] {
	const aliases: string[] = [];
	for (const line of config) {
		if (line.type !== LineType.DIRECTIVE || !/^host$/i.test(line.param)) continue;
		for (const pattern of values(line.value)) {
			if (CONCRETE.test(pattern) && !aliases.includes(pattern)) aliases.push(pattern);
		}
	}
	return aliases;
}

/** Whether the config has a `Host` line naming `alias` itself (not only a pattern it matches). */
export function hasAlias(config: SSHConfig, alias: string): boolean {
	return concreteAliases(config).includes(alias);
}

/** What the config says about connecting to `host` (an alias or a host name); `localUser` fills `%u`. */
export function resolveHost(config: SSHConfig, host: string, home: string, localUser: string): SshHostConfig {
	const computed = config.compute(host, { ignoreCase: true, matchExec: false });
	const one = (key: string): string | null => {
		const value = computed[key];
		return (Array.isArray(value) ? value[0] : value) ?? null;
	};
	const hostName = one("hostname") ?? host;
	const user = one("user");
	const port = Number(one("port") ?? 22);
	const tokens = (path: string) => expandTokens(path, { home, localUser, host: hostName, user: user ?? localUser });
	const files = computed.identityfile;
	const jump = one("proxyjump");
	return {
		host: tokens(hostName),
		port: Number.isInteger(port) && port > 0 && port < 65_536 ? port : 22,
		user,
		identityFiles: (Array.isArray(files) ? files : files ? [files] : []).map(tokens),
		identitiesOnly: /^yes$/i.test(one("identitiesonly") ?? ""),
		identityAgent: one("identityagent"),
		jumps:
			jump && !/^none$/i.test(jump)
				? jump
						.split(",")
						.map((hop) => hop.trim())
						.filter(Boolean)
				: [],
	};
}

/** A jump host as ProxyJump writes it: `[user@]host[:port]`, or `[user@][host]:port` for an IPv6 address. */
export function parseJump(hop: string): { user: string | null; host: string; port: number | null } {
	const at = hop.lastIndexOf("@");
	const user = at === -1 ? null : hop.slice(0, at);
	const rest = at === -1 ? hop : hop.slice(at + 1);
	const bracketed = /^\[([^\]]+)\](?::(\d+))?$/.exec(rest);
	if (bracketed) return { user, host: bracketed[1] ?? rest, port: bracketed[2] ? Number(bracketed[2]) : null };
	const colon = rest.lastIndexOf(":");
	if (colon !== -1 && /^\d+$/.test(rest.slice(colon + 1)) && rest.indexOf(":") === colon) {
		return { user, host: rest.slice(0, colon), port: Number(rest.slice(colon + 1)) };
	}
	return { user, host: rest, port: null };
}

interface IncludeContext {
	sshDir: string;
	home: string;
	errors: string[];
}

// Replaces each `Include` with the lines of the files it names, as OpenSSH reads them in place. An include inside a
// Host or Match block applies inside it: its options join the block, and Host blocks it brings follow the block.
function expandIncludes(lines: SSHConfig, context: IncludeContext, depth: number): void {
	for (let index = 0; index < lines.length; index += 1) {
		const line = lines[index];
		if (!line || line.type !== LineType.DIRECTIVE) continue;
		if (isSection(line)) {
			// ssh-config's types do not tell a Host or Match line from another directive; its parser gives those a block.
			const after = expandBlock((line as Section).config, context, depth);
			lines.splice(index + 1, 0, ...after);
			index += after.length;
			continue;
		}
		if (!/^include$/i.test(line.param)) continue;
		const included = includedLines(line, context, depth);
		lines.splice(index, 1, ...included);
		index += included.length - 1;
	}
}

// Expands the includes of a block; returns the Host and Match blocks they brought, which go after the block.
function expandBlock(block: SSHConfig, context: IncludeContext, depth: number): Line[] {
	const sections: Line[] = [];
	for (let index = 0; index < block.length; index += 1) {
		const line = block[index];
		if (!line || line.type !== LineType.DIRECTIVE || !/^include$/i.test(line.param)) continue;
		const included = includedLines(line, context, depth);
		const first = included.findIndex(isSection);
		const options = first === -1 ? included : included.slice(0, first);
		block.splice(index, 1, ...options);
		index += options.length - 1;
		if (first !== -1) sections.push(...included.slice(first));
	}
	return sections;
}

// The lines of the files an Include names, each with its own includes expanded.
function includedLines(line: Line & { type: LineType.DIRECTIVE }, context: IncludeContext, depth: number): Line[] {
	if (depth >= MAX_INCLUDE_DEPTH) {
		context.errors.push(`Include nested more than ${MAX_INCLUDE_DEPTH} levels deep: ${values(line.value).join(" ")}`);
		return [];
	}
	const lines: Line[] = [];
	for (const pattern of values(line.value)) {
		const path = expandTokens(pattern, { home: context.home, localUser: "", host: "", user: "" });
		for (const file of globFiles(isAbsolute(path) ? path : join(context.sshDir, path))) {
			let text: string;
			try {
				text = readFileSync(file, "utf8");
			} catch (error) {
				context.errors.push(`${file}: ${(error as Error).message}`);
				continue;
			}
			const config = SSHConfig.parse(text);
			expandIncludes(config, context, depth + 1);
			lines.push(...config);
		}
	}
	return lines;
}

// The files a path with `*` and `?` in any of its parts matches, sorted as glob(3) sorts them; a path without them
// is itself (it may not exist: reading it then fails quietly, as OpenSSH skips a missing include).
function globFiles(path: string): string[] {
	if (!/[*?]/.test(path)) return isFile(path) ? [path] : [];
	const parts = path.split(/[\\/]/);
	let found = [parts[0] === "" ? "/" : `${parts[0]}/`];
	for (const part of parts.slice(1)) {
		if (part === "") continue;
		if (!/[*?]/.test(part)) {
			found = found.map((folder) => join(folder, part));
			continue;
		}
		const matcher = new RegExp(
			`^${part
				.replace(/[.+^${}()|[\]\\]/g, "\\$&")
				.replaceAll("*", ".*")
				.replaceAll("?", ".")}$`,
		);
		found = found.flatMap((folder) => {
			try {
				return readdirSync(folder)
					.filter((name) => matcher.test(name) && !(name.startsWith(".") && !part.startsWith(".")))
					.sort()
					.map((name) => join(folder, name));
			} catch {
				return [];
			}
		});
	}
	return found.filter(isFile);
}

function isFile(path: string): boolean {
	try {
		return statSync(path).isFile();
	} catch {
		return false;
	}
}

// `~` and the tokens ssh_config(5) allows in these settings: %d home, %u local user, %h host, %r remote user, %%.
function expandTokens(text: string, values: { home: string; localUser: string; host: string; user: string }): string {
	const tilde = text === "~" ? values.home : text.startsWith("~/") ? join(values.home, text.slice(2)) : text;
	return tilde.replace(/%([%dhur])/g, (_match, token: string) => {
		switch (token) {
			case "d":
				return values.home;
			case "u":
				return values.localUser;
			case "h":
				return values.host;
			case "r":
				return values.user;
			default:
				return "%";
		}
	});
}

// Host and Match lines open a block.
function isSection(line: Line): boolean {
	return line.type === LineType.DIRECTIVE && /^(host|match)$/i.test(line.param);
}

// A directive's value as words: ssh-config keeps a multi-word value as a list.
function values(value: string | Array<{ val: string }>): string[] {
	return typeof value === "string" ? value.split(/\s+/).filter(Boolean) : value.map(({ val }) => val);
}
