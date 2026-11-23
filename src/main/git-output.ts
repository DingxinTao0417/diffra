// Reads what git prints for the Changes and Files panes: `status --porcelain=v2 -z`, `diff --numstat -z`,
// `diff --name-status -z`, and one file's patch, split into hunks that can be applied on their own.
import { createHash } from "node:crypto";
import type { DiffHunk, FileStatus, HunkLine } from "../shared/changes.ts";

/** A file `git status` lists: its index and work tree columns (`.` for unchanged), untracked, or conflicted. */
export type StatusEntry =
	| { kind: "tracked"; path: string; index: string; worktree: string }
	| { kind: "untracked"; path: string }
	| { kind: "conflicted"; path: string };

/**
 * The branch lines of `git status --branch`: HEAD's commit (null before the first) and branch, its upstream, and
 * how many commits the branch has that the upstream does not (null without an upstream).
 */
export interface StatusBranch {
	oid: string | null;
	head: string | null;
	upstream: string | null;
	ahead: number | null;
}

/** Reads `git status --porcelain=v2 -z --branch`; `ignored` lists what `--ignored` adds (folders end in `/`). */
export function parseStatus(output: string): { branch: StatusBranch; entries: StatusEntry[]; ignored: string[] } {
	const branch: StatusBranch = { oid: null, head: null, upstream: null, ahead: null };
	const entries: StatusEntry[] = [];
	const ignored: string[] = [];
	const records = output.split("\0");
	for (let index = 0; index < records.length; index += 1) {
		const record = records[index] ?? "";
		const fields = record.split(" ");
		switch (fields[0]) {
			case "#": {
				const value = fields.slice(2).join(" ");
				if (fields[1] === "branch.oid") branch.oid = value === "(initial)" ? null : value;
				if (fields[1] === "branch.head") branch.head = value === "(detached)" ? null : value;
				if (fields[1] === "branch.upstream") branch.upstream = value;
				if (fields[1] === "branch.ab") branch.ahead = Number(fields[2]?.slice(1) ?? 0);
				break;
			}
			case "1": {
				const xy = fields[1] ?? "..";
				entries.push({
					kind: "tracked",
					path: fields.slice(8).join(" "),
					index: xy[0] ?? ".",
					worktree: xy[1] ?? ".",
				});
				break;
			}
			case "2": {
				// A rename: its original path is the next record.
				const xy = fields[1] ?? "..";
				entries.push({
					kind: "tracked",
					path: fields.slice(9).join(" "),
					index: xy[0] ?? ".",
					worktree: xy[1] ?? ".",
				});
				index += 1;
				break;
			}
			case "u":
				entries.push({ kind: "conflicted", path: fields.slice(10).join(" ") });
				break;
			case "?":
				entries.push({ kind: "untracked", path: record.slice(2) });
				break;
			case "!":
				ignored.push(record.slice(2));
				break;
		}
	}
	return { branch, entries, ignored };
}

/** Lines added and removed per path, from `git diff --numstat -z`; binary files count no lines. */
export interface LineCounts {
	additions: number;
	deletions: number;
	binary: boolean;
}

/** Reads `git diff --numstat -z --no-renames`. */
export function parseNumstat(output: string): Map<string, LineCounts> {
	const counts = new Map<string, LineCounts>();
	for (const record of output.split("\0")) {
		const match = /^(\d+|-)\t(\d+|-)\t(.+)$/s.exec(record);
		if (!match) continue;
		const [, added = "", removed = "", path = ""] = match;
		const binary = added === "-";
		counts.set(path, {
			additions: binary ? 0 : Number(added),
			deletions: binary ? 0 : Number(removed),
			binary,
		});
	}
	return counts;
}

/** Reads `git diff --name-status -z --no-renames`: each path with the status its letter means. */
export function parseNameStatus(output: string): Array<{ path: string; status: FileStatus }> {
	const records = output.split("\0");
	const files: Array<{ path: string; status: FileStatus }> = [];
	for (let index = 0; index + 1 < records.length; index += 2) {
		const letter = records[index]?.[0];
		const path = records[index + 1] ?? "";
		if (!letter || path === "") continue;
		files.push({
			path,
			status: letter === "A" ? "added" : letter === "D" ? "deleted" : letter === "U" ? "conflicted" : "modified",
		});
	}
	return files;
}

/** A hunk as git printed it, with the lines of the file header it belongs to, so it can be applied alone. */
export interface RawHunk {
	fileHeader: string[];
	header: string;
	lines: string[];
}

/** One file's patch from `git diff`: its hunks, or binary when git found no text to compare. */
export function parsePatch(patch: string): { hunks: RawHunk[]; binary: boolean } {
	const hunks: RawHunk[] = [];
	let fileHeader: string[] = [];
	let current: RawHunk | undefined;
	let binary = false;
	for (const line of patch.split("\n")) {
		if (line.startsWith("diff --git ")) {
			current = undefined;
			fileHeader = [line];
		} else if (line.startsWith("@@ ")) {
			current = { fileHeader, header: line, lines: [] };
			hunks.push(current);
		} else if (current && /^[ +\-\\]/.test(line)) {
			current.lines.push(line);
		} else if (!current) {
			if (line.startsWith("Binary files ") || line === "GIT binary patch") binary = true;
			if (line !== "") fileHeader.push(line);
		}
	}
	return { hunks, binary: binary && hunks.length === 0 };
}

/** The patch that applies one hunk on its own. */
export function hunkPatch(hunk: RawHunk): string {
	return [...hunk.fileHeader, hunk.header, ...hunk.lines, ""].join("\n");
}

/** A hunk's id: the same lines at the same place get the same id in every scope that shows them. */
export function hunkId(hunk: { header: string; lines: string[] }): string {
	const position = /^@@ [^@]* @@/.exec(hunk.header)?.[0] ?? hunk.header;
	return createHash("sha1")
		.update(`${position}\n${hunk.lines.join("\n")}`)
		.digest("hex")
		.slice(0, 16);
}

/** The hunks to show, with their line numbers, and how many lines were left out after `limit`. */
export function showHunks(raw: RawHunk[], limit: number): { hunks: DiffHunk[]; hidden: number } {
	const hunks: DiffHunk[] = [];
	let shown = 0;
	let hidden = 0;
	for (const hunk of raw) {
		const lines = hunkLines(hunk);
		// Whole hunks only, so what an action applies is what the pane shows; the first one always shows.
		if (hunks.length > 0 && shown + lines.length > limit) {
			hidden += lines.length;
			continue;
		}
		shown += lines.length;
		hunks.push({ id: hunkId(hunk), header: hunk.header, lines });
	}
	return { hunks, hidden };
}

/** A new file's content as one hunk of added lines. */
export function addedHunk(content: string): DiffHunk {
	const text = content.endsWith("\n") ? content.slice(0, -1) : content;
	const raw = text === "" ? [] : text.split("\n").map((line) => `+${line}`);
	const header = `@@ -0,0 +1,${raw.length} @@`;
	return {
		id: hunkId({ header, lines: raw }),
		header,
		lines: raw.map((line, index) => ({ kind: "add", old: null, new: index + 1, text: displayed(line.slice(1)) })),
	};
}

function hunkLines(hunk: RawHunk): HunkLine[] {
	const match = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(hunk.header);
	let oldLine = Number(match?.[1] ?? 0);
	let newLine = Number(match?.[2] ?? 0);
	const lines: HunkLine[] = [];
	for (const raw of hunk.lines) {
		const text = displayed(raw.slice(1));
		if (raw.startsWith("+")) lines.push({ kind: "add", old: null, new: newLine++, text });
		else if (raw.startsWith("-")) lines.push({ kind: "del", old: oldLine++, new: null, text });
		else if (raw.startsWith(" ")) lines.push({ kind: "ctx", old: oldLine++, new: newLine++, text });
		// "\ No newline at end of file" stays in the patch, not on screen.
	}
	return lines;
}

// Lines of files with Windows line ends keep their carriage return in the patch, not on screen.
function displayed(text: string): string {
	return text.endsWith("\r") ? text.slice(0, -1) : text;
}
