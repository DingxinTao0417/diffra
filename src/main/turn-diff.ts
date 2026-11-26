// Read the SDK's recorded before/after snapshots independently of the live file and the Git working tree.
import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { lstat, open, realpath } from "node:fs/promises";
import { basename, dirname, isAbsolute, join } from "node:path";
import type { SessionEntry, TurnFileChanges } from "@diffra-ai/cli";
import { structuredPatch } from "diff";
import type { ChangedFile, ChangeScope, FileDiff } from "../shared/changes.ts";
import { type RawHunk, showHunks } from "./git-output.ts";
import { shortPath } from "./transcript-steps.ts";

const TURN_FILES_ENTRY = "diffra.turn-files";
const MAX_DIFF_LINES = 2000;
const MAX_SNAPSHOT_BYTES = 1024 * 1024;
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
	beforeDir: string | undefined;
	afterDir: string | undefined;
}

/** Read records for the requested turn, or the live turns belonging to a list scope. */
export function scopedTurns(
	turns: readonly TurnFileChanges[],
	branch: readonly SessionEntry[],
	scope: ChangeScope,
	turnId?: string,
): Turn[] {
	const live = new Set(
		turns.filter((turn) => (turnId === undefined ? !turn.undone : turn.turnId === turnId)).map((turn) => turn.turnId),
	);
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
					beforeDir: turn.snapshotDir,
					afterDir: turn.snapshotDir,
				});
				continue;
			}
			known.after = file.after;
			known.afterDir = turn.snapshotDir;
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
export async function turnDiff(change: TurnChange, sessionFile: string | undefined): Promise<FileDiff> {
	const counts = { additions: change.additions, deletions: change.deletions };
	if (change.before.kind === "too-large" || change.after.kind === "too-large") return { kind: "large", ...counts };
	const [before, after] = await Promise.all([
		load(change.before, change.beforeDir, sessionFile),
		load(change.after, change.afterDir, sessionFile),
	]);
	if (before === undefined || after === undefined) return { kind: "unavailable" };
	if (isBinary(before) || isBinary(after)) return { kind: "binary" };
	const patch = structuredPatch("a", "b", before.toString("utf8"), after.toString("utf8"), "", "", {
		context: 3,
		timeout: 150,
	});
	if (!patch) return { kind: "large", ...counts };
	const hunks: RawHunk[] = patch.hunks.map((hunk) => ({
		fileHeader: [],
		header: `@@ -${hunk.oldStart},${hunk.oldLines} +${hunk.newStart},${hunk.newLines} @@`,
		lines: hunk.lines,
	}));
	if (hunks.length === 0) return { kind: "none" };
	return { kind: "text", ...showHunks(hunks, MAX_DIFF_LINES) };
}

// A missing file is empty; null-less `undefined` says the state cannot be read.
async function load(
	state: State,
	snapshotDir: string | undefined,
	sessionFile: string | undefined,
): Promise<Buffer | undefined> {
	if (state.kind === "missing") return Buffer.alloc(0);
	if (state.kind !== "snapshot" || !snapshotDir || !sessionFile || !isAbsolute(snapshotDir) || !SHA.test(state.sha256))
		return undefined;
	try {
		// Imported records cannot name arbitrary directories. Sibling snapshot directories support forks.
		const name = basename(snapshotDir);
		if (!name.endsWith(".snapshots")) return undefined;
		const folder = await realpath(dirname(sessionFile));
		if ((await realpath(dirname(snapshotDir))) !== folder) return undefined;
		const kept = join(folder, name);
		if (!(await lstat(kept)).isDirectory()) return undefined;
		const file = join(kept, state.sha256);
		const info = await lstat(file);
		if (!info.isFile() || info.size > MAX_SNAPSHOT_BYTES) return undefined;
		const handle = await open(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
		try {
			const buffer = Buffer.alloc(info.size + 1);
			const { bytesRead } = await handle.read(buffer);
			const bytes = buffer.subarray(0, bytesRead);
			return bytesRead === info.size && createHash("sha256").update(bytes).digest("hex") === state.sha256
				? bytes
				: undefined;
		} finally {
			await handle.close();
		}
	} catch {
		return undefined;
	}
}

function isBinary(bytes: Buffer): boolean {
	return bytes.subarray(0, 8000).includes(0);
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
