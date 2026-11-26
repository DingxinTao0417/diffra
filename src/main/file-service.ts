// The Files pane's side in main for one session (the FileService of design §3): the session folder's tree, one
// folder at a time, with git's statuses and ignored files from the git service; reading a file for the viewer (its
// text, an image or a PDF as data, or why it shows neither); name search through the file index; and the folder's
// changes on disk, watched while a window follows them; and saving a text file the viewer edited, only when it is
// still what the viewer read. Every path a window or Diffra names is resolved here against the folder, through links,
// and refused outside it. Nothing here creates, renames or deletes a file.
import { createHash } from "node:crypto";
import { type Dirent, existsSync, realpathSync, statSync } from "node:fs";
import { open, readdir, readFile, realpath, stat, writeFile } from "node:fs/promises";
import { extname, isAbsolute, join, relative, resolve, sep } from "node:path";
import mammoth from "mammoth";
import WordExtractor from "word-extractor";
import * as XLSX from "xlsx";
import {
	type FileSave,
	type FilesChange,
	type FileView,
	type FolderListing,
	PREVIEW_LINES,
	type SheetView,
	type TreeEntry,
} from "../shared/files.ts";
import { FolderWatcher, type WatchFolder, watchFolder } from "./file-watch.ts";
import type { TreeStatus } from "./git-service.ts";

export interface FileServiceOptions {
	/** The session's folder; it changes when the session's runtime switches to a session in another folder. */
	cwd: () => string;
	/** git's statuses and ignored files under a folder; null outside a repository. */
	treeStatus: (cwd: string) => Promise<TreeStatus | null>;
	/** Files whose path contains the query, as the file index finds them. */
	search: (folder: string, query: string, limit: number) => Promise<string[]>;
	/** Watches the folder; fs.watch on the whole tree unless a test passes a fake. */
	watch?: WatchFolder;
	/** The folder changed on disk while watched. */
	onChange: (change: FilesChange) => void;
}

/** A path inside the session's folder: its real absolute path, and its path relative to the folder ("" for itself). */
export interface InsidePath {
	full: string;
	path: string;
}

/**
 * What the Files pane reads of a session's folder: the folder on this machine (FileService), or on the session's SSH
 * server (RemoteFiles, remote-files.ts), where `full` paths are the machine's own.
 */
export interface SessionFiles {
	/** The folder as the pane names it. */
	readonly folder: string;
	readonly watching: boolean;
	follow(): void;
	unfollow(): void;
	moved(): void;
	/** Trust boundary: a path a window or Diffra names, inside the folder; throws otherwise. */
	resolve(input: string): InsidePath;
	/** A file to show, inside the folder. */
	file(input: string): InsidePath;
	list(path: string): Promise<FolderListing>;
	read(input: string, head: boolean): Promise<FileView>;
	/** Writes a text file the viewer edited, unless its bytes no longer have the hash the viewer read. */
	write(input: string, text: string, base: string): Promise<FileSave>;
	search(query: string): Promise<string[]>;
	dispose(): void;
}

/** What the viewer makes of a file, from its name, size and first bytes. */
export type PreviewKind = "image" | "pdf" | "docx" | "doc" | "sheet" | "binary" | "large" | "text";

/** A folder lists this many entries; a search this many files. */
export const MAX_ENTRIES = 2000;
export const SEARCH_LIMIT = 50;
// Text over this size, or with more lines, is too large to preview; its first lines come from this much of it.
const MAX_TEXT_BYTES = 1024 * 1024;
const MAX_TEXT_LINES = 10_000;
const HEAD_BYTES = 512 * 1024;
// Images and PDFs reach the window as base64 data up to these sizes; larger ones show as binary files.
const MAX_IMAGE_BYTES = 20 * 1024 * 1024;
const MAX_PDF_BYTES = 32 * 1024 * 1024;
// Office files are read in main, which a very large one would hold up.
const MAX_OFFICE_BYTES = 20 * 1024 * 1024;
// A sheet shows this many rows and columns; the rest is left out.
const MAX_SHEET_ROWS = 1000;
const MAX_SHEET_COLUMNS = 50;
const SHEET_TYPES = new Set(["xlsx", "xls"]);
// git calls binary what has a NUL byte in its first 8000 bytes.
const BINARY_PROBE_BYTES = 8000;
// Without a watcher to say when they change, git's statuses are read again after this long.
const STATUS_TTL_MS = 2000;
const IMAGE_TYPES: Record<string, string> = {
	png: "image/png",
	jpg: "image/jpeg",
	jpeg: "image/jpeg",
	gif: "image/gif",
	webp: "image/webp",
	bmp: "image/bmp",
	ico: "image/x-icon",
	avif: "image/avif",
	svg: "image/svg+xml",
};

/** One session's files on this machine. */
export class FileService implements SessionFiles {
	private readonly options: FileServiceOptions;
	private readonly watcher: FolderWatcher;
	private followers = 0;
	private status: { at: number; folder: string; value: Promise<TreeStatus | null> } | undefined;

	constructor(options: FileServiceOptions) {
		this.options = options;
		this.watcher = new FolderWatcher({
			watch: options.watch ?? watchFolder,
			onChange: (change) => {
				this.status = undefined;
				options.onChange(change);
			},
		});
	}

	/** The session's folder. */
	get folder(): string {
		return this.options.cwd();
	}

	/** Whether the folder is watched for changes now. */
	get watching(): boolean {
		return this.watcher.watching;
	}

	/** A window follows the folder's changes; the first one starts the watcher. */
	follow(): void {
		this.followers += 1;
		if (this.followers === 1) this.watcher.start(this.folder);
	}

	/** A window stopped following; the last one stops the watcher. */
	unfollow(): void {
		this.followers = Math.max(0, this.followers - 1);
		if (this.followers === 0) this.watcher.stop();
	}

	/** The session works in another folder now: the watcher follows it, and windows read what they show again. */
	moved(): void {
		this.status = undefined;
		if (this.followers === 0) return;
		this.watcher.start(this.folder);
		this.options.onChange({ kind: "reset" });
	}

	/** Trust boundary: resolves a path a window or Diffra names; throws when it is outside the folder or missing. */
	resolve(input: string): InsidePath {
		return resolveInside(this.folder, input);
	}

	/** A file to show: inside the folder, existing, and not a folder. */
	file(input: string): InsidePath {
		const found = this.resolve(input);
		if (!statSync(found.full).isFile()) throw new Error(`${found.path || input} is a folder, not a file.`);
		return found;
	}

	/** One folder's entries, folders first, each with git's status and whether git ignores it. */
	async list(path: string): Promise<FolderListing> {
		const folder = this.resolve(path);
		const root = realpathSync.native(this.folder);
		const [dirents, status] = await Promise.all([readdir(folder.full, { withFileTypes: true }), this.treeStatus()]);
		const entries: TreeEntry[] = [];
		for (const dirent of dirents) {
			if (dirent.name === ".git") continue;
			const kind = await entryKind(dirent, join(folder.full, dirent.name), root);
			if (!kind) continue;
			const entryPath = folder.path === "" ? dirent.name : `${folder.path}/${dirent.name}`;
			entries.push({
				name: dirent.name,
				path: entryPath,
				kind: kind.folder ? "folder" : "file",
				status: kind.folder ? null : (status?.changed.get(entryPath) ?? null),
				ignored: status !== null && ignoredPath(status.ignored, entryPath, kind.folder),
				outside: kind.outside,
			});
		}
		return folderListing(entries);
	}

	/** A file for the viewer; `head` reads the first lines of a text file too large to preview. */
	async read(input: string, head: boolean): Promise<FileView> {
		// A file deleted while shown is missing, but only a path inside the folder may say so.
		const folder = this.folder;
		const named = isAbsolute(input) ? input : join(folder, input);
		if (!inside(resolve(folder), resolve(named))) throw new Error(`${input} is outside the session's folder.`);
		if (!existsSync(named)) return { kind: "missing" };
		const found = this.file(input);
		const { size } = await stat(found.full);
		return fileView(found.full, size, head, {
			start: (bytes) => readStart(found.full, bytes),
			whole: () => readFile(found.full),
		});
	}

	async write(input: string, text: string, base: string): Promise<FileSave> {
		const found = this.file(input);
		return saveText(text, base, {
			current: () => readFile(found.full),
			write: (bytes) => writeFile(found.full, bytes),
		});
	}

	/** Files whose path contains the query, file name matches first. */
	search(query: string): Promise<string[]> {
		return this.options.search(this.folder, query, SEARCH_LIMIT);
	}

	/** Stops watching; the session ends. */
	dispose(): void {
		this.followers = 0;
		this.watcher.stop();
	}

	// One git status serves every folder a window lists at once; the watcher says when it is out of date.
	private treeStatus(): Promise<TreeStatus | null> {
		const folder = this.folder;
		const known = this.status;
		const fresh = known && known.folder === folder && (this.watching || Date.now() - known.at < STATUS_TTL_MS);
		if (fresh) return known.value;
		const value = this.options.treeStatus(folder).catch((error: unknown) => {
			console.error(`Could not read git's status of ${folder}`, error);
			return null;
		});
		this.status = { at: Date.now(), folder, value };
		return value;
	}
}

/**
 * Trust boundary: a path a window or Diffra names, relative to the folder or absolute, resolved through links. Throws
 * when it does not exist or leads outside the folder (`..`, an absolute path elsewhere, a link pointing out).
 */
export function resolveInside(folder: string, input: string): InsidePath {
	const root = realpathSync.native(folder);
	const named = isAbsolute(input) ? input : join(root, input);
	let full: string;
	try {
		full = realpathSync.native(named);
	} catch {
		throw new Error(`${input} is not in the session's folder.`);
	}
	if (!inside(root, full)) throw new Error(`${input} is outside the session's folder.`);
	return { full, path: relative(root, full).split(sep).join("/") };
}

/**
 * What the viewer shows of a file of `size` bytes named `name`, read through `start` (its first bytes) and `whole`;
 * `head` reads the first lines of a text file too large to preview.
 */
export async function fileView(
	name: string,
	size: number,
	head: boolean,
	bytes: { start: (count: number) => Promise<Buffer>; whole: () => Promise<Buffer> },
): Promise<FileView> {
	const probe = await bytes.start(BINARY_PROBE_BYTES);
	switch (previewKind(name, size, probe)) {
		case "image":
			return {
				kind: "image",
				size,
				mimeType: IMAGE_TYPES[extension(name)] ?? "image/png",
				data: (await bytes.whole()).toString("base64"),
			};
		case "pdf":
			return { kind: "pdf", size, data: (await bytes.whole()).toString("base64") };
		case "docx":
			return officeOrBinary(size, async () => ({
				kind: "document",
				size,
				html: (await mammoth.convertToHtml({ buffer: await bytes.whole() })).value,
			}));
		case "doc":
			return officeOrBinary(size, async () => ({
				kind: "document",
				size,
				html: textHtml((await new WordExtractor().extract(await bytes.whole())).getBody()),
			}));
		case "sheet":
			return officeOrBinary(size, async () => ({ kind: "sheets", size, sheets: readSheets(await bytes.whole()) }));
		case "binary":
			return { kind: "binary", size };
		case "large":
			if (!head) return { kind: "large", size };
			return {
				kind: "text",
				size,
				text: firstLines(decode(await bytes.start(HEAD_BYTES))),
				head: true,
				hash: null,
			};
		case "text": {
			const whole = await bytes.whole();
			const text = decode(whole);
			if (lineCount(text) <= MAX_TEXT_LINES)
				return { kind: "text", size, text, head: false, hash: contentHash(whole) };
			return head ? { kind: "text", size, text: firstLines(text), head: true, hash: null } : { kind: "large", size };
		}
	}
}

/**
 * Saves `text` over a file whose bytes still hash to `base`, keeping the byte order mark it had (the viewer reads the
 * text without it). A file that changed since, or is no longer text the viewer edits, is left as it is.
 */
export async function saveText(
	text: string,
	base: string,
	file: { current: () => Promise<Buffer>; write: (bytes: Buffer) => Promise<void> },
): Promise<FileSave> {
	const current = await file.current();
	if (contentHash(current) !== base) return { kind: "changed" };
	const bom = current.subarray(0, 3).equals(BOM) ? BOM : Buffer.alloc(0);
	const bytes = Buffer.concat([bom, Buffer.from(text, "utf8")]);
	await file.write(bytes);
	return { kind: "saved", hash: contentHash(bytes) };
}

/** The SHA-256 of a file's bytes, which tells a save whether the file is still what the viewer read. */
export function contentHash(bytes: Uint8Array): string {
	return createHash("sha256").update(bytes).digest("hex");
}

const BOM = Buffer.from([0xef, 0xbb, 0xbf]);

/** What the viewer makes of a file: an image or a PDF to preview, binary, too large, or text. */
export function previewKind(name: string, size: number, probe: Uint8Array): PreviewKind {
	const type = extension(name);
	if (type in IMAGE_TYPES) return size <= MAX_IMAGE_BYTES ? "image" : "binary";
	if (type === "pdf") return size <= MAX_PDF_BYTES ? "pdf" : "binary";
	if (type === "docx" || type === "doc" || SHEET_TYPES.has(type)) {
		if (size > MAX_OFFICE_BYTES) return "binary";
		return type === "docx" ? "docx" : type === "doc" ? "doc" : "sheet";
	}
	if (probe.includes(0)) return "binary";
	return size > MAX_TEXT_BYTES ? "large" : "text";
}

/**
 * Whether a file may open in the system's default app: images, PDFs and Word and Excel files, never something that
 * could run (not the macro-enabled .docm and .xlsm, nor scripts).
 */
export function opensInDefaultApp(name: string): boolean {
	const type = extension(name);
	return type in IMAGE_TYPES || type === "pdf" || type === "docx" || type === "doc" || SHEET_TYPES.has(type);
}

// An Office file that fails to parse (a corrupt one, or a password-protected one) shows as a binary file.
async function officeOrBinary(size: number, read: () => Promise<FileView>): Promise<FileView> {
	try {
		return await read();
	} catch {
		return { kind: "binary", size };
	}
}

// Plain text as paragraphs of HTML.
function textHtml(text: string): string {
	const escaped = (line: string) => line.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
	return text
		.split(/\r?\n/)
		.map((line) => `<p>${escaped(line) || "<br>"}</p>`)
		.join("");
}

// The cells of each sheet as the text Excel shows (formatted values), cut to MAX_SHEET_ROWS by MAX_SHEET_COLUMNS.
function readSheets(bytes: Buffer): SheetView[] {
	const book = XLSX.read(bytes, { type: "buffer", cellDates: true, sheetRows: MAX_SHEET_ROWS + 1 });
	return book.SheetNames.map((name) => {
		const rows = XLSX.utils.sheet_to_json<unknown[]>(book.Sheets[name] ?? {}, {
			header: 1,
			raw: false,
			defval: "",
			blankrows: true,
		});
		const cut = rows.length > MAX_SHEET_ROWS || rows.some((row) => row.length > MAX_SHEET_COLUMNS);
		return {
			name,
			truncated: cut,
			rows: rows
				.slice(0, MAX_SHEET_ROWS)
				.map((row) => row.slice(0, MAX_SHEET_COLUMNS).map((cell) => String(cell ?? ""))),
		};
	});
}

/** A folder's entries as the tree lists them: folders first, by name, at most MAX_ENTRIES. */
export function folderListing(entries: TreeEntry[]): FolderListing {
	entries.sort(
		(a, b) =>
			Number(b.kind === "folder") - Number(a.kind === "folder") ||
			a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" }),
	);
	return { entries: entries.slice(0, MAX_ENTRIES), more: Math.max(0, entries.length - MAX_ENTRIES) };
}

/** The first PREVIEW_LINES lines of a text. */
export function firstLines(text: string): string {
	return text.split(/\r?\n/).slice(0, PREVIEW_LINES).join("\n");
}

/** Whether git ignores a path: itself, or a folder it is in (git lists an ignored folder once, with `/`). */
export function ignoredPath(ignored: Set<string>, path: string, folder: boolean): boolean {
	if (ignored.has(path) || (folder && ignored.has(`${path}/`))) return true;
	for (let end = path.indexOf("/"); end !== -1; end = path.indexOf("/", end + 1)) {
		if (ignored.has(path.slice(0, end + 1))) return true;
	}
	return false;
}

// Whether `full` is the folder or inside it; both are absolute, with links resolved where it matters.
function inside(root: string, full: string): boolean {
	const path = relative(root, full);
	return path === "" || (path !== ".." && !path.startsWith(`..${sep}`) && !isAbsolute(path));
}

// What a folder entry is; a link counts as what it points to, outside the folder or not, and a broken one not at all.
async function entryKind(
	dirent: Dirent,
	full: string,
	root: string,
): Promise<{ folder: boolean; outside: boolean } | null> {
	if (dirent.isDirectory()) return { folder: true, outside: false };
	if (dirent.isFile()) return { folder: false, outside: false };
	if (!dirent.isSymbolicLink()) return null;
	try {
		const target = await realpath(full);
		return { folder: (await stat(target)).isDirectory(), outside: !inside(root, target) };
	} catch {
		return null;
	}
}

async function readStart(file: string, bytes: number): Promise<Buffer> {
	const handle = await open(file, "r");
	try {
		const buffer = Buffer.alloc(bytes);
		const { bytesRead } = await handle.read(buffer, 0, bytes, 0);
		return buffer.subarray(0, bytesRead);
	} finally {
		await handle.close();
	}
}

function decode(buffer: Buffer): string {
	return buffer.toString("utf8").replace(/^﻿/, "");
}

function lineCount(text: string): number {
	let count = 1;
	for (let index = text.indexOf("\n"); index !== -1; index = text.indexOf("\n", index + 1)) count += 1;
	return count;
}

function extension(name: string): string {
	return extname(name).slice(1).toLowerCase();
}
