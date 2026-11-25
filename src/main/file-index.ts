// Finds files by name in a workspace folder for the search palette and `@` in the composer: a bounded walk
// that skips version control, dependencies and build output, kept for a short while so typing reuses one walk. A
// folder on an SSH server or a WSL distro is listed by its machine instead (`list`), kept under its local stand-in.
import type { Dirent } from "node:fs";
import { readdir } from "node:fs/promises";
import { join, relative } from "node:path";

const CACHE_MS = 30_000;

/** Cached file lists of workspace folders. */
export class FileIndex {
	private readonly cache = new Map<string, { at: number; files: string[] }>();

	/**
	 * Paths relative to the folder that contain the text (ignoring case): file name matches first. `list` lists a
	 * remote folder's files in place of the walk.
	 */
	async search(folder: string, text: string, limit: number, list?: () => Promise<string[]>): Promise<string[]> {
		const query = text.trim().toLowerCase();
		if (query === "") return [];
		const byName: string[] = [];
		const byFolder: string[] = [];
		for (const file of await this.files(folder, list)) {
			const lower = file.toLowerCase();
			if (!lower.includes(query)) continue;
			(lower.slice(lower.lastIndexOf("/") + 1).includes(query) ? byName : byFolder).push(file);
			if (byName.length >= limit) break;
		}
		return [...byName, ...byFolder].slice(0, limit);
	}

	/**
	 * Files and folders (`docs/`) for `@`: paths that start with the text first, then those whose last part
	 * does, then those that contain it, shallow ones first. An empty text lists the folder's top level.
	 */
	async complete(
		folder: string,
		text: string,
		limit: number,
		list?: () => Promise<string[]>,
	): Promise<Array<{ path: string; folder: boolean }>> {
		const query = text.trim().toLowerCase().replaceAll("\\", "/");
		const files = await this.files(folder, list);
		const folders = new Set<string>();
		for (const file of files) {
			for (let end = file.indexOf("/"); end !== -1; end = file.indexOf("/", end + 1))
				folders.add(file.slice(0, end + 1));
		}
		const rank = (path: string): number => {
			const lower = path.toLowerCase();
			const name = lower.slice(lower.lastIndexOf("/", lower.length - 2) + 1);
			if (lower.startsWith(query)) return 0;
			if (name.startsWith(query)) return 1;
			return lower.includes(query) ? 2 : -1;
		};
		const depth = (path: string) => path.split("/").filter(Boolean).length;
		return [
			...[...folders].map((path) => ({ path, folder: true })),
			...files.map((path) => ({ path, folder: false })),
		]
			.map((hit) => ({ hit, rank: query === "" ? (depth(hit.path) === 1 ? 0 : -1) : rank(hit.path) }))
			.filter(({ rank }) => rank !== -1)
			.sort(
				(a, b) =>
					a.rank - b.rank ||
					depth(a.hit.path) - depth(b.hit.path) ||
					// Among matches the shorter path is the closer one; the top level lists in name order.
					(query === "" ? 0 : a.hit.path.length - b.hit.path.length) ||
					a.hit.path.localeCompare(b.hit.path),
			)
			.slice(0, limit)
			.map(({ hit }) => hit);
	}

	private async files(folder: string, list?: () => Promise<string[]>): Promise<string[]> {
		const cached = this.cache.get(folder);
		if (cached && Date.now() - cached.at < CACHE_MS) return cached.files;
		const files = await (list ? list() : walk(folder));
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
