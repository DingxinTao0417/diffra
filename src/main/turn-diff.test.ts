import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { SessionEntry, TurnFileChanges } from "@diffra-ai/cli";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { changedFile, scopedTurns, turnChanges, turnDiff } from "./turn-diff.ts";

let dir: string;
beforeEach(async () => {
	dir = await mkdtemp(join(tmpdir(), "turn-diff-"));
	await mkdir(join(dir, "first.snapshots"));
});
afterEach(() => rm(dir, { recursive: true, force: true }));

async function snapshot(text: string): Promise<{ kind: "snapshot"; sha256: string }> {
	const sha256 = createHash("sha256").update(text).digest("hex");
	await writeFile(join(dir, "first.snapshots", sha256), text);
	return { kind: "snapshot", sha256 };
}

const entry = (turnId: string, files: unknown[]) =>
	({
		type: "custom",
		customType: "diffra.turn-files",
		data: { turnId, snapshotDir: join(dir, "first.snapshots"), files },
	}) as unknown as SessionEntry;
const turn = (turnId: string, undone = false): TurnFileChanges => ({ turnId, files: [], undone });

describe("turn diff", () => {
	it("merges turns into one change from the first state to the last", async () => {
		const path = "/work/a.txt";
		const first = entry("t1", [
			{ path, before: { kind: "missing" }, after: await snapshot("one\n"), additions: 1, deletions: 0 },
		]);
		const second = entry("t2", [
			{ path, before: await snapshot("one\n"), after: await snapshot("one\ntwo\n"), additions: 1, deletions: 0 },
		]);
		const turns = [turn("t1"), turn("t2")];
		const all = turnChanges(scopedTurns(turns, [first, second], { kind: "uncommitted" }), "/work");
		expect(all.map((change) => [change.path, change.status])).toEqual([["a.txt", "added"]]);
		expect(changedFile(all[0]!).additions).toBe(2);
		const diff = await turnDiff(all[0]!, join(dir, "session.jsonl"));
		expect(diff.kind === "text" && diff.hunks[0]?.lines.map((line) => line.kind)).toEqual(["add", "add"]);

		const last = turnChanges(scopedTurns(turns, [first, second], { kind: "last-turn" }), "/work");
		expect(last[0]?.status).toBe("modified");
		const lastDiff = await turnDiff(last[0]!, join(dir, "session.jsonl"));
		expect(lastDiff.kind === "text" && lastDiff.hunks[0]?.lines.filter((line) => line.kind === "add")).toHaveLength(
			1,
		);
	});

	it("leaves out undone turns and says when a side cannot be compared", async () => {
		const path = "/work/b.bin";
		const done = entry("t1", [
			{ path, before: { kind: "too-large" }, after: await snapshot("x"), additions: 0, deletions: 0 },
		]);
		const undone = entry("t2", [
			{ path: "/work/c", before: { kind: "missing" }, after: await snapshot("c"), additions: 1, deletions: 0 },
		]);
		const changes = turnChanges(
			scopedTurns([turn("t1"), turn("t2", true)], [done, undone], { kind: "uncommitted" }),
			"/work",
		);
		expect(changes.map((change) => change.path)).toEqual(["b.bin"]);
		expect((await turnDiff(changes[0]!, join(dir, "session.jsonl"))).kind).toBe("large");
	});

	it("reports a binary file", async () => {
		const path = "/work/d.png";
		const record = entry("t1", [
			{ path, before: { kind: "missing" }, after: await snapshot("a\0b"), additions: 0, deletions: 0 },
		]);
		const [change] = turnChanges(scopedTurns([turn("t1")], [record], { kind: "uncommitted" }), "/work");
		expect((await turnDiff(change!, join(dir, "session.jsonl"))).kind).toBe("binary");
	});

	it("selects an exact turn and reports missing or corrupted snapshots instead of comparing the disk file", async () => {
		const path = "test.txt";
		const added = await snapshot("first version\n");
		const records = [
			entry("one", [{ path, before: { kind: "missing" }, after: added }]),
			entry("two", [{ path, before: added, after: await snapshot("second version\n") }]),
		];
		const [change] = turnChanges(scopedTurns([turn("one"), turn("two")], records, { kind: "last-turn" }, "one"), dir);
		const session = join(dir, "session.jsonl");
		await writeFile(join(dir, path), "current disk version\n");
		const diff = await turnDiff(change!, session);
		expect(diff.kind === "text" && diff.hunks[0]?.lines.map((line) => line.text)).toEqual(["first version"]);
		await writeFile(join(dir, "first.snapshots", added.sha256), "wrong contents");
		expect(await turnDiff(change!, session)).toEqual({ kind: "unavailable" });
		expect(await turnDiff(change!, join(dir, "elsewhere", "session.jsonl"))).toEqual({ kind: "unavailable" });
	});
});
