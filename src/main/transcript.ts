// Turns the SDK's session messages and events into transcript items and the events that change them.
// Text streams as deltas: a long answer crosses IPC once, in pieces, not in full on every token. The agent's
// questions and plans are cards instead of tool rows (transcript-cards.ts).
import type { AgentSession, AgentSessionEvent } from "@diffra-ai/cli";
import type { NoticeLevel, SessionEvent, TranscriptItem } from "../shared/session.ts";
import { type CardItem, cardTool, endCard, startCard } from "./transcript-cards.ts";

type AgentMessage = AgentSession["messages"][number];
type AssistantMessage = Extract<AgentMessage, { role: "assistant" }>;
type UserMessage = Extract<AgentMessage, { role: "user" }>;
type ToolItem = Extract<TranscriptItem, { kind: "tool" }>;
type ToolResult = { isError: boolean; output: string; details: unknown };
type ItemAdded = Extract<SessionEvent, { kind: "item_added" }>;
type AssistantMessageEvent = Extract<AgentSessionEvent, { type: "message_update" }>["assistantMessageEvent"];

/** Maps one session's SDK events; it numbers the items it creates, so keep one per hosted session. */
export class TranscriptMapper {
	private readonly stoppedText: string;
	private nextId = 0;
	// The assistant message being streamed: its item key and the text blocks that already have items.
	private assistant: { key: string; started: Set<number> } | undefined;
	private readonly tools = new Map<string, ToolItem>();
	// Cards whose call still runs.
	private readonly cards = new Map<string, CardItem>();

	/** `stoppedText` is the notice shown when the user stops a run, in the interface language. */
	constructor(stoppedText: string) {
		this.stoppedText = stoppedText;
	}

	/** Items for the messages a session already has: when it opens, and after the SDK replaced it. */
	itemsFor(messages: readonly AgentMessage[]): TranscriptItem[] {
		this.assistant = undefined;
		this.tools.clear();
		this.cards.clear();
		const results = new Map<string, ToolResult>();
		for (const message of messages) {
			if (message.role === "toolResult") {
				results.set(message.toolCallId, {
					isError: message.isError,
					output: tail(message.content.map((part) => (part.type === "text" ? part.text : "")).join("")),
					details: message.details,
				});
			}
		}
		const items: TranscriptItem[] = [];
		for (const message of messages) {
			if (message.role === "user") items.push(this.userItem(message));
			if (message.role === "assistant") items.push(...this.assistantItems(message, results));
		}
		return items;
	}

	/** The events one SDK event becomes; most SDK events change nothing the transcript shows. */
	map(event: AgentSessionEvent): SessionEvent[] {
		switch (event.type) {
			case "message_start":
				if (event.message.role === "user") return [{ kind: "item_added", item: this.userItem(event.message) }];
				if (event.message.role === "assistant") this.assistant = { key: this.newId("a"), started: new Set() };
				return [];
			case "message_update":
				return this.assistantDelta(event.assistantMessageEvent);
			case "message_end":
				return event.message.role === "assistant" ? this.assistantEnd(event.message) : [];
			case "tool_execution_start": {
				// Calls a tool makes inside its own run (nested tool calls) are not rows of their own.
				if (event.parentToolCallId !== undefined) return [];
				const card = startCard(event.toolCallId, event.toolName, event.args);
				if (card) {
					this.cards.set(card.id, card);
					return [{ kind: "item_added", item: card }];
				}
				const item: ToolItem = {
					kind: "tool",
					id: event.toolCallId,
					name: event.toolName,
					summary: summarize(event.args),
					status: "running",
					output: "",
				};
				this.tools.set(item.id, item);
				return [{ kind: "item_added", item }];
			}
			case "tool_execution_update":
				if (event.parentToolCallId !== undefined) return [];
				return this.toolChanged(event.toolCallId, { output: resultText(event.partialResult) });
			case "tool_execution_end": {
				if (event.parentToolCallId !== undefined) return [];
				const card = this.cards.get(event.toolCallId);
				if (card) {
					this.cards.delete(card.id);
					return [
						{
							kind: "item_changed",
							item: this.cardEnd(card, { ...toolResult(event.result), isError: event.isError }),
						},
					];
				}
				return this.toolChanged(event.toolCallId, {
					status: event.isError ? "failed" : "done",
					output: resultText(event.result),
				});
			}
			case "agent_start":
				return [{ kind: "run", running: true }];
			case "agent_settled":
				return [{ kind: "run", running: false }];
			case "queue_update":
				return [{ kind: "queue", queue: { steering: [...event.steering], followUp: [...event.followUp] } }];
			default:
				return [];
		}
	}

	/** A notice row for something main reports into the transcript. */
	notice(level: NoticeLevel, text: string): ItemAdded {
		return { kind: "item_added", item: { kind: "notice", id: this.newId("n"), level, text } };
	}

	private newId(prefix: string): string {
		this.nextId += 1;
		return `${prefix}${this.nextId}`;
	}

	private userItem(message: UserMessage): TranscriptItem {
		const parts =
			typeof message.content === "string" ? [{ type: "text" as const, text: message.content }] : message.content;
		return {
			kind: "user",
			id: this.newId("u"),
			text: parts.map((part) => (part.type === "text" ? part.text : "")).join(""),
			images: parts.filter((part) => part.type === "image").length,
		};
	}

	private assistantItems(message: AssistantMessage, results: Map<string, ToolResult>): TranscriptItem[] {
		const key = this.newId("a");
		const items: TranscriptItem[] = [];
		message.content.forEach((block, index) => {
			if (block.type === "text" && block.text.trim() !== "") {
				items.push({ kind: "text", id: `${key}.${index}`, text: block.text });
			}
			if (block.type === "toolCall") {
				// A call without a result was cut off (the app quit or the run was stopped mid-call).
				const result = results.get(block.id) ?? { isError: true, output: "", details: undefined };
				const card = startCard(block.id, block.name, block.arguments);
				if (card) {
					items.push(this.cardEnd(card, result));
					return;
				}
				items.push({
					kind: "tool",
					id: block.id,
					name: block.name,
					summary: summarize(block.arguments),
					status: result.isError ? "failed" : "done",
					output: result.output,
				});
			}
		});
		const ending = this.ending(message);
		if (ending) items.push(ending.item);
		return items;
	}

	private assistantDelta(event: AssistantMessageEvent): SessionEvent[] {
		const assistant = this.assistant;
		if (!assistant) return [];
		if (event.type === "text_start") {
			assistant.started.add(event.contentIndex);
			return [
				{ kind: "item_added", item: { kind: "text", id: `${assistant.key}.${event.contentIndex}`, text: "" } },
			];
		}
		if (event.type === "text_delta" && assistant.started.has(event.contentIndex)) {
			return [{ kind: "text_delta", id: `${assistant.key}.${event.contentIndex}`, delta: event.delta }];
		}
		return [];
	}

	// The final message replaces what the deltas built, and adds text blocks that never streamed.
	private assistantEnd(message: AssistantMessage): SessionEvent[] {
		const assistant = this.assistant ?? { key: this.newId("a"), started: new Set<number>() };
		this.assistant = undefined;
		const events: SessionEvent[] = [];
		message.content.forEach((block, index) => {
			if (block.type !== "text") return;
			const item: TranscriptItem = { kind: "text", id: `${assistant.key}.${index}`, text: block.text };
			if (assistant.started.has(index)) events.push({ kind: "item_changed", item });
			else if (block.text.trim() !== "") events.push({ kind: "item_added", item });
		});
		const ending = this.ending(message);
		if (ending) events.push(ending);
		return events;
	}

	// A run the user stopped or that failed ends with a notice saying so.
	private ending(message: AssistantMessage): ItemAdded | undefined {
		if (message.stopReason === "aborted") return this.notice("info", this.stoppedText);
		if (message.stopReason === "error") return this.notice("error", message.errorMessage ?? "Error");
		return undefined;
	}

	// A card whose call failed, or whose result does not say how it ended, is a tool row like the others.
	private cardEnd(card: CardItem, result: ToolResult): TranscriptItem {
		const ended = result.isError ? undefined : endCard(card, result.details);
		return (
			ended ?? {
				kind: "tool",
				id: card.id,
				name: cardTool(card),
				summary: "",
				status: result.isError ? "failed" : "done",
				output: result.output,
			}
		);
	}

	// Only running calls are kept: a finished call never changes again.
	private toolChanged(id: string, change: Partial<Pick<ToolItem, "status" | "output">>): SessionEvent[] {
		const current = this.tools.get(id);
		if (!current) return [];
		const item = { ...current, ...change };
		if (item.status === "running") this.tools.set(id, item);
		else this.tools.delete(id);
		return [{ kind: "item_changed", item }];
	}
}

// Rows keep the end of long output: that is where commands report how they ended.
const OUTPUT_LIMIT = 8000;

function tail(text: string): string {
	return text.length > OUTPUT_LIMIT ? text.slice(-OUTPUT_LIMIT) : text;
}

// Trust boundary: the SDK types tool results as `any`.
function toolResult(result: unknown): Omit<ToolResult, "isError"> {
	const details = typeof result === "object" && result !== null && "details" in result ? result.details : undefined;
	return { output: resultText(result), details };
}

// Trust boundary: the SDK types tool results and partial results as `any`.
function resultText(result: unknown): string {
	if (typeof result !== "object" || result === null || !("content" in result) || !Array.isArray(result.content)) {
		return "";
	}
	const parts: unknown[] = result.content;
	return tail(
		parts
			.map((part) =>
				typeof part === "object" && part !== null && "text" in part && typeof part.text === "string"
					? part.text
					: "",
			)
			.join(""),
	);
}

// The argument that best names what a tool call works on, in order of preference.
const SUMMARY_ARGS = ["command", "path", "file_path", "pattern", "query", "url", "description"];
const SUMMARY_LIMIT = 200;

// Trust boundary: tool arguments come from the model.
function summarize(args: unknown): string {
	if (typeof args !== "object" || args === null) return "";
	const values = new Map(Object.entries(args));
	for (const name of SUMMARY_ARGS) {
		const value = values.get(name);
		if (typeof value === "string" && value.trim() !== "") {
			const line = value.trim().split("\n")[0] ?? "";
			return line.length > SUMMARY_LIMIT ? `${line.slice(0, SUMMARY_LIMIT)}…` : line;
		}
	}
	return "";
}
