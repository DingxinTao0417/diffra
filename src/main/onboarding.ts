// The first-run setup's decisions in main: whether it shows at start, and the folders its workspace step offers
// besides the workspaces, which are the folders the CLI's latest sessions ran in.
import { closeSync, existsSync, openSync, readdirSync, readSync, statSync } from "node:fs";
import { basename, join } from "node:path";
import { samePath } from "./paths.ts";

/**
 * The setup shows until it was finished or skipped once, while the agent folder has no settings.json (the CLI's own
 * first-run setup asks then too) or no provider has credentials; a CLI user with both goes straight to the app.
 */
export function needsOnboarding(agentDir: string, hasModels: boolean, onboarded: boolean): boolean {
	return !onboarded && (!existsSync(join(agentDir, "settings.json")) || !hasModels);
}

// How many session folders are read: the most recently changed, one header each.
const FOLDERS_READ = 30;
// The header is the first line; it names the folder the session ran in.
const HEADER_BYTES = 16 * 1024;

/**
 * The folders the latest sessions ran in, newest first, each once and only those that still exist; at most `limit`.
 * Sessions are kept one folder per working folder (`<sessions>/--D--project--/`), or in one folder when the user
 * moved them (`sessionDir`); a folder's newest file is the one whose name, which starts with its time, sorts last.
 */
export function recentFolders(sessionsDir: string, limit: number): string[] {
	if (!existsSync(sessionsDir)) return [];
	const folders = [
		sessionsDir,
		...readdirSync(sessionsDir, { withFileTypes: true })
			.filter((entry) => entry.isDirectory())
			.map((entry) => join(sessionsDir, entry.name)),
	]
		.map((folder) => ({ folder, changed: statSync(folder).mtimeMs }))
		.sort((a, b) => b.changed - a.changed)
		.slice(0, FOLDERS_READ);
	const found: string[] = [];
	for (const { folder } of folders) {
		const newest = readdirSync(folder)
			.filter((name) => name.endsWith(".jsonl"))
			.sort()
			.at(-1);
		const cwd = newest ? headerCwd(join(folder, newest)) : null;
		if (cwd === null || !existsSync(cwd) || found.some(samePath(cwd))) continue;
		found.push(cwd);
		if (found.length === limit) break;
	}
	return found;
}

/** A folder's name for the workspace it becomes. */
export function folderName(folder: string): string {
	return basename(folder) || folder;
}

// Trust boundary: a session file on disk, which may be cut short or written by another version.
function headerCwd(file: string): string | null {
	const buffer = Buffer.alloc(HEADER_BYTES);
	const handle = openSync(file, "r");
	let read: number;
	try {
		read = readSync(handle, buffer, 0, HEADER_BYTES, 0);
	} finally {
		closeSync(handle);
	}
	const line = buffer.subarray(0, read).toString("utf8").split("\n")[0] ?? "";
	try {
		const header: unknown = JSON.parse(line);
		return typeof header === "object" &&
			header !== null &&
			"type" in header &&
			header.type === "session" &&
			"cwd" in header &&
			typeof header.cwd === "string"
			? header.cwd
			: null;
	} catch {
		return null;
	}
}
