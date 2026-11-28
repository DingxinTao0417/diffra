import { describe, expect, it } from "vitest";
import { NO_DESIGNS } from "./design.ts";
import type { ModelSummary } from "./models.ts";
import { applySessionEvent, type ImageRef, type SessionSnapshot, type TranscriptItem } from "./session.ts";

const empty: SessionSnapshot = {
	items: [],
	running: false,
	activity: { kind: "idle" },
	runActivity: { kind: "none" },
	queue: { steering: [], followUp: [] },
	model: null,
	thinking: "off",
	decisions: [],
	approval: { mode: "yolo", prePlanMode: null, trusted: true },
	movedTo: null,
	panel: { shown: false, tabs: [], active: null, unseen: [], poppedOut: false },
	statuses: [],
	widgets: [],
	commands: [],
	usage: null,
	comments: [],
	terminals: { tabs: [], active: null, unseen: [] },
	browser: { tabs: [], active: null, servers: [], launch: { kind: "missing" } },
	files: { open: [] },
	goal: { kind: "none" },
	loops: { kind: "off", reason: "extension" },
	designs: NO_DESIGNS,
	sources: [],
};

const model: ModelSummary = {
	provider: "p",
	providerName: "P",
	id: "m",
	name: "M",
	contextWindow: 200_000,
	price: null,
	thinkingLevels: ["off", "low", "high"],
	image: false,
};

describe("applySessionEvent", () => {
	it("adds items, appends text deltas and replaces changed items", () => {
		let snapshot = applySessionEvent(empty, { kind: "item_added", item: { kind: "text", id: "a1.0", text: "" } });
		snapshot = applySessionEvent(snapshot, { kind: "text_delta", id: "a1.0", delta: "Hel" });
		snapshot = applySessionEvent(snapshot, { kind: "text_delta", id: "a1.0", delta: "lo" });
		expect(snapshot.items).toEqual([{ kind: "text", id: "a1.0", text: "Hello" }]);
		const tool = {
			kind: "tool",
			id: "t1",
			step: { kind: "read", path: "a.txt", lines: null },
			status: "running",
			output: "",
			cut: null,
			images: [] as ImageRef[],
			approval: null,
			startedAt: 0,
			durationMs: null,
		} as const;
		snapshot = applySessionEvent(snapshot, { kind: "item_added", item: tool });
		snapshot = applySessionEvent(snapshot, { kind: "item_changed", item: { ...tool, status: "done", output: "x" } });
		expect(snapshot.items[1]).toEqual({ ...tool, status: "done", output: "x" });
	});

	it("never changes the snapshot it is given, and keeps unchanged items as they were", () => {
		const first: TranscriptItem = {
			kind: "user",
			id: "u1",
			text: "hi",
			images: [],
			files: [],
			skill: null,
			at: 0,
		};
		const before = applySessionEvent(empty, { kind: "item_added", item: first });
		const after = applySessionEvent(before, { kind: "item_added", item: { kind: "text", id: "a2.0", text: "" } });
		expect(before.items).toHaveLength(1);
		expect(after.items[0]).toBe(first);
		expect(applySessionEvent(after, { kind: "text_delta", id: "a2.0", delta: "x" }).items[0]).toBe(first);
	});

	it("streams deltas into thinking as into text, and sets what the session does besides runs", () => {
		let snapshot = applySessionEvent(empty, {
			kind: "item_added",
			item: { kind: "thinking", id: "a1.0", text: "", durationMs: null },
		});
		snapshot = applySessionEvent(snapshot, { kind: "text_delta", id: "a1.0", delta: "hmm" });
		expect(snapshot.items).toEqual([{ kind: "thinking", id: "a1.0", text: "hmm", durationMs: null }]);
		snapshot = applySessionEvent(snapshot, { kind: "activity", activity: { kind: "compacting" } });
		expect(snapshot.activity).toEqual({ kind: "compacting" });
	});

	it("sets the run state, the queue, the model and thinking, and replaces everything on reset", () => {
		let snapshot = applySessionEvent(empty, { kind: "run", running: true });
		snapshot = applySessionEvent(snapshot, { kind: "queue", queue: { steering: ["now"], followUp: ["later"] } });
		snapshot = applySessionEvent(snapshot, { kind: "model", model, thinking: "high" });
		expect(snapshot).toMatchObject({
			running: true,
			queue: { steering: ["now"], followUp: ["later"] },
			model,
			thinking: "high",
		});
		const fresh = { ...empty, model };
		expect(applySessionEvent(snapshot, { kind: "reset", snapshot: fresh })).toBe(fresh);
	});
});
