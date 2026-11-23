import { fauxAssistantMessage, fauxText, fauxToolCall, type JsonObject } from "@diffra-ai/ai";
import type { AgentSessionEvent } from "@diffra-ai/cli";
import { describe, expect, it } from "vitest";
import { applySessionEvent, type SessionEvent, type SessionSnapshot } from "../shared/session.ts";
import { TranscriptMapper } from "./transcript.ts";

const empty: SessionSnapshot = {
	items: [],
	running: false,
	queue: { steering: [], followUp: [] },
	model: null,
	thinking: "off",
	decisions: [],
	approval: { mode: "yolo", prePlanMode: null, trusted: true },
	movedTo: null,
};
const user = (text: string) => ({ role: "user" as const, content: text, timestamp: 0 });

function play(
	mapper: TranscriptMapper,
	events: AgentSessionEvent[],
): { emitted: SessionEvent[]; snapshot: SessionSnapshot } {
	const emitted = events.flatMap((event) => mapper.map(event));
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

describe("TranscriptMapper events", () => {
	it("turns a streamed turn into a user item and a text item built from deltas", () => {
		const { emitted, snapshot } = play(new TranscriptMapper("Stopped"), [
			{ type: "agent_start" },
			{ type: "message_start", message: user("hi there") },
			...streamedText("Hello world"),
			{ type: "agent_settled", aborted: false },
		]);
		expect(emitted.filter((event) => event.kind === "text_delta")).toHaveLength(2);
		expect(snapshot.items).toEqual([
			{ kind: "user", id: expect.any(String), text: "hi there", images: 0 },
			{ kind: "text", id: expect.any(String), text: "Hello world" },
		]);
		expect(snapshot.running).toBe(false);
	});

	it("follows a tool call from start to its result, and skips calls nested inside a tool", () => {
		const { snapshot } = play(new TranscriptMapper("Stopped"), [
			{ type: "tool_execution_start", toolCallId: "t1", toolName: "bash", args: { command: "npm test\n--watch" } },
			{
				type: "tool_execution_update",
				toolCallId: "t1",
				toolName: "bash",
				args: {},
				partialResult: { content: [{ type: "text", text: "running" }] },
			},
			{ type: "tool_execution_start", toolCallId: "n1", toolName: "read", args: {}, parentToolCallId: "t1" },
			{
				type: "tool_execution_end",
				toolCallId: "t1",
				toolName: "bash",
				result: { content: [{ type: "text", text: "1 failed" }] },
				isError: true,
			},
		]);
		expect(snapshot.items).toEqual([
			{ kind: "tool", id: "t1", name: "bash", summary: "npm test", status: "failed", output: "1 failed" },
		]);
	});

	it("adds text that never streamed, and ends stopped or failed runs with a notice", () => {
		const mapper = new TranscriptMapper("Stopped");
		const unstreamed = fauxAssistantMessage([fauxText("all at once")]);
		const stopped = fauxAssistantMessage([fauxText("")], { stopReason: "aborted" });
		const failed = fauxAssistantMessage("", { stopReason: "error", errorMessage: "rate limited" });
		const { snapshot } = play(mapper, [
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

	it("passes run state and the queue through", () => {
		const { snapshot } = play(new TranscriptMapper("Stopped"), [
			{ type: "agent_start" },
			{ type: "queue_update", steering: ["now"], followUp: ["later"] },
		]);
		expect(snapshot).toMatchObject({ running: true, queue: { steering: ["now"], followUp: ["later"] } });
	});

	it("gives every item its own id", () => {
		const { snapshot } = play(new TranscriptMapper("Stopped"), [
			{ type: "message_start", message: user("a") },
			...streamedText("one"),
			{ type: "message_start", message: user("b") },
			...streamedText("two"),
		]);
		expect(new Set(snapshot.items.map((item) => item.id)).size).toBe(4);
	});
});

describe("TranscriptMapper.itemsFor", () => {
	it("rebuilds a session's items, with each tool call's state from its result", () => {
		const mapper = new TranscriptMapper("Stopped");
		const items = mapper.itemsFor([
			user("read two files"),
			fauxAssistantMessage(
				[
					fauxText("Reading."),
					fauxToolCall("read", { path: "a.txt" }, { id: "c1" }),
					fauxToolCall("read", { path: "b.txt" }, { id: "c2" }),
				],
				{ stopReason: "toolUse" },
			),
			{
				role: "toolResult",
				toolCallId: "c1",
				toolName: "read",
				content: [{ type: "text", text: "A" }],
				isError: false,
				timestamp: 0,
			},
			fauxAssistantMessage("Done."),
		]);
		expect(items).toEqual([
			{ kind: "user", id: expect.any(String), text: "read two files", images: 0 },
			{ kind: "text", id: expect.any(String), text: "Reading." },
			{ kind: "tool", id: "c1", name: "read", summary: "a.txt", status: "done", output: "A" },
			// No result: the call was cut off.
			{ kind: "tool", id: "c2", name: "read", summary: "b.txt", status: "failed", output: "" },
			{ kind: "text", id: expect.any(String), text: "Done." },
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
		const { snapshot } = play(new TranscriptMapper("Stopped"), [
			{ type: "tool_execution_start", toolCallId: "q1", toolName: "ask_user_question", args: questionArgs },
		]);
		expect(snapshot.items).toEqual([
			{ kind: "questions", id: "q1", questions: [question], status: { kind: "waiting" } },
		]);
		const mapper = new TranscriptMapper("Stopped");
		const answered = play(mapper, [
			{ type: "tool_execution_start", toolCallId: "q1", toolName: "ask_user_question", args: questionArgs },
			{
				type: "tool_execution_end",
				toolCallId: "q1",
				toolName: "ask_user_question",
				result: {
					content: [{ type: "text", text: "The user answered" }],
					details: { answered: true, questions: [], answers: [{ kind: "options", labels: ["B"] }] },
				},
				isError: false,
			},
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
		const end = (details: unknown, isError = false): AgentSessionEvent => ({
			type: "tool_execution_end",
			toolCallId: "p1",
			toolName: "exit_plan_mode",
			result: { content: [{ type: "text", text: "Not in plan mode." }], details },
			isError,
		});
		const approved = play(new TranscriptMapper("Stopped"), [
			start,
			end({ approved: true, mode: "auto", goal: true }),
		]);
		expect(approved.snapshot.items).toEqual([
			{ kind: "plan", id: "p1", plan: "# IPC", status: { kind: "approved", mode: "auto", goal: true } },
		]);
		const kept = play(new TranscriptMapper("Stopped"), [start, end({ approved: false })]);
		expect(kept.snapshot.items).toMatchObject([{ kind: "plan", status: { kind: "kept" } }]);
		const failed = play(new TranscriptMapper("Stopped"), [start, end(undefined, true)]);
		expect(failed.snapshot.items).toEqual([
			{ kind: "tool", id: "p1", name: "exit_plan_mode", summary: "", status: "failed", output: "Not in plan mode." },
		]);
	});

	it("rebuilds cards from a session's messages", () => {
		const items = new TranscriptMapper("Stopped").itemsFor([
			fauxAssistantMessage(
				[
					fauxToolCall("ask_user_question", questionArgs, { id: "q1" }),
					fauxToolCall("exit_plan_mode", { plan: "1. One" }, { id: "p1" }),
					fauxToolCall("exit_plan_mode", { plan: "cut off" }, { id: "p2" }),
				],
				{ stopReason: "toolUse" },
			),
			{
				role: "toolResult",
				toolCallId: "q1",
				toolName: "ask_user_question",
				content: [{ type: "text", text: "dismissed" }],
				details: { answered: false, questions: [] },
				isError: false,
				timestamp: 0,
			},
			{
				role: "toolResult",
				toolCallId: "p1",
				toolName: "exit_plan_mode",
				content: [{ type: "text", text: "User approved." }],
				details: { approved: true, mode: "default", goal: false },
				isError: false,
				timestamp: 0,
			},
		]);
		expect(items).toEqual([
			{ kind: "questions", id: "q1", questions: [question], status: { kind: "dismissed" } },
			{ kind: "plan", id: "p1", plan: "1. One", status: { kind: "approved", mode: "default", goal: false } },
			// No result: the call was cut off.
			{ kind: "tool", id: "p2", name: "exit_plan_mode", summary: "", status: "failed", output: "" },
		]);
	});
});
