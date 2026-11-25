// The Changes pane for a folder that is not a git repository: what the session's turns changed, from the SDK's
// per-turn records (`diffra.turn-files` entries) and the before/after snapshots they name. A file's change is its
// state before the first turn that touched it against its state after the last one. Only what the edit and write
// tools changed is recorded, so a file a shell command changed is not listed.
import { readFile } from "node:fs/promises";
import { isAbsolute, join, relative } from "node:path";
import type { SessionEntry, TurnFileChanges } from "@diffra-ai/cli";
import { structuredPatch } from "diff";
import type { ChangedFile, ChangeScope, FileDiff } from "../shared/changes.ts";
import { type RawHunk, showHunks } from "./git-output.ts";

const TURN_FILES_ENTRY = "diffra.turn-files";
const MAX_DIFF_LINES = 2000;
const SHA = /^[0-9a-f]{64}$/;

/** A file's state in a record: absent, a snapshot by its SHA-256, or too large to have been kept. */
type State = { kind: "missing" } | { kind: "snapshot"; sha256: string } | { kind: "too-large" };

interface Recorded {
	path: string;
	before: State;
	after: State;
	additions: number;
	deletions: number;
}

interface Turn {
	turnId: string;
	snapshotDir: string | undefined;
	files: Recorded[];
}

/** One file's change over the scope's turns. */
export interface TurnChange {
	/** The path as the pane shows it: relative to the session's folder when inside it. */
	path: string;
	status: "added" | "modified" | "deleted";
	additions: number;
	deletions: number;
	before: State;
	after: State;
	snapshotDir: string | undefined;
}

/** The turns the scope compares: the latest one that was not undone, or all of those that were not. */
export function scopedTurns(
	turns: readonly TurnFileChanges[],
	branch: readonly SessionEntry[],
	scope: ChangeScope,
): Turn[] {
	const live = new Set(turns.filter((turn) => !turn.undone).map((turn) => turn.turnId));
	const records = branch.flatMap((entry) => {
		if (entry.type !== "custom" || entry.customType !== TURN_FILES_ENTRY) return [];
		const turn = readTurn(entry.data);
		return turn && live.has(turn.turnId) ? [turn] : [];
	});
	return scope.kind === "last-turn" ? records.slice(-1) : records;
}

/** The files the turns changed, each from its state before the first turn that touched it to its state after the last. */
export function turnChanges(turns: readonly Turn[], cwd: string): TurnChange[] {
	const merged = new Map<string, TurnChange>();
	for (const turn of turns) {
		for (const file of turn.files) {
			const known = merged.get(file.path);
			if (!known) {
				merged.set(file.path, {
					path: shortPath(file.path, cwd),
					status: "modified",
					additions: file.additions,
					deletions: file.deletions,
					before: file.before,
					after: file.after,
					snapshotDir: turn.snapshotDir,
				});
				continue;
			}
			known.after = file.after;
			// Counts of the turns add up; they are exact when one turn changed the file, an upper bound otherwise.
			known.additions += file.additions;
			known.deletions += file.deletions;
		}
	}
	return [...merged.values()]
		.flatMap((change) => {
			if (change.before.kind === "missing" && change.after.kind === "missing") return [];
			const status =
				change.before.kind === "missing" ? "added" : change.after.kind === "missing" ? "deleted" : "modified";
			return [{ ...change, status } as TurnChange];
		})
		.sort((a, b) => a.path.localeCompare(b.path));
}

/** A change as the pane lists a file. */
export function changedFile(change: TurnChange): ChangedFile {
	return {
		path: change.path,
		status: change.status,
		staged: null,
		additions: change.additions,
		deletions: change.deletions,
		binary: false,
	};
}

/** One file's diff, from the snapshots the records name. */
export async function turnDiff(change: TurnChange): Promise<FileDiff> {
	const counts = { additions: change.additions, deletions: change.deletions };
	const [before, after] = await Promise.all([
		load(change.before, change.snapshotDir),
		load(change.after, change.snapshotDir),
	]);
	// A side that is too large, or whose snapshot is gone, cannot be compared.
	if (before === undefined || after === undefined) return { kind: "large", ...counts };
	if (isBinary(before) || isBinary(after)) return { kind: "binary" };
	const patch = structuredPatch("a", "b", before.toString("utf8"), after.toString("utf8"), "", "", { context: 3 });
	const hunks: RawHunk[] = patch.hunks.map((hunk) => ({
		fileHeader: [],
		header: `@@ -${hunk.oldStart},${hunk.oldLines} +${hunk.newStart},${hunk.newLines} @@`,
		lines: hunk.lines,
	}));
	if (hunks.length === 0) return { kind: "none" };
	return { kind: "text", ...showHunks(hunks, MAX_DIFF_LINES) };
}

// A missing file is empty; null-less `undefined` says the state cannot be read.
async function load(state: State, snapshotDir: string | undefined): Promise<Buffer | undefined> {
	if (state.kind === "missing") return Buffer.alloc(0);
	if (state.kind === "too-large" || snapshotDir === undefined || !SHA.test(state.sha256)) return undefined;
	try {
		return await readFile(join(snapshotDir, state.sha256));
	} catch {
		return undefined;
	}
}

function isBinary(bytes: Buffer): boolean {
	return bytes.subarray(0, 8000).includes(0);
}

function shortPath(path: string, cwd: string): string {
	if (!isAbsolute(path)) return path.replaceAll("\\", "/");
	const inside = relative(cwd, path);
	return inside === "" || inside.startsWith("..") || isAbsolute(inside) ? path : inside.replaceAll("\\", "/");
}

function readTurn(data: unknown): Turn | undefined {
	if (typeof data !== "object" || data === null) return undefined;
	const { turnId, snapshotDir, files } = data as Record<string, unknown>;
	if (typeof turnId !== "string" || !Array.isArray(files)) return undefined;
	return {
		turnId,
		snapshotDir: typeof snapshotDir === "string" ? snapshotDir : undefined,
		files: files.flatMap((file) => {
			const read = readRecorded(file);
			return read ? [read] : [];
		}),
	};
}

function readRecorded(file: unknown): Recorded | undefined {
	if (typeof file !== "object" || file === null) return undefined;
	const { path, before, after, additions, deletions } = file as Record<string, unknown>;
	if (typeof path !== "string") return undefined;
	return {
		path,
		before: readState(before),
		after: readState(after),
		additions: typeof additions === "number" ? additions : 0,
		deletions: typeof deletions === "number" ? deletions : 0,
	};
}

function readState(state: unknown): State {
	if (typeof state !== "object" || state === null) return { kind: "too-large" };
	const { kind, sha256 } = state as Record<string, unknown>;
	if (kind === "missing") return { kind: "missing" };
	if (kind === "snapshot" && typeof sha256 === "string") return { kind: "snapshot", sha256 };
	return { kind: "too-large" };
}
