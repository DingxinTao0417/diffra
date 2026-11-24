// The MCP servers of the Extensions view's MCP servers tab: the user's `<agent dir>/mcp.json` and a trusted project's
// `.diffra/mcp.json` read the way the SDK's loader reads them (a project entry replaces a global one; a project
// entry with only `enabled`, `exposure` or `toolExposure` overrides the global server), and the edits the page
// makes, written as the SDK's own helpers write them: the one entry changed, everything else and the file's
// indentation kept. The SDK holds no lock on mcp.json and does not export its loader or helpers (proposed core
// prerequisite C40), so this file repeats their rules. Server log lines come from mcp.log, whose format the CLI
// documents.
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, readSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import {
	MCP_EXPOSURES,
	type McpExposure,
	type McpServerInfo,
	type McpServerSpec,
	type McpSessionState,
} from "../shared/extensions.ts";

/** A server as the files define it, before a session's state is added. */
export type McpServerEntry = Omit<McpServerInfo, "session">;

/** The servers of the user's file and, when trusted, the project's, with the files' and entries' errors. */
export interface McpServers {
	servers: McpServerEntry[];
	errors: string[];
	/** `autoEnableCodemode` from the files: the project's value wins. */
	autoEnableCodemode: boolean | undefined;
}

const OVERRIDE_KEYS = ["enabled", "exposure", "toolExposure"];
const TRANSPORT_KEYS = ["type", "command", "args", "env", "cwd", "url", "headers", "oauth", "auth"];

/** Reads the global and (for a trusted project) the project mcp.json, as the SDK's `loadMcpConfig` does. */
export function readMcpServers(agentDir: string, project: { folder: string; trusted: boolean } | null): McpServers {
	const state: McpServers = { servers: [], errors: [], autoEnableCodemode: undefined };
	readFile(join(agentDir, "mcp.json"), "global", state);
	if (project?.trusted) readFile(projectMcpFile(project.folder), "project", state);
	return state;
}

/** A project's mcp.json. */
export function projectMcpFile(folder: string): string {
	return join(folder, ".diffra", "mcp.json");
}

/** What a session shows of each server: how many of its tools the session registered (`mcp__<server>__…`). */
export function sessionState(
	server: McpServerEntry,
	tools: ReadonlyArray<{ namespace: string | undefined; exposure: string }>,
): McpSessionState {
	const namespace = `mcp__${server.name.replace(/-/g, "_")}`;
	// Tools a server withdrew stay registered as hidden; a hidden server's tools are all hidden.
	const count = tools.filter(
		(tool) => tool.namespace === namespace && (server.exposure === "hidden" || tool.exposure !== "hidden"),
	).length;
	return count > 0 ? { kind: "tools", count } : { kind: "none" };
}

/**
 * Adds a server to an mcp.json, or changes the transport of the entry of that name; an existing entry keeps its other
 * fields (exposure, enabled, description, timeouts). Creates the file when missing.
 */
export function saveMcpServer(file: string, name: string, spec: McpServerSpec): void {
	editServers(file, (servers) => {
		const existing = isRecord(servers[name]) ? servers[name] : {};
		const kept = Object.fromEntries(Object.entries(existing).filter(([key]) => !TRANSPORT_KEYS.includes(key)));
		servers[name] = { ...transportOf(spec), ...kept };
		return true;
	});
}

/** Removes a server from an mcp.json; throws when the file does not define it. */
export function removeMcpServer(file: string, name: string): void {
	if (!existsSync(file)) throw new Error(`${file} does not define MCP server "${name}".`);
	editServers(file, (servers) => {
		if (servers[name] === undefined) throw new Error(`${file} does not define MCP server "${name}".`);
		delete servers[name];
		return true;
	});
}

/**
 * Changes a server's `enabled` or `exposure` in the file that defines it, or with `override` in a project's file as
 * an override of a global server (added when missing). The defaults (enabled, codemode) remove the key, except in an
 * override, which replaces the global server's values and keeps them, as the SDK's `updateMcpServerConfig` does.
 */
export function patchMcpServer(
	file: string,
	name: string,
	patch: { enabled?: boolean; exposure?: McpExposure },
	override: boolean,
): void {
	editServers(file, (servers) => {
		let server = servers[name];
		if (server === undefined && override) {
			server = {};
			servers[name] = server;
		}
		if (!isRecord(server)) throw new Error(`${file} does not define MCP server "${name}".`);
		const keepDefaults = isOverride(server);
		if (patch.enabled !== undefined) {
			if (patch.enabled && !keepDefaults) delete server.enabled;
			else server.enabled = patch.enabled;
		}
		if (patch.exposure !== undefined) {
			if (patch.exposure === "codemode" && !keepDefaults) delete server.exposure;
			else server.exposure = patch.exposure;
		}
		return true;
	});
}

// The end of mcp.log the page reads; the CLI rotates the file at 5 MB.
const LOG_TAIL_BYTES = 512 * 1024;
const LOG_LINES = 200;

/** The last lines one server wrote to mcp.log (`<time> [<server>] <level> <logger>: <message>`, then indented lines). */
export function readServerLog(file: string, name: string): string[] {
	if (!existsSync(file)) return [];
	const size = statSync(file).size;
	const length = Math.min(size, LOG_TAIL_BYTES);
	const buffer = Buffer.alloc(length);
	const handle = openSync(file, "r");
	try {
		readSync(handle, buffer, 0, length, size - length);
	} finally {
		closeSync(handle);
	}
	const lines = buffer.toString("utf8").split(/\r?\n/);
	// A cut tail may start inside an entry; its first line is dropped with the rest of that entry.
	if (length < size) lines.shift();
	const kept: string[] = [];
	// Server names hold only letters, digits, `_` and `-`, so a name goes into the pattern as it is.
	const start = new RegExp(`^\\S+ \\[${name}\\] `);
	let ours = false;
	for (const line of lines) {
		if (line === "") continue;
		if (!/^\s/.test(line)) ours = start.test(line);
		if (ours) kept.push(line);
	}
	return kept.slice(-LOG_LINES);
}

function transportOf(spec: McpServerSpec): Record<string, unknown> {
	if (spec.kind === "stdio") {
		return {
			command: spec.command,
			...(spec.args.length > 0 ? { args: spec.args } : {}),
			...(Object.keys(spec.env).length > 0 ? { env: spec.env } : {}),
		};
	}
	return { url: spec.url, ...(Object.keys(spec.headers).length > 0 ? { headers: spec.headers } : {}) };
}

// Reads an mcp.json (an empty one when missing), lets `edit` change its `mcpServers`, and writes it back with its own
// indentation when `edit` returns true; other content stays.
function editServers(file: string, edit: (servers: Record<string, unknown>) => boolean): void {
	const text = existsSync(file) ? readFileSync(file, "utf8").replace(/^﻿/, "") : undefined;
	const parsed: unknown = text === undefined ? {} : JSON.parse(text);
	if (!isRecord(parsed) || (parsed.mcpServers !== undefined && !isRecord(parsed.mcpServers))) {
		throw new Error(`${file}: expected an object with an "mcpServers" object`);
	}
	const servers = isRecord(parsed.mcpServers) ? parsed.mcpServers : {};
	if (!edit(servers)) return;
	parsed.mcpServers = servers;
	const indent = (text && /^([ \t]+)\S/m.exec(text)?.[1]) || "  ";
	mkdirSync(dirname(file), { recursive: true });
	writeFileSync(file, `${JSON.stringify(parsed, null, indent)}\n`);
}

// Trust boundary: mcp.json is written by hand and by other MCP clients' tools.
function readFile(file: string, scope: "global" | "project", state: McpServers): void {
	if (!existsSync(file)) return;
	let parsed: unknown;
	try {
		parsed = JSON.parse(readFileSync(file, "utf8").replace(/^﻿/, ""));
	} catch (error) {
		state.errors.push(`${file}: ${error instanceof Error ? error.message : String(error)}`);
		return;
	}
	if (!isRecord(parsed) || (parsed.mcpServers !== undefined && !isRecord(parsed.mcpServers))) {
		state.errors.push(`${file}: expected an object with an "mcpServers" object`);
		return;
	}
	if (typeof parsed.autoEnableCodemode === "boolean") state.autoEnableCodemode = parsed.autoEnableCodemode;
	for (const [name, value] of Object.entries(isRecord(parsed.mcpServers) ? parsed.mcpServers : {})) {
		if (scope === "project" && isRecord(value) && isOverride(value)) {
			overrideServer(file, name, value, state);
			continue;
		}
		const entry = toEntry(file, scope, name, value);
		if (typeof entry === "string") {
			state.errors.push(`${file}: ${entry}`);
			continue;
		}
		const clash = state.servers.find(
			(other) => other.name !== name && other.name.replace(/-/g, "_") === name.replace(/-/g, "_"),
		);
		if (clash) {
			state.errors.push(`${file}: server "${name}" conflicts with "${clash.name}"`);
			continue;
		}
		if (scope === "project" && isRecord(value) && value.auth !== undefined && entry.spec.kind === "http") {
			state.errors.push(`${file}: server "${name}": auth is only allowed in the global mcp.json`);
			continue;
		}
		state.servers = [...state.servers.filter((other) => other.name !== name), entry];
	}
}

function overrideServer(file: string, name: string, value: Record<string, unknown>, state: McpServers): void {
	const base = state.servers.find((server) => server.name === name);
	const extra = Object.keys(value).filter((key) => !OVERRIDE_KEYS.includes(key));
	if (!base) {
		state.errors.push(`${file}: server "${name}" needs "command" or "url", or a global server to override`);
		return;
	}
	if (extra.length > 0) {
		state.errors.push(`${file}: server "${name}": an override can only set ${OVERRIDE_KEYS.join(", ")}`);
		return;
	}
	const enabled = typeof value.enabled === "boolean" ? value.enabled : null;
	const exposure = exposureOf(value.exposure);
	const merged: McpServerEntry = {
		...base,
		enabled: enabled ?? base.enabled,
		exposure: exposure ?? base.exposure,
		override: { enabled, exposure },
	};
	state.servers = state.servers.map((server) => (server.name === name ? merged : server));
}

// One server entry, or why the SDK would skip it.
function toEntry(file: string, scope: "global" | "project", name: string, value: unknown): McpServerEntry | string {
	if (!/^[A-Za-z0-9_-]+$/.test(name)) return `server "${name}": names may only contain letters, digits, _ and -`;
	if (!isRecord(value)) return `server "${name}": expected an object`;
	if (value.type === "sse") return `server "${name}": the SSE transport is not supported; use streamable HTTP`;
	if (value.type !== undefined && !["stdio", "http", "streamable-http"].includes(String(value.type))) {
		return `server "${name}": type must be stdio, http or streamable-http`;
	}
	if (value.exposure !== undefined && exposureOf(value.exposure) === null) {
		return `server "${name}": exposure must be one of ${MCP_EXPOSURES.join(", ")}`;
	}
	const spec = specOf(name, value);
	if (typeof spec === "string") return spec;
	const headers = spec.kind === "http" ? Object.keys(spec.headers).map((key) => key.toLowerCase()) : [];
	return {
		name,
		scope,
		file,
		spec,
		enabled: value.enabled !== false,
		exposure: exposureOf(value.exposure) ?? "codemode",
		description: typeof value.description === "string" ? value.description : null,
		override: null,
		oauth: spec.kind === "http" && !headers.includes("authorization") && value.auth === undefined,
	};
}

function specOf(name: string, value: Record<string, unknown>): McpServerSpec | string {
	if (typeof value.command === "string" && value.command !== "") {
		const args = value.args ?? [];
		if (!Array.isArray(args) || !args.every((arg) => typeof arg === "string")) {
			return `server "${name}": args must be an array of strings`;
		}
		const env = stringRecord(value.env);
		if (env === null) return `server "${name}": env must be an object of strings`;
		return { kind: "stdio", command: value.command, args, env };
	}
	if (typeof value.url === "string" && value.url !== "") {
		const headers = stringRecord(value.headers);
		if (headers === null) return `server "${name}": headers must be an object of strings`;
		return { kind: "http", url: value.url, headers };
	}
	return `server "${name}": needs "command" or "url"`;
}

function stringRecord(value: unknown): Record<string, string> | null {
	if (value === undefined) return {};
	if (!isRecord(value)) return null;
	const entries = Object.entries(value);
	const strings = entries.flatMap(
		([key, item]): Array<[string, string]> => (typeof item === "string" ? [[key, item]] : []),
	);
	return strings.length === entries.length ? Object.fromEntries(strings) : null;
}

// `codemode-deferred` is the SDK's alias of `codemode`.
function exposureOf(value: unknown): McpExposure | null {
	if (value === "codemode-deferred") return "codemode";
	return MCP_EXPOSURES.find((exposure) => exposure === value) ?? null;
}

function isOverride(value: Record<string, unknown>): boolean {
	return value.command === undefined && value.url === undefined && value.type === undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}
