import { join, resolve } from "node:path";
import { fauxAssistantMessage, fauxText, fauxThinking, fauxToolCall, type JsonObject } from "@diffra-ai/ai";
import type { AgentSession, AgentSessionEvent, SessionEntry, TurnFileChanges } from "@diffra-ai/cli";
import { afterEach, describe, expect, it, vi } from "vitest";
import { NO_DESIGNS } from "../shared/design.ts";
import {
	applySessionEvent,
	type RunActivity,
	type RunUsage,
	type SessionEvent,
	type SessionSnapshot,
} from "../shared/session.ts";
import { translate } from "../shared/strings.ts";
import { ImageStore } from "./image-store.ts";
import { TranscriptMapper } from "./transcript.ts";
import { AGENT_ENDED_ENTRY } from "./transcript-agents.ts";

type AgentMessage = AgentSession["messages"][number];
type AssistantMessage = Extract<AgentMessage, { role: "assistant" }>;

const CWD = resolve("/work/project");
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
const user = (text: string) => ({ role: "user" as const, content: text, timestamp: 0 });

function mapper(lastReply: () => { entryId: string; at: number } | undefined = () => undefined) {
	return new TranscriptMapper({
		t: (key, values) => translate("en", key, values),
		cwd: CWD,
		lastReply,
		images: new ImageStore(1024, () => []),
	});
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

const agentEnd: Extract<SessionEntry, { type: "custom" }> = {
	type: "custom",
	id: "end",
	parentId: null,
	timestamp: new Date(5_000).toISOString(),
	customType: AGENT_ENDED_ENTRY,
	data: { id: "t1", description: "Coverage", status: "completed" },
};

describe("TranscriptMapper events", () => {
	it("does not leave a fast subagent running when it finishes before its launch returns", () => {
		const { snapshot } = play(mapper(), [
			{ type: "agent_start" },
			{ type: "tool_execution_start", toolCallId: "g1", toolName: "agent", args: { description: "Coverage" } },
			{ type: "entry_appended", entry: agentEnd },
			toolEnd("g1", "agent", {
				content: [],
				details: { agentType: "Explore", description: "Coverage", status: "background", taskId: "t1" },
			}),
		]);
		expect(snapshot.running).toBe(true);
		expect(snapshot.items).toMatchObject([{ kind: "agent", id: "g1", status: "done" }]);
	});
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
			{ kind: "user", id: expect.any(String), text: "hi there", images: [], files: [], skill: null, at: 0 },
			{ kind: "text", id: expect.any(String), text: "Hello world" },
			{ kind: "actions", id: expect.any(String), entryId: "e2", at: 5, usage: expect.any(Object) },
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
				cut: null,
				images: [],
				approval: null,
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
			{ kind: "user", id: expect.any(String), text: "--effort high", images: [], files: [], skill: "review", at: 0 },
			{
				kind: "user",
				id: expect.any(String),
				text: "Look at this",
				images: [{ id: "u:0:0", mimeType: "image/png", bytes: 3 }],
				files: ["layout.tsx", "shot.png"],
				skill: null,
				at: 0,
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
			{ kind: "user", id: expect.any(String), text: "read two files", images: [], files: [], skill: null, at: 0 },
			{ kind: "thinking", id: expect.any(String), text: "a.txt first", durationMs: null },
			{ kind: "text", id: expect.any(String), text: "Reading." },
			{
				kind: "tool",
				id: "c1",
				step: { kind: "read", path: "a.txt", lines: "1-120" },
				status: "done",
				output: "A",
				cut: null,
				images: [],
				approval: null,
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
				cut: null,
				images: [],
				approval: null,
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
			{
				kind: "actions",
				id: expect.any(String),
				entryId: replyId,
				at: expect.any(Number),
				usage: expect.any(Object),
			},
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
			{ kind: "user", id: expect.any(String), text: "next", images: [], files: [], skill: null, at: 0 },
		]);
	});

	it("rebuilds a background subagent's final status even if its queued notification was never delivered", () => {
		const items = mapper().itemsFor(
			[
				message(fauxAssistantMessage([fauxToolCall("agent", { description: "Coverage" }, { id: "g1" })])),
				agentEnd,
				message(
					toolResult("g1", "agent", "Background agent launched.", {
						agentType: "Explore",
						description: "Coverage",
						status: "background",
						taskId: "t1",
					}),
				),
			],
			[],
			false,
		);
		expect(items.filter((item) => item.kind === "agent" || item.kind === "notice")).toMatchObject([
			{ kind: "agent", id: "g1", status: "done", durationMs: 800 },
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
				cut: null,
				images: [],
				approval: null,
				startedAt: 70_000,
				durationMs: null,
			},
			{
				kind: "actions",
				id: expect.any(String),
				entryId: expect.any(String),
				at: expect.any(Number),
				usage: expect.any(Object),
			},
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
			{
				kind: "item_added",
				item: { kind: "actions", id: expect.any(String), entryId: replyId, at: 9, usage: expect.any(Object) },
			},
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
				status: { kind: "answered", answers: [{ kind: "options", labels: ["B"] }], timedOut: null },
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
				cut: null,
				images: [],
				approval: null,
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
				cut: null,
				images: [],
				approval: null,
				startedAt: expect.any(Number),
				durationMs: null,
			},
		]);
	});

	it("turns a visual into a card whose page main serves, and drops the page of a failed call", () => {
		const args = { title: "Quicksort", html: "<svg></svg>" };
		const target = mapper();
		const started = play(target, [{ type: "tool_execution_start", toolCallId: "v1", toolName: "show_visual", args }]);
		expect(started.snapshot.items).toEqual([{ kind: "visual", id: "v1", title: "Quicksort" }]);
		expect(target.visualHtml("v1")).toBe("<svg></svg>");
		const shown = play(target, [
			toolEnd("v1", "show_visual", { content: [{ type: "text", text: "Shown" }], details: { shown: true } }),
		]);
		expect(shown.emitted).toEqual([{ kind: "item_changed", item: { kind: "visual", id: "v1", title: "Quicksort" } }]);

		const failing = mapper();
		play(failing, [
			{ type: "tool_execution_start", toolCallId: "v2", toolName: "show_visual", args },
			toolEnd("v2", "show_visual", { content: [{ type: "text", text: "Tool not found" }] }, true),
		]);
		expect(failing.visualHtml("v2")).toBeUndefined();

		// Arguments that do not fit are a tool row.
		const odd = play(mapper(), [
			{ type: "tool_execution_start", toolCallId: "v3", toolName: "show_visual", args: { title: "x" } },
		]);
		expect(odd.snapshot.items).toMatchObject([{ kind: "tool", step: { kind: "other", name: "show_visual" } }]);
	});

	it("rebuilds visual cards from a session's branch with their pages", () => {
		const target = mapper();
		const items = target.itemsFor(
			[
				message(
					fauxAssistantMessage([fauxToolCall("show_visual", { title: "Flow", html: "<p>a</p>" }, { id: "v1" })], {
						stopReason: "toolUse",
					}),
				),
				message(toolResult("v1", "show_visual", "Shown", { shown: true })),
			],
			[],
			false,
		);
		expect(items[0]).toEqual({ kind: "visual", id: "v1", title: "Flow" });
		expect(target.visualHtml("v1")).toBe("<p>a</p>");
	});

	it("turns the user's todo tools into todo cards, and a failed call into a tool row", () => {
		const target = mapper();
		const added = play(target, [
			{ type: "tool_execution_start", toolCallId: "t1", toolName: "user_todo_add", args: { title: "Ship it" } },
		]);
		expect(added.snapshot.items).toEqual([
			{ kind: "todo", id: "t1", action: "add", todoId: null, title: "Ship it", status: "running" },
		]);
		const done = play(target, [
			toolEnd("t1", "user_todo_add", {
				content: [{ type: "text", text: "Added" }],
				details: { todoId: "abc123", title: "Ship it" },
			}),
		]);
		expect(done.emitted).toEqual([
			{
				kind: "item_changed",
				item: { kind: "todo", id: "t1", action: "add", todoId: "abc123", title: "Ship it", status: "done" },
			},
		]);

		const declined = mapper();
		const started = play(declined, [
			{ type: "tool_execution_start", toolCallId: "t2", toolName: "user_todo_delete", args: { todo_id: "abc123" } },
		]);
		expect(started.snapshot.items).toMatchObject([{ kind: "todo", action: "delete", todoId: "abc123" }]);
		const kept = play(declined, [
			toolEnd("t2", "user_todo_delete", { content: [{ type: "text", text: "The user kept the todo" }] }, true),
		]);
		expect(kept.emitted).toMatchObject([
			{
				kind: "item_changed",
				item: { kind: "tool", step: { kind: "other", name: "user_todo_delete" }, status: "failed" },
			},
		]);
	});
});

// An assistant message as a provider ends it: with what it used, when its request started and how long it took.
function answered(
	content: AssistantMessage["content"],
	usage: Partial<AssistantMessage["usage"]>,
	fields: Partial<AssistantMessage> = {},
): AssistantMessage {
	const tokens = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, ...usage };
	return {
		...fauxAssistantMessage(content),
		durationMs: 400,
		...fields,
		usage: {
			...tokens,
			totalTokens: tokens.input + tokens.output + tokens.cacheRead + tokens.cacheWrite,
			cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0, ...usage.cost },
		},
	};
}

// The usage on the row under a run's reply.
function usageOf(snapshot: SessionSnapshot): RunUsage | undefined {
	const row = snapshot.items.findLast((item) => item.kind === "actions");
	return row?.kind === "actions" ? row.usage : undefined;
}

describe("TranscriptMapper run usage", () => {
	afterEach(() => vi.useRealTimers());

	it("adds up a run as its messages end: the wall time, tokens, cost, model and tool time, and the first token's wait", () => {
		vi.useFakeTimers({ now: 10_000 });
		const target = mapper(() => ({ entryId: "e9", at: 5 }));
		const emitted: SessionEvent[] = [];
		const feed = (event: AgentSessionEvent, wait = 0) => {
			vi.advanceTimersByTime(wait);
			emitted.push(...target.map(event));
		};
		const call = fauxToolCall("bash", { command: "npm test" }, { id: "t1" });
		const first = answered(
			[call],
			{
				input: 100,
				cacheWrite: 900,
				output: 30,
				cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0.004 },
			},
			{ stopReason: "toolUse", thinkingLevel: "high", timestamp: 10_000, durationMs: 1500 },
		);
		const second = answered(
			[fauxText("Tests pass.")],
			{
				input: 40,
				cacheRead: 1000,
				output: 70,
				reasoning: 20,
				cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0.006 },
			},
			{ thinkingLevel: "high", timestamp: 13_500, durationMs: 2500 },
		);
		const partial = fauxAssistantMessage([]);
		feed({ type: "agent_start" });
		feed({ type: "turn_start" });
		feed({ type: "message_start", message: user("run the tests") });
		feed({ type: "message_start", message: partial }, 700);
		feed(
			{
				type: "message_update",
				message: partial,
				assistantMessageEvent: {
					type: "toolcall_start",
					contentIndex: 0,
					partial: { ...partial, content: [call] },
				},
			},
			100,
		);
		feed({ type: "message_end", message: first }, 700);
		feed({ type: "tool_execution_start", toolCallId: "t1", toolName: "bash", args: { command: "npm test" } });
		// A call nested in another tool's run is part of that tool's time.
		feed({
			type: "tool_execution_end",
			toolCallId: "n1",
			toolName: "read",
			result: {},
			isError: false,
			durationMs: 50,
			parentToolCallId: "t1",
		});
		feed(
			{
				type: "tool_execution_end",
				toolCallId: "t1",
				toolName: "bash",
				result: {},
				isError: false,
				durationMs: 2000,
			},
			2000,
		);
		feed({ type: "turn_start" });
		feed({ type: "message_start", message: partial }, 300);
		feed(
			{
				type: "message_update",
				message: partial,
				assistantMessageEvent: { type: "text_start", contentIndex: 0, partial },
			},
			200,
		);
		feed({ type: "message_end", message: second }, 2000);
		feed({ type: "agent_settled", aborted: false }, 500);
		expect(usageOf(emitted.reduce(applySessionEvent, empty))).toEqual({
			wallMs: 6500,
			models: [{ provider: "faux", id: "faux-1", thinking: "high", requests: 2 }],
			tokens: {
				input: 140,
				cacheRead: 1000,
				cacheWrite: 900,
				output: 100,
				reasoning: 20,
				total: 2140,
				cost: expect.closeTo(0.01),
				costReported: false,
			},
			modelMs: 4000,
			toolMs: 2000,
			// From the first request to the first piece of its answer.
			firstTokenMs: 800,
		});
		// The next run starts from nothing.
		feed({ type: "agent_start" }, 1000);
		feed({ type: "turn_start" });
		feed({ type: "message_end", message: answered([fauxText("Hi.")], { input: 5, output: 2 }) }, 100);
		feed({ type: "agent_settled", aborted: false });
		expect(usageOf(emitted.reduce(applySessionEvent, empty))).toMatchObject({
			wallMs: 100,
			tokens: { input: 5, output: 2, total: 7 },
			toolMs: 0,
			firstTokenMs: null,
		});
	});

	it("names every model of a run with the last one last, and gives no sums when a request reported no usage", () => {
		const { snapshot } = play(
			mapper(() => ({ entryId: "e9", at: 5 })),
			[
				{ type: "agent_start" },
				{ type: "message_end", message: answered([fauxText("a")], { input: 9, output: 1 }, { model: "big" }) },
				{ type: "message_end", message: answered([fauxText("b")], { input: 9, output: 1 }, { model: "small" }) },
				{ type: "agent_settled", aborted: false },
				{ type: "agent_start" },
				{ type: "message_end", message: answered([fauxText("c")], { input: 9, output: 1 }) },
				// A provider that sends no usage leaves it at zero.
				{ type: "message_end", message: answered([fauxText("d")], {}) },
				{ type: "agent_settled", aborted: false },
			],
		);
		const [mixed, partial] = snapshot.items.flatMap((item) => (item.kind === "actions" ? [item.usage] : []));
		expect(mixed).toMatchObject({
			models: [
				{ provider: "faux", id: "big", requests: 1 },
				{ provider: "faux", id: "small", requests: 1 },
			],
			tokens: { total: 20 },
		});
		expect(partial).toMatchObject({ models: [{ id: "faux-1", requests: 2 }], tokens: null, modelMs: 800 });
	});

	it("adds up a session file's runs from its entries: each ends at the next user message", () => {
		const branch = [
			message({ role: "user", content: "read it", timestamp: 1000 }),
			message(
				answered(
					[fauxToolCall("read", { path: "a.txt" }, { id: "c1" })],
					{ input: 10, cacheWrite: 90, output: 5 },
					{ stopReason: "toolUse", timestamp: 1100, durationMs: 900 },
				),
			),
			message(toolResult("c1", "read", "A")),
			message(
				answered(
					[fauxText("It says A.")],
					{ input: 5, cacheRead: 100, output: 15 },
					{ timestamp: 5100, durationMs: 400 },
				),
			),
			message({ role: "user", content: "thanks", timestamp: 9000 }),
			// Written before the SDK timed its responses and tool calls.
			message(answered([fauxText("Welcome.")], { input: 1, output: 1 }, { timestamp: 9100, durationMs: undefined })),
		];
		const usages = mapper()
			.itemsFor(branch, [], false)
			.flatMap((item) => (item.kind === "actions" ? [item.usage] : []));
		expect(usages).toEqual([
			{
				// From the user's message to the end of the last answer.
				wallMs: 4500,
				models: [{ provider: "faux", id: "faux-1", thinking: null, requests: 2 }],
				tokens: {
					input: 15,
					cacheRead: 100,
					cacheWrite: 90,
					output: 20,
					reasoning: null,
					total: 225,
					cost: 0,
					costReported: false,
				},
				modelMs: 1300,
				toolMs: 800,
				firstTokenMs: null,
			},
			{
				wallMs: null,
				models: [{ provider: "faux", id: "faux-1", thinking: null, requests: 1 }],
				tokens: expect.objectContaining({ total: 2 }),
				modelMs: null,
				toolMs: 0,
				firstTokenMs: null,
			},
		]);
	});

	it("goes on adding to a run that was under way when its session was read", () => {
		const branch = [
			message({ role: "user", content: "go", timestamp: 1000 }),
			message(answered([fauxText("Working.")], { input: 10, output: 5 }, { timestamp: 1100, durationMs: 400 })),
		];
		const replyId = branch[1]?.id ?? "";
		const target = mapper(() => ({ entryId: replyId, at: 9 }));
		target.itemsFor(branch, [], true);
		target.map({ type: "message_end", message: answered([fauxText("Done.")], { input: 20, output: 5 }) });
		const [row] = target.map({ type: "agent_settled", aborted: false });
		expect(row).toMatchObject({
			kind: "item_added",
			item: { kind: "actions", usage: { models: [{ requests: 2 }], tokens: { total: 40 }, modelMs: 800 } },
		});
	});
});

describe("TranscriptMapper run activity", () => {
	afterEach(() => vi.useRealTimers());

	// What the events say the run does, one entry per change.
	function activities(events: SessionEvent[]): RunActivity[] {
		return events.flatMap((event) => (event.kind === "run_activity" ? [event.activity] : []));
	}

	it("says what a run does while it writes nothing: waiting, thinking, writing a call, and nothing while text streams", () => {
		vi.useFakeTimers({ now: 50_000 });
		const target = mapper();
		const partial = fauxAssistantMessage([]);
		const update = (
			assistantMessageEvent: Extract<AgentSessionEvent, { type: "message_update" }>["assistantMessageEvent"],
		) => target.map({ type: "message_update", message: partial, assistantMessageEvent });
		const writing = (args: JsonObject) => ({
			...partial,
			content: [fauxThinking("hm"), fauxToolCall("edit", args, { id: "t1" })],
		});
		const seen: SessionEvent[] = [];
		seen.push(...target.map({ type: "agent_start" }), ...target.map({ type: "turn_start" }));
		vi.advanceTimersByTime(1000);
		seen.push(...target.map({ type: "message_start", message: partial }));
		seen.push(...update({ type: "thinking_start", contentIndex: 0, partial }));
		seen.push(...update({ type: "thinking_delta", contentIndex: 0, delta: "hm", partial }));
		seen.push(...update({ type: "thinking_end", contentIndex: 0, content: "hm", partial }));
		vi.advanceTimersByTime(1000);
		seen.push(...update({ type: "toolcall_start", contentIndex: 1, partial: writing({}) }));
		// The path grows as its characters arrive; the same arguments again say nothing new.
		seen.push(
			...update({
				type: "toolcall_delta",
				contentIndex: 1,
				delta: "x",
				partial: writing({ path: join(CWD, "src", "a") }),
			}),
		);
		seen.push(
			...update({
				type: "toolcall_delta",
				contentIndex: 1,
				delta: "x",
				partial: writing({ path: join(CWD, "src", "a.ts") }),
			}),
		);
		seen.push(
			...update({
				type: "toolcall_delta",
				contentIndex: 1,
				delta: "x",
				partial: writing({ path: join(CWD, "src", "a.ts"), edits: [] }),
			}),
		);
		const call = fauxToolCall("edit", { path: join(CWD, "src", "a.ts"), edits: [] }, { id: "t1" });
		seen.push(...update({ type: "toolcall_end", contentIndex: 1, toolCall: call, partial: writing(call.arguments) }));
		seen.push(
			...target.map({ type: "message_end", message: fauxAssistantMessage([call], { stopReason: "toolUse" }) }),
		);
		expect(activities(seen)).toEqual([
			{ kind: "waiting", since: 50_000 },
			// One quiet stretch: its timer goes on while what the model does changes.
			{ kind: "thinking", since: 50_000 },
			{ kind: "waiting", since: 50_000 },
			{ kind: "writing", since: 50_000, tool: "edit", target: "" },
			{ kind: "writing", since: 50_000, tool: "edit", target: "src/a" },
			{ kind: "writing", since: 50_000, tool: "edit", target: "src/a.ts" },
			// The step's row says the rest.
			{ kind: "none" },
		]);

		vi.advanceTimersByTime(3000);
		const next: SessionEvent[] = [];
		next.push(
			...target.map({ type: "tool_execution_start", toolCallId: "t1", toolName: "edit", args: call.arguments }),
		);
		next.push(...target.map(toolEnd("t1", "edit", { content: [] })));
		next.push(...target.map({ type: "turn_start" }));
		next.push(...update({ type: "text_start", contentIndex: 0, partial }));
		next.push(...update({ type: "text_delta", contentIndex: 0, delta: "Done", partial }));
		next.push(...update({ type: "text_delta", contentIndex: 0, delta: ".", partial }));
		next.push(...target.map({ type: "message_end", message: fauxAssistantMessage("Done.") }));
		next.push(...target.map({ type: "agent_settled", aborted: false }));
		expect(activities(next)).toEqual([{ kind: "waiting", since: 55_000 }, { kind: "none" }]);
	});

	it("says a compaction is under way with a time of its own, and nothing once it ended or the run settled", () => {
		vi.useFakeTimers({ now: 1000 });
		const target = mapper();
		const seen: SessionEvent[] = [];
		seen.push(...target.map({ type: "turn_start" }));
		vi.advanceTimersByTime(500);
		seen.push(...target.map({ type: "compaction_start", reason: "threshold" }));
		seen.push(
			...target.map({
				type: "compaction_end",
				reason: "threshold",
				result: undefined,
				aborted: true,
				willRetry: false,
			}),
		);
		seen.push(...target.map({ type: "turn_start" }));
		seen.push(...target.map({ type: "agent_settled", aborted: true }));
		expect(activities(seen)).toEqual([
			{ kind: "waiting", since: 1000 },
			{ kind: "compacting", since: 1500 },
			{ kind: "none" },
			{ kind: "waiting", since: 1500 },
			{ kind: "none" },
		]);
		// One small field, replaced: the snapshot holds the latest only.
		expect(seen.reduce(applySessionEvent, empty).runActivity).toEqual({ kind: "none" });
	});
});

describe("TranscriptMapper cut output and the output limit", () => {
	const truncated = {
		content: [
			{ type: "text", text: `${"x".repeat(9000)}\n\n[Showing lines 1001-3000 of 3000. Full output: /tmp/full.log]` },
		],
		details: {
			truncation: {
				truncated: true,
				truncatedBy: "lines",
				totalLines: 3000,
				outputLines: 2000,
				totalBytes: 14_000,
				outputBytes: 9000,
			},
			fullOutputPath: "/tmp/full.log",
		},
	};

	it("says what a step's row leaves out and keeps the file the SDK named for the step, live and from the file", () => {
		const target = mapper();
		const { snapshot } = play(target, [
			{ type: "tool_execution_start", toolCallId: "t1", toolName: "bash", args: { command: "seq 3000" } },
			{
				type: "tool_execution_update",
				toolCallId: "t1",
				toolName: "bash",
				args: {},
				partialResult: { content: [{ type: "text", text: "y".repeat(8100) }] },
			},
			toolEnd("t1", "bash", truncated),
			{ type: "tool_execution_start", toolCallId: "t2", toolName: "bash", args: { command: "echo ok" } },
			toolEnd("t2", "bash", { content: [{ type: "text", text: "ok" }] }),
		]);
		expect(snapshot.items).toMatchObject([
			{ id: "t1", cut: { tool: { unit: "lines", hidden: 1000, total: 3000 }, characters: 1063, full: true } },
			{ id: "t2", cut: null },
		]);
		expect(snapshot.items[0]).toMatchObject({ output: expect.stringMatching(/^x{7937}\n\n\[Showing lines/) });
		expect(target.fullOutput("t1")).toBe("/tmp/full.log");
		expect(target.fullOutput("t2")).toBeUndefined();

		const read = mapper();
		const items = read.itemsFor(
			[
				message(
					fauxAssistantMessage([fauxToolCall("bash", { command: "seq 3000" }, { id: "c1" })], {
						stopReason: "toolUse",
					}),
				),
				message(toolResult("c1", "bash", truncated.content[0]?.text ?? "", truncated.details)),
				message({
					role: "bashExecution",
					command: "seq 9000",
					output: "z".repeat(8500),
					exitCode: 0,
					cancelled: false,
					truncated: true,
					fullOutputPath: "/tmp/bang.log",
					timestamp: 70_000,
				}),
			],
			[],
			false,
		);
		expect(items).toMatchObject([
			{ id: "c1", cut: { tool: { unit: "lines", hidden: 1000, total: 3000 }, characters: 1063, full: true } },
			{ kind: "tool", cut: { tool: null, characters: 500, full: true } },
			{ kind: "actions" },
		]);
		expect(read.fullOutput("c1")).toBe("/tmp/full.log");
		expect(read.fullOutput(items[1]?.id ?? "")).toBe("/tmp/bang.log");
		// A step of another transcript is not this one's.
		expect(read.fullOutput("t1")).toBeUndefined();
	});

	it("shows the cut of an output while its call still runs", () => {
		const { snapshot } = play(mapper(), [
			{ type: "tool_execution_start", toolCallId: "t1", toolName: "bash", args: { command: "seq 9000" } },
			{
				type: "tool_execution_update",
				toolCallId: "t1",
				toolName: "bash",
				args: {},
				partialResult: { content: [{ type: "text", text: "y".repeat(8100) }] },
			},
		]);
		expect(snapshot.items).toMatchObject([{ status: "running", cut: { tool: null, characters: 100, full: false } }]);
	});

	it("warns under a reply the output limit cut off, live and from the file, but not inside tool calls", () => {
		const cut = fauxAssistantMessage("The first half of the answer", { stopReason: "length" });
		const warning = {
			kind: "notice",
			id: expect.any(String),
			level: "warning",
			text: "The reply stopped at the model's output limit. Send “continue” to let it go on.",
		};
		const { snapshot } = play(mapper(), [{ type: "message_end", message: cut }]);
		expect(snapshot.items).toEqual([
			{ kind: "text", id: expect.any(String), text: "The first half of the answer" },
			warning,
		]);
		expect(mapper().itemsFor([message(cut)], [], true)).toEqual([
			{ kind: "text", id: expect.any(String), text: "The first half of the answer" },
			warning,
		]);
		// The SDK fails the calls of a message cut off inside them and asks the model again: the run goes on.
		const calls = fauxAssistantMessage([fauxToolCall("write", { path: "a.txt" }, { id: "w1" })], {
			stopReason: "length",
		});
		expect(play(mapper(), [{ type: "message_end", message: calls }]).snapshot.items).toEqual([]);
	});
});

describe("TranscriptMapper model and thinking changes", () => {
	const entry = (id: string) => ({ id, parentId: null, timestamp: at });
	const model = (id: string, modelId: string, provider = "faux"): SessionEntry => ({
		type: "model_change",
		...entry(id),
		provider,
		modelId,
	});
	const thinking = (id: string, thinkingLevel: string): SessionEntry => ({
		type: "thinking_level_change",
		...entry(id),
		thinkingLevel,
	});

	it("marks where a session file's entries changed the model or the thinking level, once the conversation began", () => {
		const branch: SessionEntry[] = [
			// What a new session records about itself, and the model picked on the new-session page.
			model("m1", "faux-1"),
			thinking("t1", "off"),
			model("m2", "faux-think"),
			thinking("t2", "medium"),
			message(user("first")),
			message(fauxAssistantMessage("One.")),
			model("m3", "faux-1"),
			thinking("t3", "off"),
			message(user("second")),
			message(fauxAssistantMessage("Two.")),
			// The same again is no change.
			model("m4", "faux-1"),
			thinking("t4", "off"),
			thinking("t5", "experimental"),
		];
		const items = mapper().itemsFor(branch, [], false);
		expect(items.map((item) => (item.kind === "notice" ? item.text : item.kind))).toEqual([
			"user",
			"text",
			// The reply's row closes its run before what changed after it.
			"actions",
			"Model changed: faux-think → faux-1",
			"Thinking level: Medium → Off",
			"user",
			"text",
			"actions",
			// A level this app does not know reads as the file has it.
			"Thinking level: Off → experimental",
		]);
		expect(items.filter((item) => item.kind === "notice").every((item) => item.level === "info")).toBe(true);
	});

	it("loads a file from before sessions recorded their model: nothing to compare, nothing marked", () => {
		const branch: SessionEntry[] = [
			message(user("old")),
			message(fauxAssistantMessage("Reply.")),
			// The SDK adds the level a resumed old session runs at.
			thinking("t1", "high"),
			model("m1", "faux-1"),
			message(user("again")),
		];
		expect(
			mapper()
				.itemsFor(branch, [], false)
				.map((item) => item.kind),
		).toEqual(["user", "text", "actions", "user"]);
	});

	it("writes the same lines for a change the host sees live, and tells two providers' models of one id apart", () => {
		const target = mapper();
		expect(target.modelChange({ provider: "a", id: "big" }, { provider: "b", id: "small" }).item).toMatchObject({
			kind: "notice",
			level: "info",
			text: "Model changed: big → small",
		});
		expect(target.modelChange({ provider: "a", id: "big" }, { provider: "b", id: "big" }).item).toMatchObject({
			text: "Model changed: a/big → b/big",
		});
		expect(target.thinkingChange("high", "xhigh").item).toMatchObject({ text: "Thinking level: High → XHigh" });
	});
});

describe("TranscriptMapper images and decisions", () => {
	const shot = { type: "image" as const, mimeType: "image/png", data: "AAAA" };
	const withStore = () => {
		const images = new ImageStore(1024, () => []);
		const target = new TranscriptMapper({
			t: (key, values) => translate("en", key, values),
			cwd: CWD,
			lastReply: () => undefined,
			images,
		});
		return { images, target };
	};

	it("names the images a tool returned on its step, and keeps their bytes for windows to ask for", () => {
		const { images, target } = withStore();
		const { snapshot, emitted } = play(target, [
			{ type: "tool_execution_start", toolCallId: "s1", toolName: "browser_screenshot", args: {} },
			toolEnd("s1", "browser_screenshot", { content: [{ type: "text", text: "Two shots" }, shot, shot] }),
		]);
		expect(snapshot.items).toMatchObject([
			{
				kind: "tool",
				id: "s1",
				output: "Two shots",
				images: [
					{ id: "t:0:s1", mimeType: "image/png", bytes: 3 },
					{ id: "t:1:s1", mimeType: "image/png", bytes: 3 },
				],
			},
		]);
		// Events carry the ids only, never the bytes.
		expect(JSON.stringify(emitted)).not.toContain("AAAA");
		expect(images.get("t:1:s1")).toEqual({ mimeType: "image/png", data: "AAAA" });
	});

	it("names the images of a session file's messages and tool results", () => {
		const { images, target } = withStore();
		const items = target.itemsFor(
			[
				message({ role: "user", content: [{ type: "text", text: "see" }, shot], timestamp: 7 }),
				message(
					fauxAssistantMessage([fauxToolCall("read", { path: "a.png" }, { id: "r1" })], { stopReason: "toolUse" }),
				),
				message({
					role: "toolResult",
					toolCallId: "r1",
					toolName: "read",
					content: [{ type: "text", text: "Read image file [image/png]" }, shot],
					isError: false,
					timestamp: 5000,
				}),
			],
			[],
			true,
		);
		expect(items).toMatchObject([
			{ kind: "user", images: [{ id: "u:0:7", mimeType: "image/png", bytes: 3 }] },
			{ kind: "tool", id: "r1", images: [{ id: "t:0:r1", mimeType: "image/png", bytes: 3 }] },
		]);
		expect(images.get("u:0:7")).toEqual({ mimeType: "image/png", data: "AAAA" });
	});

	it("puts what the user decided about an approval under its call, live and from the session file", () => {
		const record = { subject: "npm test", answer: { kind: "deny" as const, note: "not now" } };
		const target = mapper();
		const live = play(target, [
			{ type: "tool_execution_start", toolCallId: "b1", toolName: "bash", args: { command: "npm test" } },
		]);
		const decided = target.decided({ kind: "approval", callId: "b1", record });
		const after = [...live.emitted, ...decided, ...target.map(toolEnd("b1", "bash", { content: [] }, true))].reduce(
			applySessionEvent,
			empty,
		);
		expect(after.items).toMatchObject([{ kind: "tool", id: "b1", status: "failed", approval: record }]);
		// A decision about a call this mapper does not show (a subagent's) changes nothing.
		expect(target.decided({ kind: "approval", callId: "elsewhere", record })).toEqual([]);

		const items = mapper().itemsFor(
			[
				message(user("test it")),
				message(
					fauxAssistantMessage([fauxToolCall("bash", { command: "npm test" }, { id: "b1" })], {
						stopReason: "toolUse",
					}),
				),
				{
					type: "custom",
					id: "d1",
					parentId: null,
					timestamp: at,
					customType: "diffra-desktop.decision",
					data: { kind: "approval", callId: "b1", record },
				},
				message(toolResult("b1", "bash", "blocked")),
				{
					type: "custom",
					id: "d2",
					parentId: null,
					timestamp: at,
					customType: "diffra-desktop.decision",
					data: { kind: "sandbox", record: { subject: "npm publish", answer: { kind: "once" } } },
				},
				// A record that is not one is left out.
				{
					type: "custom",
					id: "d3",
					parentId: null,
					timestamp: at,
					customType: "diffra-desktop.decision",
					data: { kind: "approval" },
				},
			],
			[],
			true,
		);
		expect(items).toMatchObject([
			{ kind: "user" },
			{ kind: "tool", id: "b1", approval: record },
			{ kind: "notice", level: "info", text: "Allowed once: npm publish" },
		]);
		expect(items).toHaveLength(3);
	});

	it("says on the questions' card when nobody answered and the recommended options were taken", () => {
		const args = {
			questions: [{ question: "Which?", header: "Pick", options: [{ label: "A" }, { label: "B" }], recommended: 1 }],
		};
		const details = { answered: true, questions: [], answers: [{ kind: "options", labels: ["B"] }] };
		const target = mapper();
		const events = [
			...target.map({ type: "tool_execution_start", toolCallId: "q1", toolName: "ask_user_question", args }),
			...target.decided({ kind: "questions", callId: "q1", seconds: 60 }),
			...target.map(toolEnd("q1", "ask_user_question", { content: [], details })),
		];
		expect(events.reduce(applySessionEvent, empty).items).toMatchObject([
			{ kind: "questions", status: { kind: "answered", timedOut: 60 } },
		]);
		const items = mapper().itemsFor(
			[
				message(user("ask")),
				message(
					fauxAssistantMessage([fauxToolCall("ask_user_question", args, { id: "q1" })], { stopReason: "toolUse" }),
				),
				{
					type: "custom",
					id: "d1",
					parentId: null,
					timestamp: at,
					customType: "diffra-desktop.decision",
					data: { kind: "questions", callId: "q1", seconds: 30 },
				},
				message(toolResult("q1", "ask_user_question", "B", details)),
			],
			[],
			true,
		);
		expect(items).toMatchObject([
			{ kind: "user" },
			{ kind: "questions", status: { kind: "answered", timedOut: 30 } },
		]);
	});
});
