// The Files pane of a session on an SSH server: the same tree, viewer and search as FileService
// (file-service.ts), read through the session's Machine. Paths a window or Diffra names are resolved against the
// remote folder with POSIX rules and refused outside it; links are followed by the machine. Nothing watches the
// folder (Refresh reads it again); the only write is saving a text file the viewer edited, as FileService does. `listRemoteFiles` lists a remote folder's files for name
// search, `@` and the find tool: git's view where the folder is in a repository (tracked and untracked files, ignored
// ones left out), else find without .git and node_modules.
import { posix } from "node:path";
import type { FileSave, FileView, FolderListing, TreeEntry } from "../shared/files.ts";
import {
	fileView,
	folderListing,
	type InsidePath,
	ignoredPath,
	SEARCH_LIMIT,
	type SessionFiles,
	saveText,
} from "./file-service.ts";
import type { TreeStatus } from "./git-service.ts";
import { Disconnected, type Machine, NotFound, shellQuote } from "./machine.ts";

export interface RemoteFilesOptions {
	machine: Machine;
	/** The remote folder. */
	folder: string;
	/** git's statuses and ignored files under the folder; null outside a repository. */
	treeStatus: () => Promise<TreeStatus | null>;
	/** Files whose path contains the query. */
	search: (query: string, limit: number) => Promise<string[]>;
}

// A listing of a remote folder stops at this many files, so a home folder costs a bounded time.
const MAX_FILES = 20_000;
// The viewer reads at most this much of a remote file whole; larger images and PDFs show as binary.
const MAX_WHOLE_BYTES = 32 * 1024 * 1024;
// Without a watcher to say when they change, git's statuses are read again after this long.
const STATUS_TTL_MS = 2000;

/** The files of a remote session's folder. */
export class RemoteFiles implements SessionFiles {
	readonly folder: string;
	// No watcher: a remote folder is read when the pane asks.
	readonly watching = false;
	private readonly options: RemoteFilesOptions;
	private status: { at: number; value: Promise<TreeStatus | null> } | undefined;

	constructor(options: RemoteFilesOptions) {
		this.options = options;
		this.folder = posix.normalize(options.folder);
	}

	follow(): void {}

	unfollow(): void {}

	moved(): void {
		this.status = undefined;
	}

	resolve(input: string): InsidePath {
		const full = posix.resolve(this.folder, input.replaceAll("\\", "/"));
		const path = posix.relative(this.folder, full);
		if (path === ".." || path.startsWith("../")) throw new Error(`${input} is outside the session's folder.`);
		return { full, path };
	}

	file(input: string): InsidePath {
		return this.resolve(input);
	}

	async list(path: string): Promise<FolderListing> {
		const { machine } = this.options;
		const folder = this.resolve(path);
		const [found, status] = await Promise.all([machine.list(folder.full), this.treeStatus()]);
		const entries: TreeEntry[] = [];
		for (const entry of found) {
			if (entry.name === ".git") continue;
			const full = posix.join(folder.full, entry.name);
			const link = entry.kind === "symlink" ? await this.linkTarget(full) : null;
			if (entry.kind === "symlink" && !link) continue;
			if (entry.kind === "other") continue;
			const isFolder = link ? link.folder : entry.kind === "directory";
			const entryPath = folder.path === "" ? entry.name : `${folder.path}/${entry.name}`;
			entries.push({
				name: entry.name,
				path: entryPath,
				kind: isFolder ? "folder" : "file",
				status: isFolder ? null : (status?.changed.get(entryPath) ?? null),
				ignored: status !== null && ignoredPath(status.ignored, entryPath, isFolder),
				outside: link?.outside ?? false,
			});
		}
		return folderListing(entries);
	}

	async read(input: string, head: boolean): Promise<FileView> {
		const { machine } = this.options;
		const { full, path } = this.resolve(input);
		const found = await machine.stat(full);
		if (!found) return { kind: "missing" };
		const real = found.kind === "symlink" ? await machine.stat(await machine.realPath(full)) : found;
		if (real?.kind !== "file") throw new Error(`${path || input} is a folder, not a file.`);
		return fileView(full, real.size, head, {
			start: (bytes) => readStart(machine, full, bytes),
			whole: () => machine.readFile(full, MAX_WHOLE_BYTES),
		});
	}

	async write(input: string, text: string, base: string): Promise<FileSave> {
		const { machine } = this.options;
		const { full, path } = this.resolve(input);
		const found = await machine.stat(full);
		if (!found) return { kind: "changed" };
		const real = found.kind === "symlink" ? await machine.realPath(full) : full;
		if ((await machine.stat(real))?.kind !== "file") throw new Error(`${path || input} is a folder, not a file.`);
		return saveText(text, base, {
			current: () => machine.readFile(real, MAX_WHOLE_BYTES),
			write: (bytes) => machine.writeFile(real, bytes),
		});
	}

	search(query: string): Promise<string[]> {
		return this.options.search(query, SEARCH_LIMIT);
	}

	dispose(): void {}

	// What a link points to: a folder or not, and whether it leads outside the folder; null when it is broken.
	private async linkTarget(full: string): Promise<{ folder: boolean; outside: boolean } | null> {
		const { machine } = this.options;
		try {
			const target = await machine.realPath(full);
			const kind = (await machine.stat(target))?.kind;
			const inside = posix.relative(this.folder, target);
			return { folder: kind === "directory", outside: inside === ".." || inside.startsWith("../") };
		} catch (error) {
			if (error instanceof NotFound) return null;
			throw error;
		}
	}

	private treeStatus(): Promise<TreeStatus | null> {
		const known = this.status;
		if (known && Date.now() - known.at < STATUS_TTL_MS) return known.value;
		const value = this.options.treeStatus().catch((error: unknown) => {
			console.error(`Could not read git's status of ${this.folder}`, error);
			return null;
		});
		this.status = { at: Date.now(), value };
		return value;
	}
}

// The first bytes of a remote file.
async function readStart(machine: Machine, path: string, bytes: number): Promise<Buffer> {
	const chunks: Buffer[] = [];
	const result = await machine.run(`head -c ${bytes} -- ${shellQuote(path)}`, {
		cwd: "/",
		onData: (chunk, stream) => {
			if (stream === "stdout") chunks.push(chunk);
		},
	});
	if (result.kind === "exit" && result.code === 0) return Buffer.concat(chunks);
	throw new Error(`Could not read ${path} (${result.kind === "exit" ? `exit code ${result.code}` : result.kind}).`);
}

/**
 * The files under a remote folder, relative to it with `/`: git's tracked and untracked files where the folder is in
 * a repository (what .gitignore leaves out stays out), else every file find reaches outside .git and node_modules.
 * Stops at MAX_FILES.
 */
export async function listRemoteFiles(machine: Machine, folder: string): Promise<string[]> {
	const script = [
		"if git rev-parse --is-inside-work-tree >/dev/null 2>&1; then",
		"git ls-files -z --cached --others --exclude-standard",
		"else",
		"find . \\( -name .git -o -name node_modules \\) -prune -o -type f -print0",
		"fi",
	].join("\n");
	const stop = new AbortController();
	const files: string[] = [];
	let pending = "";
	const end = await machine.run(script, {
		cwd: folder,
		signal: stop.signal,
		onData: (chunk, stream) => {
			if (stream !== "stdout" || files.length >= MAX_FILES) return;
			const parts = (pending + chunk.toString("utf8")).split("\0");
			pending = parts.pop() ?? "";
			for (const part of parts) {
				if (part !== "") files.push(part.replace(/^\.\//, ""));
			}
			if (files.length >= MAX_FILES) stop.abort();
		},
	});
	if (end.kind === "disconnected") throw new Disconnected(end.reason);
	if (pending !== "" && files.length < MAX_FILES) files.push(pending.replace(/^\.\//, ""));
	return files.slice(0, MAX_FILES);
}
