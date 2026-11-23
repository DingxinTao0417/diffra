// Finds files by name in a workspace folder for the search palette: a bounded walk that skips version
// control, dependencies and build output, kept for a short while so typing reuses one walk.
import type { Dirent } from "node:fs";
import { readdir } from "node:fs/promises";
import { join, relative } from "node:path";

const CACHE_MS = 30_000;

/** Cached file lists of workspace folders. */
export class FileIndex {
	private readonly cache = new Map<string, { at: number; files: string[] }>();

	/** Paths relative to the folder that contain the text (ignoring case): file name matches first. */
	async search(folder: string, text: string, limit: number): Promise<string[]> {
		const query = text.trim().toLowerCase();
		if (query === "") return [];
		const byName: string[] = [];
		const byFolder: string[] = [];
		for (const file of await this.files(folder)) {
			const lower = file.toLowerCase();
			if (!lower.includes(query)) continue;
			(lower.slice(lower.lastIndexOf("/") + 1).includes(query) ? byName : byFolder).push(file);
			if (byName.length >= limit) break;
		}
		return [...byName, ...byFolder].slice(0, limit);
	}

	private async files(folder: string): Promise<string[]> {
		const cached = this.cache.get(folder);
		if (cached && Date.now() - cached.at < CACHE_MS) return cached.files;
		const files = await walk(folder);
		this.cache.set(folder, { at: Date.now(), files });
		return files;
	}
}

// Folders that hold version control data, dependencies, build output or Diffra's worktrees.
const SKIPPED = new Set([
	".git",
	"node_modules",
	".diffra",
	"dist",
	"out",
	"build",
	".next",
	"target",
	".venv",
	"__pycache__",
	".cache",
]);
// A walk stops here, so a huge folder (a home directory) costs a bounded time.
const MAX_FILES = 20_000;

async function walk(root: string): Promise<string[]> {
	const files: string[] = [];
	const folders = [root];
	for (let folder = folders.pop(); folder !== undefined && files.length < MAX_FILES; folder = folders.pop()) {
		let entries: Dirent[];
		try {
			entries = await readdir(folder, { withFileTypes: true });
		} catch {
			// A folder that cannot be read (permissions, removed meanwhile) is left out.
			continue;
		}
		for (const entry of entries) {
			if (entry.isDirectory()) {
				if (!SKIPPED.has(entry.name)) folders.push(join(folder, entry.name));
			} else if (entry.isFile()) {
				files.push(relative(root, join(folder, entry.name)).replaceAll("\\", "/"));
			}
		}
	}
	return files;
}
