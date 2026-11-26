// The files of one session's panel: the session folder's tree with git status in the Files tab, and a viewer for
// each open file, in a tab of its own, which edits text files. Main keeps the open files with the lines each marks per session
// and sends them in the session stream, so a popped-out panel and the session's windows stay in step; the folder's changes on
// disk have a `files` stream of their own, which main watches only while a window follows it. Also here: how the
// transcript, the palette and a turn's documents pick what Files opens.
import type { ChangedFile, ChangeScope, FileDiff, FileStatus } from "./changes.ts";
import type { SessionSummary } from "./ipc.ts";
import type { ToolStep, TranscriptItem } from "./session.ts";

/** Lines of a file, both ends included, counting from 1. */
export interface LineRange {
	start: number;
	end: number;
}

/** A file the viewer shows (relative to the session's folder, with forward slashes) and the lines it marks. */
export interface FileTarget {
	path: string;
	lines: LineRange | null;
	/** Grows with every new target, so the same file and lines shown again scroll into view again. */
	seq: number;
	comparison?: FileComparison;
	mode?: "file" | "comparison";
}

/** Git paths are repository-relative; turn paths are as recorded in the transcript. */
export type ComparisonSource =
	| { kind: "git"; scope: ChangeScope }
	| { kind: "turn"; turnId: string }
	| { kind: "session" };

export interface FileComparison {
	source: ComparisonSource;
	path: string;
	/** False for a recorded comparison outside the session's folder. */
	canOpenCurrent: boolean;
}

export interface ComparisonView {
	file: ChangedFile;
	diff: FileDiff;
	defaultBranch?: string;
}

/** The files open in tabs of the panel, each once, with the lines it marks. */
export interface FilesState {
	open: FileTarget[];
}

/** An entry of a folder in the tree; `path` is relative to the session's folder, with forward slashes. */
export interface TreeEntry {
	name: string;
	path: string;
	kind: "file" | "folder";
	/** What git says about the file; null for unchanged files, for folders and outside a repository. */
	status: FileStatus | null;
	/** git ignores it, or it is inside a folder git ignores. */
	ignored: boolean;
	/** A link that leads outside the session's folder: listed, never opened. */
	outside: boolean;
}

/** One folder's entries, folders first; `more` counts the entries left out past the limit. */
export interface FolderListing {
	entries: TreeEntry[];
	more: number;
}

/** What the viewer shows of a file: its text, an image or a PDF as base64 data, or why it shows neither. */
export type FileView =
	/**
	 * `head`: the file is too large, and this is its first PREVIEW_LINES lines (read only). `hash` is the SHA-256 of
	 * the file's bytes as read, which a save names so it never overwrites a change it did not see; null with `head`.
	 */
	| { kind: "text"; size: number; text: string; head: boolean; hash: string | null }
	| { kind: "large"; size: number }
	| { kind: "image"; size: number; mimeType: string; data: string }
	| { kind: "pdf"; size: number; data: string }
	/** A Word document as HTML its converter made (images inline as data: URLs); the window shows it in a sandboxed frame. */
	| { kind: "document"; size: number; html: string }
	/** A workbook's sheets as cell text; `truncated` says rows or columns were left out. */
	| { kind: "sheets"; size: number; sheets: SheetView[] }
	| { kind: "binary"; size: number }
	| { kind: "missing" };

/** One sheet of a workbook, as far as the viewer shows it. */
export interface SheetView {
	name: string;
	rows: string[][];
	truncated: boolean;
}

/** How a save went: written (with the hash of what is on disk now), or refused because the file is not what was read. */
export type FileSave = { kind: "saved"; hash: string } | { kind: "changed" };

/** The most characters of text a save writes: as large as the viewer edits (1 MiB of text), with room. */
export const SAVE_LIMIT = 4 * 1024 * 1024;

/** How many lines "Show first 2,000 lines" shows of a file too large to preview. */
export const PREVIEW_LINES = 2000;

/** What the `files` stream starts with: the session's folder, and whether main watches it for changes. */
export interface FilesWatch {
	folder: string;
	watching: boolean;
}

/** A change in the folder on disk: these files changed, only git's statuses changed, or too much to name. */
export type FilesChange = { kind: "changed"; paths: string[] } | { kind: "status" } | { kind: "reset" };

/** A file a link points to, and its lines. */
export interface FileReference {
	path: string;
	lines: LineRange | null;
}

/**
 * The file a transcript step opens in Files: what Read read (at its first line), Write wrote, or Edit changed (at its
 * first changed line). Null for other steps and for files outside the session's folder, which steps name by their
 * absolute path.
 */
export function stepFile(step: ToolStep): FileReference | null {
	switch (step.kind) {
		case "read":
			return insideFolder(step.path) ? { path: step.path, lines: step.lines ? lineRange(step.lines) : null } : null;
		case "write":
			return insideFolder(step.path) ? { path: step.path, lines: null } : null;
		case "edit": {
			if (!insideFolder(step.path)) return null;
			const changed = step.change?.diff.lines.find((line) => line.kind === "add" || line.kind === "del");
			const line = changed && changed.kind !== "gap" ? changed.number : null;
			return { path: step.path, lines: line ? { start: line, end: line } : null };
		}
		default:
			return null;
	}
}

/**
 * The file a link in a reply names: a relative link or code such as `src/todo.js:19`, `src/todo.js:19-25` or
 * `src/todo.js#L19-L25`. `code` is inline code, which counts as a path only with a folder in it, so a file name
 * or a version in prose stays text. Null for web addresses and anything else.
 */
export function fileReference(text: string, source: "link" | "code"): FileReference | null {
	const trimmed = text.trim();
	// A scheme ("https:", "mailto:") is two letters or more before a colon; "C:" is a drive, "todo.js:19" a line.
	if (trimmed === "" || trimmed.startsWith("#") || /\s/.test(trimmed) || /^[a-z][a-z0-9+.-]+:(?!\d)/i.test(trimmed)) {
		return null;
	}
	const match = /^(.+?)(?::(\d+)(?:-(\d+))?|#L(\d+)(?:-L?(\d+))?)?$/.exec(trimmed);
	const path = match?.[1]?.replace(/^\.\//, "");
	if (!match || !path) return null;
	if (source === "code" && (!/[\\/]/.test(path) || !/\.[A-Za-z][A-Za-z0-9]*$/.test(path))) return null;
	const start = Number(match[2] ?? match[4] ?? 0);
	const end = Number(match[3] ?? match[5] ?? start);
	return { path: safeDecode(path), lines: start > 0 ? { start, end: Math.max(start, end) } : null };
}

/** Whether a path a turn or a step names is inside the session's folder, which names those relative to it. */
export function insideFolder(path: string): boolean {
	return path !== "" && path !== "." && !/^([A-Za-z]:)?[\\/]/.test(path) && !/^\.\.([\\/]|$)/.test(path);
}

/**
 * The session a palette file result opens in: the session on screen when it belongs to the file's workspace, else
 * the workspace's latest session that is not archived; null when the workspace has none.
 */
export function paletteSession(sessions: SessionSummary[], workspaceId: string, shown: string | null): string | null {
	const own = sessions.filter((session) => session.workspaceId === workspaceId);
	if (shown !== null && own.some((session) => session.id === shown)) return shown;
	const latest = own
		.filter((session) => session.archivedAt === null)
		.sort((a, b) => b.modified - a.modified)
		.at(0);
	return latest?.id ?? null;
}

/**
 * The transcript item that edited `path` in the latest turn (since the last user message): a finished Edit or Write
 * step, or the turn's record of the files it changed. The viewer says "Diffra just edited this file" until the user
 * dismisses that item; null when the latest turn did not edit the file.
 */
export function latestEdit(items: TranscriptItem[], path: string): string | null {
	for (let index = items.length - 1; index >= 0; index -= 1) {
		const item = items[index];
		if (!item || item.kind === "user") return null;
		if (item.kind === "turn_files" && !item.undone) {
			if (item.files.some((file) => file.path === path && file.kind !== "deleted")) return item.id;
		}
		if (
			item.kind === "tool" &&
			item.status === "done" &&
			(item.step.kind === "edit" || item.step.kind === "write") &&
			item.step.path === path
		) {
			return item.id;
		}
	}
	return null;
}

// "120" or "1-120", as Read steps name their lines.
function lineRange(text: string): LineRange | null {
	const [start = 0, end = start] = text.split("-").map(Number);
	return start > 0 ? { start, end: Math.max(start, end) } : null;
}

// Links in markdown come percent-encoded ("my%20file.md").
function safeDecode(path: string): string {
	try {
		return decodeURIComponent(path);
	} catch {
		return path;
	}
}
