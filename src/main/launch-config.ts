// The dev servers a project lists in `.diffra/launch.json`, for the Browser pane and `browser_open`:
//
//   { "servers": [{ "name": "web", "command": "npm run dev", "port": 5173, "path": "/login" }] }
//
// `command` runs in the session's shell in the session folder; `port` is where the server answers on this machine;
// `path` (optional, `/` when left out) is the page to open there. The file is the project's: it is read when the
// pane or a tool needs it, never written.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { type Static, Type } from "typebox";
import { Compile } from "typebox/compile";
import type { LaunchFile } from "../shared/browser.ts";

const ServerSchema = Type.Object({
	name: Type.String({ minLength: 1, maxLength: 100 }),
	command: Type.String({ minLength: 1, maxLength: 4000 }),
	port: Type.Integer({ minimum: 1, maximum: 65_535 }),
	path: Type.Optional(Type.String({ pattern: "^/", maxLength: 2000 })),
});
const LaunchSchema = Type.Object({ servers: Type.Array(ServerSchema, { maxItems: 50 }) });
const validateLaunch = Compile(LaunchSchema);

/** One server of launch.json, with its path filled in. */
export type LaunchServer = Required<Static<typeof ServerSchema>>;

/** What reading launch.json gave: the file's state and its servers (none unless it loaded). */
export interface LaunchRead {
	file: LaunchFile;
	servers: LaunchServer[];
}

/** The path of a folder's launch.json. */
export function launchPath(folder: string): string {
	return join(folder, ".diffra", "launch.json");
}

/** Reads a folder's launch.json; a missing file has no servers, an invalid one says what is wrong. */
export async function readLaunchFile(folder: string): Promise<LaunchRead> {
	let text: string;
	try {
		text = await readFile(launchPath(folder), "utf8");
	} catch (error) {
		// Trust boundary: a Node error; a missing file is the usual case, not an error.
		if (error instanceof Error && "code" in error && error.code === "ENOENT")
			return { file: { kind: "missing" }, servers: [] };
		throw error;
	}
	return parseLaunch(text);
}

/** Parses launch.json's text (trust boundary: the project's file). */
export function parseLaunch(text: string): LaunchRead {
	let parsed: unknown;
	try {
		parsed = JSON.parse(text);
	} catch (error) {
		return invalid(error instanceof Error ? error.message : String(error));
	}
	if (!validateLaunch.Check(parsed)) {
		const first = validateLaunch.Errors(parsed)[0];
		return invalid(first ? `${first.instancePath || "/"} ${first.message}` : "It does not match the expected shape.");
	}
	const names = new Set<string>();
	for (const server of parsed.servers) {
		if (names.has(server.name)) return invalid(`Two servers are named "${server.name}".`);
		names.add(server.name);
	}
	return {
		file: { kind: "loaded" },
		servers: parsed.servers.map((server) => ({ ...server, path: server.path ?? "/" })),
	};
}

function invalid(error: string): LaunchRead {
	return { file: { kind: "invalid", error }, servers: [] };
}
