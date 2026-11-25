// Where Diffra keeps its data, and the pointer that says where: the agent folder (sessions, settings.json,
// auth.json, trust.json, mcp.json, memories) and the app's own folder (desktop-state.json, the remote mirrors, the
// browser's profile) sit under one folder the user may move. The pointer stays in the default app folder, so it can
// be read before Electron has opened anything; a move applies on the next start, which copies the old data over
// first when the user asked for it.
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";

/** The app's own folder inside the default app-data folder, where the pointer lives. */
export const DATA_FOLDER = "diffra-desktop";

const LOCATION_FILE = "location.json";

// What a copy leaves behind: Chromium's caches and the browser profile's own, which grow large and rebuild.
const SKIP = new Set([
	"Cache",
	"Code Cache",
	"GPUCache",
	"DawnCache",
	"DawnGraphiteCache",
	"DawnWebGPUCache",
	"GrShaderCache",
	"ShaderCache",
]);

/** The folder the user chose, and the folders to copy from on the next start (nothing to copy when unset). */
export interface DataLocation {
	folder: string;
	source?: { agent: string; desktop: string };
}

/** The two folders of one data location. */
export interface DataLayout {
	/** desktop-state.json, the remote mirrors and the browser's profile. */
	desktop: string;
	/** The agent folder the CLI and the app read: sessions, settings.json, auth.json, trust.json, mcp.json, memories. */
	agent: string;
}

export function dataLayout(folder: string): DataLayout {
	return { desktop: join(folder, "desktop"), agent: join(folder, "agent") };
}

/** What the default app folder's pointer names, or null when the data stays in the default folders. */
export function readDataLocation(defaultUserData: string): DataLocation | null {
	const file = join(defaultUserData, LOCATION_FILE);
	if (!existsSync(file)) return null;
	let parsed: unknown;
	try {
		parsed = JSON.parse(readFileSync(file, "utf8"));
	} catch {
		// An unreadable pointer leaves the app on its default folders, as a lost settings file would.
		return null;
	}
	if (typeof parsed !== "object" || parsed === null) return null;
	const { folder, source } = parsed as { folder?: unknown; source?: unknown };
	if (typeof folder !== "string" || folder === "") return null;
	if (typeof source === "object" && source !== null) {
		const { agent, desktop } = source as { agent?: unknown; desktop?: unknown };
		if (typeof agent === "string" && typeof desktop === "string") return { folder, source: { agent, desktop } };
	}
	return { folder };
}

/** Names the folder the data lives in, or removes the pointer so the default folders apply again. */
export function writeDataLocation(defaultUserData: string, location: DataLocation | null): void {
	const file = join(defaultUserData, LOCATION_FILE);
	if (location === null) {
		rmSync(file, { force: true });
		return;
	}
	writeFileSync(file, `${JSON.stringify(location, null, "\t")}\n`);
}

/**
 * Copies the data of `source` into `layout`, for the first start on a folder the data moved to. Chromium's caches
 * stay behind, and a file that is already there is kept, so a copy that failed can run again.
 */
export function copyData(source: { agent: string; desktop: string }, layout: DataLayout): void {
	for (const [from, to] of [
		[source.desktop, layout.desktop],
		[source.agent, layout.agent],
	] as const) {
		if (!existsSync(from)) continue;
		mkdirSync(to, { recursive: true });
		cpSync(from, to, {
			recursive: true,
			force: false,
			errorOnExist: false,
			filter: (path) => !SKIP.has(basename(path)),
		});
	}
}
