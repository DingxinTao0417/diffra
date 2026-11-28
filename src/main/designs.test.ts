import { fauxAssistantMessage, fauxToolCall, type JsonObject } from "@diffra-ai/ai";
import type { SessionEntry } from "@diffra-ai/cli";
import { describe, expect, it } from "vitest";
import {
	applyEdits,
	DESIGN_EDIT_TOOL_NAME,
	DESIGN_LAYOUT_ENTRY,
	DESIGN_SNAPSHOT_ENTRY,
	DESIGN_UNDO_ENTRY,
	DESIGN_WRITE_TOOL_NAME,
	DesignStore,
	replayBranch,
	slideCount,
	summarize,
	undoBlockers,
} from "./designs.ts";

let seq = 0;
const at = "2026-11-28T10:00:00.000Z";

function user(id: string): SessionEntry {
	return { type: "message", id, parentId: null, timestamp: at, message: { role: "user", content: id, timestamp: 1 } };
}

function calls(id: string, ...made: Array<[string, string, JsonObject]>): SessionEntry {
	const message = fauxAssistantMessage(
		made.map(([, name, args]) => fauxToolCall(name, args)),
		{ stopReason: "toolUse" },
	);
	// The faux model names its calls itself; the test names them so results can answer them.
	message.content = message.content.map((block, index) =>
		block.type === "toolCall" ? { ...block, id: made[index]?.[0] ?? block.id } : block,
	);
	return { type: "message", id, parentId: null, timestamp: at, message } as SessionEntry;
}

function result(callId: string, name: string, isError = false, details?: JsonObject): SessionEntry {
	seq += 1;
	return {
		type: "message",
		id: `r${seq}`,
		parentId: null,
		timestamp: at,
		message: { role: "toolResult", toolCallId: callId, toolName: name, content: [], isError, details, timestamp: 1 },
	} as SessionEntry;
}

function custom(customType: string, data: unknown): SessionEntry {
	seq += 1;
	return { type: "custom", id: `c${seq}`, parentId: null, timestamp: at, customType, data } as SessionEntry;
}

const write = (name: string, html = "<h1>Hi</h1>", extra: JsonObject = {}): JsonObject => ({
	name,
	title: name,
	kind: "prototype",
	html,
	...extra,
});

// A run of u1: it wrote home, the user sent `mid` while it ran, then it wrote about. Every result records the
// run's starting user message, as the host does.
function runSplitBy(mid: SessionEntry): SessionEntry[] {
	return [
		user("u1"),
		calls("a1", ["w1", DESIGN_WRITE_TOOL_NAME, write("home")]),
		result("w1", DESIGN_WRITE_TOOL_NAME, false, { name: "home", turnId: "u1" }),
		mid,
		calls("a2", ["w2", DESIGN_WRITE_TOOL_NAME, write("about")]),
		result("w2", DESIGN_WRITE_TOOL_NAME, false, { name: "about", turnId: "u1" }),
	];
}

function expectOneRun(branch: SessionEntry[], midId: string): void {
	const replay = replayBranch(branch);
	expect([...replay.turns].map(([turn, names]) => [turn, [...names]])).toEqual([
		["u1", ["home", "about"]],
		[midId, []],
	]);
	// The message in the middle changed nothing, so the run can go back, with both of its writes.
	expect(undoBlockers(replay, "u1")).toEqual([]);
	expect(replayBranch([...branch, custom(DESIGN_UNDO_ENTRY, { turnId: "u1" })]).designs).toEqual([]);
}

describe("replaying designs", () => {
	it("applies writes and edits that succeeded, in the turn of the user message before them", () => {
		const branch = [
			user("u1"),
			calls("a1", ["w1", DESIGN_WRITE_TOOL_NAME, write("home")]),
			result("w1", DESIGN_WRITE_TOOL_NAME),
			user("u2"),
			calls(
				"a2",
				["e1", DESIGN_EDIT_TOOL_NAME, { name: "home", edits: [{ oldText: "Hi", newText: "Hello" }] }],
				["e2", DESIGN_EDIT_TOOL_NAME, { name: "home", edits: [{ oldText: "nope", newText: "x" }] }],
				["w2", DESIGN_WRITE_TOOL_NAME, write("about")],
			),
			result("e1", DESIGN_EDIT_TOOL_NAME),
			result("e2", DESIGN_EDIT_TOOL_NAME, true),
			result("w2", DESIGN_WRITE_TOOL_NAME, true),
		];
		const replay = replayBranch(branch);
		expect(replay.designs.map((design) => [design.name, design.html, design.viewports])).toEqual([
			["home", "<h1>Hello</h1>", ["desktop", "tablet", "phone"]],
		]);
		expect([...replay.turns].map(([turn, names]) => [turn, [...names]])).toEqual([
			["u1", ["home"]],
			["u2", ["home"]],
		]);
	});

	it("skips an undone turn, and refuses an undo a later turn depends on", () => {
		const branch = [
			user("u1"),
			calls("a1", ["w1", DESIGN_WRITE_TOOL_NAME, write("home")]),
			result("w1", DESIGN_WRITE_TOOL_NAME),
			user("u2"),
			calls("a2", ["e1", DESIGN_EDIT_TOOL_NAME, { name: "home", edits: [{ oldText: "Hi", newText: "Yo" }] }]),
			result("e1", DESIGN_EDIT_TOOL_NAME),
		];
		expect(undoBlockers(replayBranch(branch), "u1")).toEqual(["home"]);
		expect(undoBlockers(replayBranch(branch), "u2")).toEqual([]);
		const undone = replayBranch([...branch, custom(DESIGN_UNDO_ENTRY, { turnId: "u2" })]);
		expect(undone.designs[0]?.html).toBe("<h1>Hi</h1>");
		expect(undoBlockers(undone, "u1")).toEqual([]);
	});

	it("keeps the user's places over the agent's, drops places Arrange cleared, and sets snapshots' designs", () => {
		const branch = [
			user("u1"),
			custom(DESIGN_SNAPSHOT_ENTRY, {
				designs: [{ name: "deck", title: "Deck", kind: "deck", html: "<section data-slide>1</section>" }],
			}),
			custom(DESIGN_LAYOUT_ENTRY, { places: { "deck/slide-1": { x: 5, y: 6, user: true } } }),
			calls("a1", [
				"w1",
				DESIGN_WRITE_TOOL_NAME,
				write("home", "<p>x</p>", {
					positions: { "home/phone": { x: 1, y: 2 }, "deck/slide-1": { x: 9, y: 9 } },
				}),
			]),
			result("w1", DESIGN_WRITE_TOOL_NAME),
		];
		const replay = replayBranch(branch);
		expect(replay.designs.map((design) => [design.name, design.viewports])).toEqual([
			["deck", []],
			["home", ["desktop", "tablet", "phone"]],
		]);
		expect(replay.places).toEqual({
			"deck/slide-1": { x: 5, y: 6, user: true },
			"home/phone": { x: 1, y: 2, user: false },
		});
		const arranged = replayBranch([...branch, custom(DESIGN_LAYOUT_ENTRY, { places: { "deck/slide-1": null } })]);
		expect(Object.keys(arranged.places)).toEqual(["home/phone"]);
	});

	it("ignores entries and calls that do not fit their schema", () => {
		const branch = [
			user("u1"),
			custom(DESIGN_SNAPSHOT_ENTRY, { designs: [{ name: "Bad Name", title: "x", kind: "prototype", html: "x" }] }),
			calls("a1", ["w1", DESIGN_WRITE_TOOL_NAME, { name: "home", html: "x" }]),
			result("w1", DESIGN_WRITE_TOOL_NAME),
		];
		expect(replayBranch(branch).designs).toEqual([]);
	});

	it("keeps a run's calls in its turn past a steer message in the run", () => {
		const steer = user("steer");
		expectOneRun(runSplitBy(steer), "steer");
	});

	it("keeps a run's calls in its turn past a follow-up message in the run", () => {
		const followUp = user("follow-up");
		expectOneRun(runSplitBy(followUp), "follow-up");
	});

	it("attributes a call to the user message before it when the result records no turn of the branch", () => {
		const branch = [
			user("u1"),
			calls("a1", ["w1", DESIGN_WRITE_TOOL_NAME, write("home")]),
			result("w1", DESIGN_WRITE_TOOL_NAME),
			user("u2"),
			calls("a2", ["w2", DESIGN_WRITE_TOOL_NAME, write("about")]),
			// An older branch records nothing; a copied session file can name a turn this branch does not have.
			result("w2", DESIGN_WRITE_TOOL_NAME, false, { name: "about", turnId: "gone" }),
		];
		const replay = replayBranch(branch);
		expect([...replay.turns].map(([turn, names]) => [turn, [...names]])).toEqual([
			["u1", ["home"]],
			["u2", ["about"]],
		]);
		const undone = replayBranch([...branch, custom(DESIGN_UNDO_ENTRY, { turnId: "u1" })]);
		expect(undone.designs.map((design) => design.name)).toEqual(["about"]);
	});
});

describe("DesignStore", () => {
	it("sees calls that succeeded before their results reach the branch, and replays only what is new", () => {
		const branch: SessionEntry[] = [user("u1")];
		const store = new DesignStore(() => branch);
		store.called("w1", DESIGN_WRITE_TOOL_NAME, write("home"));
		store.called("e1", DESIGN_EDIT_TOOL_NAME, { name: "home", edits: [{ oldText: "Hi", newText: "Yo" }] });
		expect(store.get("home")?.html).toBe("<h1>Yo</h1>");
		branch.push(
			calls(
				"a1",
				["w1", DESIGN_WRITE_TOOL_NAME, write("home")],
				["e1", DESIGN_EDIT_TOOL_NAME, { name: "home", edits: [{ oldText: "Hi", newText: "Yo" }] }],
			),
			result("w1", DESIGN_WRITE_TOOL_NAME),
		);
		expect(store.get("home")?.html).toBe("<h1>Yo</h1>");
		branch.push(result("e1", DESIGN_EDIT_TOOL_NAME));
		expect(store.get("home")?.html).toBe("<h1>Yo</h1>");
		// A fork: the branch no longer has the entry the store read last.
		branch.splice(1);
		expect(store.current().designs).toEqual([]);
	});

	it("applies pending calls once while the branch and the calls stay the same", () => {
		const branch: SessionEntry[] = [user("u1")];
		const store = new DesignStore(() => branch);
		store.called("w1", DESIGN_WRITE_TOOL_NAME, write("home"));
		const first = store.current();
		// Applying the call makes a Design (and its hash) again; a second read of the same state does not.
		expect(store.current()).toBe(first);
		expect(store.current().designs[0]).toBe(first.designs[0]);
		branch.push(calls("a1", ["w1", DESIGN_WRITE_TOOL_NAME, write("home")]), result("w1", DESIGN_WRITE_TOOL_NAME));
		// The result is on the branch now: the call is no longer pending, and the branch's replay is what it is.
		expect(store.current().designs[0]?.html).toBe("<h1>Hi</h1>");
	});
});

describe("design helpers", () => {
	it("applies edits that each match once", () => {
		expect(applyEdits("a b a", [{ oldText: "b", newText: "c" }])).toEqual({ kind: "ok", html: "a c a" });
		expect(applyEdits("a b a", [{ oldText: "a", newText: "c" }]).kind).toBe("failed");
		expect(applyEdits("a b", [{ oldText: "z", newText: "c" }]).kind).toBe("failed");
	});

	it("counts slides and summarizes a design without its HTML", () => {
		const html = '<section data-slide>1</section><section class="x" data-slide>2</section><section>3</section>';
		expect(slideCount(html)).toBe(2);
		const summary = summarize({ name: "d", title: "D", kind: "deck", html, viewports: [] });
		expect(summary).toMatchObject({ name: "d", kind: "deck", slides: 2 });
		expect(summary.hash).toMatch(/^[0-9a-f]{16}$/);
	});

	it("counts only the slides the page's script would count", () => {
		const html = [
			"<!-- <section data-slide>hidden by a comment</section> -->",
			'<script>const slide = "<section data-slide>a template</section>";</script>',
			"<section data-slide>1</section>",
			'<section class="x" data-slide="2">2</section>',
			"<section>not a slide</section>",
		].join("\n");
		expect(slideCount(html)).toBe(2);
	});
});
