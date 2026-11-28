import { resolve } from "node:path";
import { fauxAssistantMessage, fauxToolCall } from "@diffra-ai/ai";
import type { SessionEntry, TurnFileChanges } from "@diffra-ai/cli";
import { describe, expect, it } from "vitest";
import { replayBranch } from "./designs.ts";
import { undoPreview } from "./undo-preview.ts";

const CWD = resolve("/work/project");
const file = (name: string) => resolve(CWD, name);

// Two turns: the first wrote a.ts and b.ts and ran two commands, the second changed a.ts again.
const turns: TurnFileChanges[] = [
	{
		turnId: "u1",
		files: [
			{ path: file("a.ts"), kind: "modified", additions: 2, deletions: 1, undoable: true },
			{ path: file("b.ts"), kind: "added", additions: 3, deletions: 0, undoable: true },
		],
		undone: false,
	},
	{
		turnId: "u2",
		files: [{ path: file("a.ts"), kind: "modified", additions: 1, deletions: 1, undoable: true }],
		undone: false,
	},
];

function message(id: string, value: unknown): SessionEntry {
	return {
		type: "message",
		id,
		parentId: null,
		timestamp: "2026-11-23T10:00:00.000Z",
		message: value,
	} as SessionEntry;
}

const branch: SessionEntry[] = [
	message("u1", { role: "user", content: "build it", timestamp: 1 }),
	message(
		"a1",
		fauxAssistantMessage(
			[
				fauxToolCall("write", { path: "b.ts", content: "x" }),
				fauxToolCall("bash", { command: "npm run build\necho done" }),
				fauxToolCall("powershell", { command: "Remove-Item dist -Recurse" }),
			],
			{ stopReason: "toolUse" },
		),
	),
	message("u2", { role: "user", content: "again", timestamp: 2 }),
	message("a2", fauxAssistantMessage([fauxToolCall("bash", { command: "npm test" })], { stopReason: "toolUse" })),
];

// The branch has no designs.
const NONE = replayBranch([]);

describe("undoPreview", () => {
	it("restores a turn's files when nothing later changed them, and lists the commands it does not track", () => {
		expect(undoPreview(turns, "u2", branch, CWD, false, NONE)).toEqual({
			files: [{ path: "a.ts", kind: "modified", blocked: null }],
			designs: [],
			commands: ["npm test"],
			refusal: null,
		});
	});

	it("restores nothing when a later turn changed one of the files", () => {
		expect(undoPreview(turns, "u1", branch, CWD, false, NONE)).toEqual({
			files: [
				{ path: "a.ts", kind: "modified", blocked: "later-turn" },
				{ path: "b.ts", kind: "added", blocked: null },
			],
			designs: [],
			commands: ["npm run build", "Remove-Item dist -Recurse"],
			refusal: "blocked",
		});
	});

	it("does not count a later turn that was undone, and a file kept without a version blocks the undo", () => {
		const undoneLater = turns.map((turn) => ({ ...turn, undone: turn.turnId === "u2" }));
		expect(undoPreview(undoneLater, "u1", branch, CWD, false, NONE).refusal).toBeNull();
		const large: TurnFileChanges[] = [
			{
				turnId: "u2",
				files: [{ path: file("big.bin"), kind: "modified", additions: 0, deletions: 0, undoable: false }],
				undone: false,
			},
		];
		expect(undoPreview(large, "u2", branch, CWD, false, NONE)).toMatchObject({
			files: [{ path: "big.bin", blocked: "no-version" }],
			refusal: "blocked",
		});
	});

	it("says why nothing can be restored while a run goes on or after the undo", () => {
		expect(undoPreview(turns, "u2", branch, CWD, true, NONE).refusal).toBe("running");
		const undone = turns.map((turn) => ({ ...turn, undone: turn.turnId === "u2" }));
		expect(undoPreview(undone, "u2", branch, CWD, false, NONE).refusal).toBe("already-undone");
		expect(() => undoPreview(turns, "u9", branch, CWD, false, NONE)).toThrow(
			"The branch has no record of this turn.",
		);
	});
});
