import { join, resolve } from "node:path";
import { fauxAssistantMessage, fauxText, fauxThinking, fauxToolCall, type JsonObject } from "@diffra-ai/ai";
import type { AgentSession, AgentSessionEvent, SessionEntry, TurnFileChanges } from "@diffra-ai/cli";
import { describe, expect, it } from "vitest";
import { applySessionEvent, type SessionEvent, type SessionSnapshot } from "../shared/session.ts";
import { translate } from "../shared/strings.ts";
import { TranscriptMapper } from "./transcript.ts";

type AgentMessage = AgentSession["messages"][number];

const CWD = resolve("/work/project");
const empty: SessionSnapshot = {
	items: [],
	running: false,
	activity: { kind: "idle" },
	queue: { steering: [], followUp: [] },
	model: null,
	thinking: "off",
	decisions: [],
	approval: { mode: "yolo", prePlanMode: null, trusted: true },
	movedTo: null,
	panel: { shown: false, panes: [], active: null, unseen: [], poppedOut: false },
	statuses: [],
	widgets: [],
	commands: [],
	usage: null,
	comments: [],
	terminals: { tabs: [], active: null, unseen: [] },
	browser: { tabs: [], active: null, servers: [], launch: { kind: "missing" } },
	files: { file: null, pointed: null },
	goal: { kind: "none" },
	loops: { kind: "off", reason: "extension" },
};
const user = (text: string) => ({ role: "user" as const, content: text, timestamp: 0 });

function mapper(lastReply: () => { entryId: string; at: number } | undefined = () => undefined) {
	return new TranscriptMapper({ t: (key, values) => translate("en", key, values), cwd: CWD, lastReply });
}

function play(
	target: TranscriptMapper,
	events: AgentSessionEvent[],
): { emitted: SessionEvent[]; snapshot: SessionSnapshot } {
	const emitted = events.flatMap((event) => target.map(event));
	return { emitted, snapshot: emitted.reduce(applySessionEvent, empty) };
}

function streamedText(text: string): AgentSessionEvent[] {
	const partial = fauxAssistantMessage([fauxText("")]);
	const final = fauxAssistantMessage([fauxText(text)]);
	const middle = Math.floor(text.length / 2);
	return [
		{ type: "message_start", message: partial },
		{
			type: "message_update",
			message: partial,
			assistantMessageEvent: { type: "text_start", contentIndex: 0, partial },
		},
		{
			type: "message_update",
			message: partial,
			assistantMessageEvent: { type: "text_delta", contentIndex: 0, delta: text.slice(0, middle), partial },
		},
		{
			type: "message_update",
			message: partial,
			assistantMessageEvent: { type: "text_delta", contentIndex: 0, delta: text.slice(middle), partial },
		},
		{ type: "message_end", message: final },
	];
}

function toolEnd(id: string, name: string, result: unknown, isError = false): AgentSessionEvent {
	return { type: "tool_execution_end", toolCallId: id, toolName: name, result, isError };
}

function custom(customType: string, details: unknown, content = "", display = true): AgentSessionEvent {
	return { type: "message_start", message: { role: "custom", customType, content, display, details, timestamp: 0 } };
}

describe("TranscriptMapper events", () => {
	it("turns a streamed turn into a user item, a text item built from deltas, and the reply's row", () => {
		const { emitted, snapshot } = play(
			mapper(() => ({ entryId: "e2", at: 5 })),
			[
				{ type: "agent_start" },
				{ type: "message_start", message: user("hi there") },
				...streamedText("Hello world"),
				{ type: "agent_settled", aborted: false },
			],
		);
		expect(emitted.filter((event) => event.kind === "text_delta")).toHaveLength(2);
		expect(snapshot.items).toEqual([
			{ kind: "user", id: expect.any(String), text: "hi there", images: 0, files: [], skill: null },
			{ kind: "text", id: expect.any(String), text: "Hello world" },
			{ kind: "actions", id: expect.any(String), entryId: "e2", at: 5 },
		]);
		expect(snapshot.running).toBe(false);
	});

	it("adds no reply row to a run that wrote no assistant message", () => {
		const { snapshot } = play(
			mapper(() => ({ entryId: "old", at: 1 })),
			[{ type: "agent_start" }, { type: "agent_settled", aborted: false }],
		);
		expect(snapshot.items).toEqual([]);
	});

	it("follows a tool call from start to its result as a step, and skips calls nested inside a tool", () => {
		const { snapshot } = play(mapper(), [
			{ type: "tool_execution_start", toolCallId: "t1", toolName: "bash", args: { command: "npm test\n--watch" } },
			{
				type: "tool_execution_update",
				toolCallId: "t1",
				toolName: "bash",
				args: {},
				partialResult: { content: [{ type: "text", text: "running" }] },
			},
			{ type: "tool_execution_start", toolCallId: "n1", toolName: "read", args: {}, parentToolCallId: "t1" },
			toolEnd("t1", "bash", { content: [{ type: "text", text: "1 failed\n\nCommand exited with code 1" }] }, true),
		]);
		expect(snapshot.items).toEqual([
			{
				kind: "tool",
				id: "t1",
				step: { kind: "command", shell: "bash", command: "npm test\n--watch", outcome: { kind: "exit", code: 1 } },
				status: "failed",
				output: "1 failed\n\nCommand exited with code 1",
				startedAt: expect.any(Number),
				durationMs: expect.any(Number),
			},
		]);
	});

	it("streams thinking, with how long it took, and adds thinking that never streamed", () => {
		const target = mapper();
		const partial = fauxAssistantMessage([fauxThinking("")]);
		const final = fauxAssistantMessage([fauxThinking("ids start at 1"), fauxThinking("checked"), fauxText("Fixed.")]);
		const { snapshot } = play(target, [
			{ type: "message_start", message: partial },
			{
				type: "message_update",
				message: partial,
				assistantMessageEvent: { type: "thinking_start", contentIndex: 0, partial },
			},
			{
				type: "message_update",
				message: partial,
				assistantMessageEvent: { type: "thinking_delta", contentIndex: 0, delta: "ids start", partial },
			},
			{
				type: "message_update",
				message: partial,
				assistantMessageEvent: { type: "thinking_end", contentIndex: 0, content: "ids start at 1", partial },
			},
			{ type: "message_end", message: final },
		]);
		expect(snapshot.items).toEqual([
			{ kind: "thinking", id: expect.any(String), text: "ids start at 1", durationMs: expect.any(Number) },
			{ kind: "thinking", id: expect.any(String), text: "checked", durationMs: null },
			{ kind: "text", id: expect.any(String), text: "Fixed." },
		]);
	});

	it("adds text that never streamed, and ends stopped or failed runs with a notice", () => {
		const unstreamed = fauxAssistantMessage([fauxText("all at once")]);
		const stopped = fauxAssistantMessage([fauxText("")], { stopReason: "aborted" });
		const failed = fauxAssistantMessage("", { stopReason: "error", errorMessage: "rate limited" });
		const { snapshot } = play(mapper(), [
			{ type: "message_start", message: unstreamed },
			{ type: "message_end", message: unstreamed },
			{ type: "message_start", message: stopped },
			{ type: "message_end", message: stopped },
			{ type: "message_end", message: failed },
		]);
		expect(snapshot.items).toEqual([
			{ kind: "text", id: expect.any(String), text: "all at once" },
			{ kind: "notice", id: expect.any(String), level: "info", text: "Stopped" },
			{ kind: "notice", id: expect.any(String), level: "error", text: "rate limited" },
		]);
	});

	it("turns a failed request into the retry line while the SDK retries, and says when retrying gave up", () => {
		const failed = fauxAssistantMessage("", { stopReason: "error", errorMessage: "529 overloaded" });
		const retry = { attempt: 1, maxAttempts: 3, delayMs: 2000, errorMessage: "529 overloaded" };
		const target = mapper();
		const retried = play(target, [
			{ type: "message_end", message: failed },
			{ type: "auto_retry_start", ...retry },
		]);
		expect(retried.snapshot.items).toEqual([
			{
				kind: "notice",
				id: expect.any(String),
				level: "warning",
				text: "Retrying (1/3) in 2s · 529 overloaded",
			},
		]);
		expect(retried.snapshot.activity).toMatchObject({ kind: "retrying", attempt: 1, maxAttempts: 3 });
		const gaveUp = play(target, [
			{ type: "message_end", message: failed },
			{ type: "auto_retry_end", success: false, attempt: 3, finalError: "529 overloaded" },
		]);
		expect(gaveUp.snapshot.items).toEqual([
			{
				kind: "notice",
				id: expect.any(String),
				level: "error",
				text: "Retry failed after 3 attempts: 529 overloaded",
			},
		]);
		expect(gaveUp.snapshot.activity).toEqual({ kind: "idle" });
	});

	it("shows a compaction as it runs and its summary when it ends; a cancelled or failed one as a notice", () => {
		const target = mapper();
		const running = play(target, [{ type: "compaction_start", reason: "manual" }]);
		expect(running.snapshot.activity).toEqual({ kind: "compacting" });
		const end = { type: "compaction_end", reason: "manual", willRetry: false } as const;
		const { snapshot } = play(target, [
			{ type: "compaction_start", reason: "manual" },
			{
				...end,
				aborted: false,
				result: {
					summary: `## Goal

<read-files>
src/a.ts
</read-files>

<modified-files>
${join(CWD, "src", "b.ts")}
</modified-files>`,
					firstKeptEntryId: "e1",
					tokensBefore: 182_000,
					estimatedTokensAfter: 1,
				},
			},
			{ type: "compaction_start", reason: "threshold" },
			{ ...end, aborted: true, result: undefined },
			{ ...end, aborted: false, result: undefined, errorMessage: "Compaction failed: Nothing to compact" },
		]);
		expect(snapshot.activity).toEqual({ kind: "idle" });
		expect(snapshot.items).toEqual([
			// The files the SDK lists after the summary are lists of their own, relative to the session's folder.
			{
				kind: "summary",
				id: expect.any(String),
				source: "compaction",
				text: "## Goal",
				tokensBefore: 182_000,
				read: ["src/a.ts"],
				modified: ["src/b.ts"],
			},
			{ kind: "notice", id: expect.any(String), level: "info", text: "Compaction cancelled" },
			{
				kind: "notice",
				id: expect.any(String),
				level: "error",
				text: "Compaction failed: Nothing to compact",
			},
		]);
	});

	it("adds a turn's edited files when its record is written, and changes the card when the turn is undone", () => {
		const turn: TurnFileChanges = {
			turnId: "u1",
			files: [
				{ path: join(CWD, "src", "todo.js"), kind: "modified", additions: 3, deletions: 1, undoable: true },
				{ path: resolve("/elsewhere/notes.md"), kind: "added", additions: 2, deletions: 0, undoable: true },
			],
			undone: false,
		};
		const target = mapper();
		const { emitted, snapshot } = play(target, [
			{ type: "turn_files", turn },
			{ type: "turn_files", turn: { ...turn, undone: true } },
		]);
		expect(emitted.map((event) => event.kind)).toEqual(["item_added", "item_changed"]);
		expect(snapshot.items).toEqual([
			{
				kind: "turn_files",
				id: "turn:u1",
				turnId: "u1",
				files: [
					{ path: "src/todo.js", kind: "modified", additions: 3, deletions: 1, undoable: true },
					{ path: resolve("/elsewhere/notes.md"), kind: "added", additions: 2, deletions: 0, undoable: true },
				],
				undone: true,
			},
		]);
	});

	it("shows a subagent as a row with its latest calls, and ends a background one with its notification", () => {
		const details = (status: string, extra: JsonObject = {}) => ({
			agentType: "Explore",
			description: "Review error handling",
			status,
			...extra,
		});
		const { snapshot } = play(mapper(), [
			{
				type: "tool_execution_start",
				toolCallId: "g1",
				toolName: "agent",
				args: { description: "Review error handling", subagent_type: "Explore" },
			},
			{
				type: "tool_execution_update",
				toolCallId: "g1",
				toolName: "agent",
				args: {},
				partialResult: {
					content: [],
					details: details("running", {
						progress: {
							turns: 1,
							toolUses: 1,
							tokens: 10,
							recentToolCalls: [{ name: "read", summary: "cli.js", status: "done" }],
						},
					}),
				},
			},
			toolEnd("g1", "agent", { content: [], details: details("completed", { durationMs: 132_000 }) }),
			{ type: "tool_execution_start", toolCallId: "g2", toolName: "agent", args: { description: "Coverage" } },
			toolEnd("g2", "agent", {
				content: [],
				details: { agentType: "general-purpose", description: "Coverage", status: "background", taskId: "t9" },
			}),
		]);
		expect(snapshot.items).toEqual([
			{
				kind: "agent",
				id: "g1",
				agentType: "Explore",
				description: "Review error handling",
				status: "done",
				calls: [{ name: "read", summary: "cli.js", status: "done" }],
				startedAt: expect.any(Number),
				durationMs: 132_000,
			},
			{
				kind: "agent",
				id: "g2",
				agentType: "general-purpose",
				description: "Coverage",
				status: "background",
				calls: [],
				startedAt: expect.any(Number),
				durationMs: null,
			},
		]);
	});

	it("shows notifications as system lines, other messages for the user with their type, and hides the rest", () => {
		const target = mapper();
		const { snapshot } = play(target, [
			{ type: "tool_execution_start", toolCallId: "g2", toolName: "agent", args: { description: "Coverage" } },
			toolEnd("g2", "agent", {
				content: [],
				details: { agentType: "general-purpose", description: "Coverage", status: "background", taskId: "t9" },
			}),
			custom("task-notification", { id: "t9", description: "Coverage", status: "completed" }),
			custom("background-command-notification", { command: "npm run dev\nnext", exitCode: 1, status: "exited" }),
			custom("deploy-report", undefined, "Deployed to **staging**."),
			custom("hook-context", undefined, "for the model", false),
		]);
		expect(snapshot.items).toEqual([
			expect.objectContaining({ kind: "agent", id: "g2", status: "done", durationMs: expect.any(Number) }),
			{ kind: "notice", id: expect.any(String), level: "success", text: "Subagent “Coverage” finished." },
			{
				kind: "notice",
				id: expect.any(String),
				level: "error",
				text: "Background command “npm run dev” exited with code 1.",
			},
			{ kind: "custom", id: expect.any(String), customType: "deploy-report", text: "Deployed to **staging**." },
		]);
	});

	it("names a skill a message invoked and the files attached to it, apart from its text", () => {
		const skill =
			'<skill name="review" location="/s/review/SKILL.md">\nReferences are relative to /s.\n\nBody\n</skill>\n\n--effort high';
		const attached = 'Look at this\n\n<file name="layout.tsx">\nexport {}\n</file>\n\n<file name="shot.png"></file>';
		const { snapshot } = play(mapper(), [
			{ type: "message_start", message: user(skill) },
			{
				type: "message_start",
				message: {
					role: "user",
					content: [
						{ type: "text", text: attached },
						{ type: "image", data: "AAAA", mimeType: "image/png" },
					],
					timestamp: 0,
				},
			},
		]);
		expect(snapshot.items).toEqual([
			{ kind: "user", id: expect.any(String), text: "--effort high", images: 0, files: [], skill: "review" },
			{
				kind: "user",
				id: expect.any(String),
				text: "Look at this",
				images: 1,
				files: ["layout.tsx", "shot.png"],
				skill: null,
			},
		]);
	});

	it("passes run state and the queue through", () => {
		const { snapshot } = play(mapper(), [
			{ type: "agent_start" },
			{ type: "queue_update", steering: ["now"], followUp: ["later"] },
		]);
		expect(snapshot).toMatchObject({ running: true, queue: { steering: ["now"], followUp: ["later"] } });
	});

	it("gives every item its own id", () => {
		const { snapshot } = play(mapper(), [
			{ type: "message_start", message: user("a") },
			...streamedText("one"),
			{ type: "message_start", message: user("b") },
			...streamedText("two"),
		]);
		expect(new Set(snapshot.items.map((item) => item.id)).size).toBe(4);
	});
});

let entryNumber = 0;
const at = new Date(1000).toISOString();

function message(value: AgentMessage): SessionEntry {
	entryNumber += 1;
	return { type: "message", id: `e${entryNumber}`, parentId: null, timestamp: at, message: value };
}

function toolResult(id: string, name: string, text: string, details?: JsonObject): AgentMessage {
	return {
		role: "toolResult",
		toolCallId: id,
		toolName: name,
		content: [{ type: "text", text }],
		details,
		isError: false,
		timestamp: 5000,
		durationMs: 800,
	};
}

describe("TranscriptMapper.itemsFor", () => {
	it("rebuilds a branch's items: steps from their results, summaries, notices, turn cards and reply rows", () => {
		const turn: TurnFileChanges = {
			turnId: "e1",
			files: [{ path: join(CWD, "a.txt"), kind: "modified", additions: 1, deletions: 1, undoable: true }],
			undone: true,
		};
		const branch: SessionEntry[] = [
			message(user("read two files")),
			message(
				fauxAssistantMessage(
					[
						fauxThinking("a.txt first"),
						fauxText("Reading."),
						fauxToolCall("read", { path: join(CWD, "a.txt"), offset: 1, limit: 120 }, { id: "c1" }),
						fauxToolCall("read", { path: "b.txt" }, { id: "c2" }),
					],
					{ stopReason: "toolUse" },
				),
			),
			message(toolResult("c1", "read", "A")),
			message(fauxAssistantMessage("Done.")),
			{ type: "custom", id: "x1", parentId: null, timestamp: at, customType: "diffra.turn-files", data: {} },
			{
				type: "custom_message",
				id: "x2",
				parentId: null,
				timestamp: at,
				customType: "deploy-report",
				content: "Deployed.",
				display: true,
			},
			{
				type: "compaction",
				id: "x3",
				parentId: null,
				timestamp: at,
				summary: "## Goal",
				firstKeptEntryId: "e1",
				tokensBefore: 50_000,
			},
			{ type: "branch_summary", id: "x4", parentId: null, timestamp: at, fromId: "e1", summary: "Tried tabs" },
			message(user("next")),
		];
		const replyId = branch[3]?.id;
		const items = mapper().itemsFor(branch, [turn], false);
		expect(items).toEqual([
			{ kind: "user", id: expect.any(String), text: "read two files", images: 0, files: [], skill: null },
			{ kind: "thinking", id: expect.any(String), text: "a.txt first", durationMs: null },
			{ kind: "text", id: expect.any(String), text: "Reading." },
			{
				kind: "tool",
				id: "c1",
				step: { kind: "read", path: "a.txt", lines: "1-120" },
				status: "done",
				output: "A",
				startedAt: 4200,
				durationMs: 800,
			},
			// No result: the call was cut off.
			{
				kind: "tool",
				id: "c2",
				step: { kind: "read", path: "b.txt", lines: null },
				status: "failed",
				output: "",
				startedAt: expect.any(Number),
				durationMs: null,
			},
			{ kind: "text", id: expect.any(String), text: "Done." },
			{
				kind: "turn_files",
				id: "turn:e1",
				turnId: "e1",
				files: [{ path: "a.txt", kind: "modified", additions: 1, deletions: 1, undoable: true }],
				undone: true,
			},
			{ kind: "custom", id: expect.any(String), customType: "deploy-report", text: "Deployed." },
			// The reply's row closes its run before a summary that came after it.
			{ kind: "actions", id: expect.any(String), entryId: replyId, at: expect.any(Number) },
			{
				kind: "summary",
				id: expect.any(String),
				source: "compaction",
				text: "## Goal",
				tokensBefore: 50_000,
				read: [],
				modified: [],
			},
			{
				kind: "summary",
				id: expect.any(String),
				source: "branch",
				text: "Tried tabs",
				tokensBefore: null,
				read: [],
				modified: [],
			},
			{ kind: "user", id: expect.any(String), text: "next", images: 0, files: [], skill: null },
		]);
	});

	it("rebuilds subagent rows, ending a background one at its notification, and the CLI's ! commands", () => {
		const details = { agentType: "Explore", description: "Coverage", status: "background", taskId: "t1" };
		const items = mapper().itemsFor(
			[
				message(
					fauxAssistantMessage([fauxToolCall("agent", { description: "Coverage" }, { id: "g1" })], {
						stopReason: "toolUse",
					}),
				),
				message(toolResult("g1", "agent", "Background agent launched.", details)),
				{
					type: "custom_message",
					id: "n1",
					parentId: null,
					timestamp: new Date(65_000).toISOString(),
					customType: "task-notification",
					content: "<task-notification>…</task-notification>",
					display: true,
					details: { id: "t1", description: "Coverage", status: "failed" },
				},
				message({
					role: "bashExecution",
					command: "npm test",
					output: "1 failed",
					exitCode: 1,
					cancelled: false,
					truncated: false,
					timestamp: 70_000,
				}),
			],
			[],
			false,
		);
		expect(items).toEqual([
			{
				kind: "agent",
				id: "g1",
				agentType: "Explore",
				description: "Coverage",
				status: "failed",
				calls: [],
				startedAt: 4200,
				durationMs: 60_800,
			},
			{ kind: "notice", id: expect.any(String), level: "error", text: "Subagent “Coverage” failed." },
			{
				kind: "tool",
				id: expect.any(String),
				step: { kind: "command", shell: "bash", command: "npm test", outcome: null },
				status: "failed",
				output: "1 failed",
				startedAt: 70_000,
				durationMs: null,
			},
			{ kind: "actions", id: expect.any(String), entryId: expect.any(String), at: expect.any(Number) },
		]);
	});

	it("shows a failed request that a later answer in the same run followed as retried", () => {
		const branch = [
			message(user("hi")),
			message(fauxAssistantMessage("", { stopReason: "error", errorMessage: "529 overloaded" })),
			message(fauxAssistantMessage("Recovered.")),
			message(user("again")),
			message(fauxAssistantMessage("", { stopReason: "error", errorMessage: "401 invalid key" })),
		];
		const items = mapper().itemsFor(branch, [], false);
		expect(items.filter((item) => item.kind === "notice")).toEqual([
			{ kind: "notice", id: expect.any(String), level: "warning", text: "529 overloaded · retried" },
			{ kind: "notice", id: expect.any(String), level: "error", text: "401 invalid key" },
		]);
	});

	it("leaves the reply row of a run that goes on for the run's end", () => {
		const branch = [message(user("hi")), message(fauxAssistantMessage("Hello."))];
		const replyId = branch[1]?.id ?? "";
		const target = mapper(() => ({ entryId: replyId, at: 9 }));
		const items = target.itemsFor(branch, [], true);
		expect(items.map((item) => item.kind)).toEqual(["user", "text"]);
		expect(target.map({ type: "agent_settled", aborted: false })).toEqual([
			{ kind: "item_added", item: { kind: "actions", id: expect.any(String), entryId: replyId, at: 9 } },
			{ kind: "run", running: false },
		]);
	});
});

describe("TranscriptMapper cards", () => {
	const questionArgs: JsonObject = {
		questions: [
			{
				question: "Which flag?",
				header: "Flag",
				options: [{ label: "A", description: "first" }, { label: "B" }],
				recommended: 5,
			},
		],
	};
	const question = {
		question: "Which flag?",
		header: "Flag",
		options: [
			{ label: "A", description: "first" },
			{ label: "B", description: null },
		],
		multiSelect: false,
		recommended: null,
	};

	it("turns the agent's questions into a card that records the answers", () => {
		const { snapshot } = play(mapper(), [
			{ type: "tool_execution_start", toolCallId: "q1", toolName: "ask_user_question", args: questionArgs },
		]);
		expect(snapshot.items).toEqual([
			{ kind: "questions", id: "q1", questions: [question], status: { kind: "waiting" } },
		]);
		const answered = play(mapper(), [
			{ type: "tool_execution_start", toolCallId: "q1", toolName: "ask_user_question", args: questionArgs },
			toolEnd("q1", "ask_user_question", {
				content: [{ type: "text", text: "The user answered" }],
				details: { answered: true, questions: [], answers: [{ kind: "options", labels: ["B"] }] },
			}),
		]);
		expect(answered.snapshot.items).toEqual([
			{
				kind: "questions",
				id: "q1",
				questions: [question],
				status: { kind: "answered", answers: [{ kind: "options", labels: ["B"] }] },
			},
		]);
	});

	it("turns a plan into a card that follows its approval, and a failed call into a tool row", () => {
		const start = {
			type: "tool_execution_start",
			toolCallId: "p1",
			toolName: "exit_plan_mode",
			args: { plan: "# IPC" },
		} as const;
		const end = (details: unknown, isError = false) =>
			toolEnd("p1", "exit_plan_mode", { content: [{ type: "text", text: "Not in plan mode." }], details }, isError);
		const approved = play(mapper(), [start, end({ approved: true, mode: "auto", goal: true })]);
		expect(approved.snapshot.items).toEqual([
			{ kind: "plan", id: "p1", plan: "# IPC", status: { kind: "approved", mode: "auto", goal: true }, file: null },
		]);
		const kept = play(mapper(), [start, end({ approved: false })]);
		expect(kept.snapshot.items).toMatchObject([{ kind: "plan", status: { kind: "kept" } }]);
		const failed = play(mapper(), [start, end(undefined, true)]);
		expect(failed.snapshot.items).toEqual([
			{
				kind: "tool",
				id: "p1",
				step: { kind: "other", name: "exit_plan_mode", summary: "" },
				status: "failed",
				output: "Not in plan mode.",
				startedAt: expect.any(Number),
				durationMs: null,
			},
		]);
	});

	it("rebuilds cards from a session's branch", () => {
		const items = mapper().itemsFor(
			[
				message(
					fauxAssistantMessage(
						[
							fauxToolCall("ask_user_question", questionArgs, { id: "q1" }),
							fauxToolCall("exit_plan_mode", { plan: "1. One" }, { id: "p1" }),
							fauxToolCall("exit_plan_mode", { plan: "cut off" }, { id: "p2" }),
						],
						{ stopReason: "toolUse" },
					),
				),
				message(toolResult("q1", "ask_user_question", "dismissed", { answered: false, questions: [] })),
				message(
					toolResult("p1", "exit_plan_mode", "User approved.", { approved: true, mode: "default", goal: false }),
				),
			],
			[],
			true,
		);
		expect(items).toEqual([
			{ kind: "questions", id: "q1", questions: [question], status: { kind: "dismissed" } },
			{
				kind: "plan",
				id: "p1",
				plan: "1. One",
				status: { kind: "approved", mode: "default", goal: false },
				file: null,
			},
			// No result: the call was cut off.
			{
				kind: "tool",
				id: "p2",
				step: { kind: "other", name: "exit_plan_mode", summary: "" },
				status: "failed",
				output: "",
				startedAt: expect.any(Number),
				durationMs: null,
			},
		]);
	});
});
