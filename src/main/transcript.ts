// Turns the SDK's session entries and events into transcript items and the events that change them. Text
// and thinking stream as deltas: a long answer crosses IPC once, in pieces, not in full on every token. The
// agent's questions and plans are cards (transcript-cards.ts), subagents rows of their own
// (transcript-agents.ts), and other tool calls steps that say what they work on (transcript-steps.ts). A
// session read from disk shows its whole branch: compactions and branch summaries are rows where they happened.
// The mapper also adds up what each run used for the row under its reply (run-usage.ts), says what a run does
// while it writes nothing (waiting for the model, thinking, the model writing a tool call, compacting), and marks
// where the session's model or thinking level changed. Images of user messages and tool results go to the session's
// image store, and items name them; what the user decided about approvals and about questions nobody answered in
// time joins their calls (decision-records.ts).
import {
	type AgentSession,
	type AgentSessionEvent,
	parseSkillBlock,
	type SessionEntry,
	type TurnFileChanges,
} from "@diffra-ai/cli";
import { type ApprovalRecord, approvalLine } from "../shared/decisions.ts";
import { THINKING_LEVELS, type ThinkingLevel } from "../shared/models.ts";
import type {
	ImageRef,
	NoticeLevel,
	OutputCut,
	RunActivity,
	SessionActivity,
	SessionEvent,
	TranscriptItem,
} from "../shared/session.ts";
import type { StringKey } from "../shared/strings.ts";
import { DECISION_ENTRY, type DecisionData, readDecision } from "./decision-records.ts";
import { contentImages, type ImageStore } from "./image-store.ts";
import { RunMeter } from "./run-usage.ts";
import {
	AGENT_ENDED_ENTRY,
	AGENT_NOTIFICATION_TYPE,
	AGENT_TOOL_NAME,
	type AgentItem,
	type AgentNotification,
	agentNotification,
	startAgent,
	updateAgent,
} from "./transcript-agents.ts";
import { type CardItem, cardTool, endCard, startCard, visualOf } from "./transcript-cards.ts";
import {
	callTarget,
	contentText,
	endStep,
	field,
	fullOutputPath,
	outputCut,
	shortPath,
	startStep,
	stringField,
	tail,
} from "./transcript-steps.ts";

type AgentMessage = AgentSession["messages"][number];
type AssistantMessage = Extract<AgentMessage, { role: "assistant" }>;
type UserMessage = Extract<AgentMessage, { role: "user" }>;
type CustomMessage = Extract<AgentMessage, { role: "custom" }>;
type ToolResultMessage = Extract<AgentMessage, { role: "toolResult" }>;
type ToolItem = Extract<TranscriptItem, { kind: "tool" }>;
type ItemEvent = Extract<SessionEvent, { kind: "item_added" | "item_changed" }>;
type ItemAdded = Extract<SessionEvent, { kind: "item_added" }>;
type AssistantMessageEvent = Extract<AgentSessionEvent, { type: "message_update" }>["assistantMessageEvent"];
type Translate = (key: StringKey, values?: Record<string, string>) => string;
type ToolResult = {
	isError: boolean;
	output: string;
	cut: OutputCut | null;
	images: ImageRef[];
	details: unknown;
	endedAt: number;
	durationMs: number | null;
};
// What a run does while it writes nothing, before the mapper says since when.
type Quiet =
	| { kind: "none" | "waiting" | "thinking" | "compacting" }
	| { kind: "writing"; tool: string; target: string };
type Retry = { attempt: number; maxAttempts: number; delayMs: number; errorMessage: string };

/** A model as a session's entries and the model menu name it. */
export interface ModelName {
	provider: string;
	id: string;
}

/** What a mapper needs from its session besides events. */
export interface TranscriptOptions {
	/** Looks up the strings main writes into transcripts, in the interface language. */
	t: Translate;
	/** The session's folder: paths inside it show relative to it. */
	cwd: string;
	/** The newest assistant message on the session's branch, for the reply a run ended with. */
	lastReply: () => { entryId: string; at: number } | undefined;
	/** Where the images of messages and tool results are kept for windows to ask for. */
	images: ImageStore;
}

// The record of the files a turn changed (turn-files.ts in the SDK, which exports only its types).
const TURN_FILES_ENTRY = "diffra.turn-files";
// The shell tools' notification when a background command ended by itself (background-tasks.ts in the SDK).
const COMMAND_NOTIFICATION_TYPE = "background-command-notification";
// A prompt a loop runs (cron/index.ts in the SDK), labelled as the CLI shows it: "Loop: <prompt>" or "Cron: <prompt>".
const LOOP_MESSAGE_TYPE = "loop-prompt";

/** Maps one session's SDK events; it numbers the items it creates, so keep one per hosted session. */
export class TranscriptMapper {
	private readonly options: TranscriptOptions;
	private nextId = 0;
	// The assistant message being streamed: its item key, the blocks that have items, when each thinking
	// block started, and how long finished ones took.
	private assistant: Streaming | undefined;
	// Calls that still run, and subagents that run on in the background, by task id.
	private readonly tools = new Map<string, ToolItem>();
	private readonly cards = new Map<string, CardItem>();
	private readonly agents = new Map<string, AgentItem>();
	private readonly background = new Map<string, AgentItem>();
	// A fast subagent can finish before its launch result identifies the task id.
	private readonly earlyAgentEnds = new Map<string, { status: AgentNotification["status"]; at: number }>();
	private readonly turns = new Set<string>();
	// The files plans were saved to, by the plan's call id, as their approvals told them this app run.
	private readonly planFiles = new Map<string, string>();
	// The pages of the visual cards on the branch, by their call id, which main serves to their frames.
	private readonly visuals = new Map<string, string>();
	// Whether the run that goes on wrote an assistant message, and the notice of its last failed request.
	private replied = false;
	private failure: Extract<TranscriptItem, { kind: "notice" }> | undefined;
	// What the run that goes on used so far, when its request was sent, and how long that request's first token took.
	private run = new RunMeter();
	private requestAt: number | undefined;
	private firstTokenMs: number | null = null;
	private activity: RunActivity = { kind: "none" };
	// The files the SDK kept steps' whole outputs in, by step id.
	private readonly fullOutputs = new Map<string, string>();
	// What the user decided about calls' approvals, and the countdown of questions nobody answered, by call id.
	private readonly approvals = new Map<string, ApprovalRecord>();
	private readonly timedOut = new Map<string, number>();

	constructor(options: TranscriptOptions) {
		this.options = options;
	}

	/**
	 * Items for a session's branch (root first) and the files its turns changed: when it opens, and after the
	 * SDK replaced it. While a run goes on, the row under its reply waits for the run to end.
	 */
	itemsFor(branch: readonly SessionEntry[], turns: readonly TurnFileChanges[], running: boolean): TranscriptItem[] {
		this.assistant = undefined;
		this.failure = undefined;
		this.tools.clear();
		this.cards.clear();
		this.agents.clear();
		this.background.clear();
		this.earlyAgentEnds.clear();
		this.turns.clear();
		this.visuals.clear();
		this.fullOutputs.clear();
		this.approvals.clear();
		this.timedOut.clear();
		this.activity = { kind: "none" };
		this.requestAt = undefined;
		const results = new Map<string, ToolResult>();
		for (const entry of branch) {
			if (entry.type === "message" && entry.message.role === "toolResult") {
				results.set(entry.message.toolCallId, this.storedResult(entry.message));
				this.keepFullOutput(entry.message.toolCallId, entry.message.details);
			}
			const decision =
				entry.type === "custom" && entry.customType === DECISION_ENTRY ? readDecision(entry.data) : undefined;
			if (decision?.kind === "approval") this.approvals.set(decision.callId, decision.record);
			if (decision?.kind === "questions") this.timedOut.set(decision.callId, decision.seconds);
		}
		const items: TranscriptItem[] = [];
		const apply = (change: ItemEvent) => {
			const index = items.findIndex((item) => item.id === change.item.id);
			if (index === -1) items.push(change.item);
			else items[index] = change.item;
		};
		let reply: { entryId: string; at: number } | undefined;
		// A file does not say where runs ended: the messages up to the next user message count as one.
		let run = new RunMeter();
		const endReply = () => {
			if (reply) items.push({ kind: "actions", id: this.newId("r"), ...reply, usage: run.usage(null) });
			reply = undefined;
			run = new RunMeter();
		};
		let turn = 0;
		// The model and thinking level the entries so far recorded; a change shows once the conversation began.
		let model: ModelName | undefined;
		let thinking: string | undefined;
		let began = false;
		for (const entry of branch) {
			switch (entry.type) {
				case "message": {
					const message = entry.message;
					if (message.role === "user") {
						endReply();
						this.failure = undefined;
						began = true;
						run.begin(message.timestamp);
						items.push(this.userItem(message));
					} else if (message.role === "toolResult") {
						run.tool(message.durationMs, message.timestamp);
					} else if (message.role === "assistant") {
						run.answer(message, null);
						// A request that failed and has a later answer in the same run was retried.
						const failed = this.takeFailure();
						if (failed) {
							const text = this.options.t("notice.retried", { error: failed.text });
							items[items.indexOf(failed)] = { ...failed, level: "warning", text };
						}
						items.push(...this.assistantItems(message, results));
						reply = { entryId: entry.id, at: message.timestamp };
					} else if (message.role === "bashExecution") {
						const id = this.newId("b");
						// The message names the file of its whole output itself, as a tool result's details do.
						this.keepFullOutput(id, message);
						items.push({
							kind: "tool",
							id,
							step: { kind: "command", shell: "bash", command: message.command, outcome: null },
							status: message.exitCode === 0 ? "done" : "failed",
							output: tail(message.output),
							cut: outputCut(message, message.output),
							images: [],
							approval: null,
							startedAt: message.timestamp,
							durationMs: null,
						});
					}
					break;
				}
				case "model_change": {
					const next = { provider: entry.provider, id: entry.modelId };
					if (began && model && (model.provider !== next.provider || model.id !== next.id)) {
						endReply();
						items.push(this.modelChange(model, next).item);
					}
					model = next;
					break;
				}
				case "thinking_level_change":
					if (began && thinking !== undefined && thinking !== entry.thinkingLevel) {
						endReply();
						items.push(this.thinkingChange(thinking, entry.thinkingLevel).item);
					}
					thinking = entry.thinkingLevel;
					break;
				case "custom_message":
					if (entry.display) {
						const at = Date.parse(entry.timestamp);
						for (const change of this.customItems(entry.customType, entry.content, entry.details, at)) {
							apply(change);
						}
					}
					break;
				case "compaction":
					endReply();
					items.push(this.summary("compaction", entry.summary, entry.tokensBefore));
					break;
				case "branch_summary":
					endReply();
					items.push(this.summary("branch", entry.summary, null));
					break;
				case "custom": {
					if (entry.customType === AGENT_ENDED_ENTRY) {
						const ended = agentNotification(entry.data);
						const change = ended && this.endBackgroundAgent(ended, Date.parse(entry.timestamp));
						if (change) apply(change);
					}
					// One record per turn that changed files, in the order getTurnFileChanges() lists them.
					const changes = entry.customType === TURN_FILES_ENTRY ? turns[turn] : undefined;
					if (changes) {
						turn += 1;
						this.turns.add(changes.turnId);
						items.push(this.turnItem(changes));
					}
					// A sandbox approval names no call: its line stands where it was answered.
					const decision = entry.customType === DECISION_ENTRY ? readDecision(entry.data) : undefined;
					if (decision?.kind === "sandbox") {
						items.push(this.notice("info", approvalLine(decision.record, this.options.t)).item);
					}
					break;
				}
			}
		}
		// While a run goes on its reply row waits for the run's end, and its last failed request for a retry.
		if (running) {
			this.replied = reply !== undefined;
			this.run = run;
		} else {
			endReply();
			this.failure = undefined;
			this.run = new RunMeter();
		}
		return items;
	}

	/** The events one SDK event becomes; most SDK events change nothing the transcript shows. */
	map(event: AgentSessionEvent): SessionEvent[] {
		switch (event.type) {
			case "message_start":
				if (event.message.role === "user") return [{ kind: "item_added", item: this.userItem(event.message) }];
				if (event.message.role === "custom") {
					const { customType, content, details, display, timestamp } = event.message;
					return display ? this.customItems(customType, content, details, timestamp) : [];
				}
				if (event.message.role === "assistant") {
					this.assistant = {
						key: this.newId("a"),
						started: new Set(),
						thinkingFrom: new Map(),
						thought: new Map(),
					};
				}
				return [];
			case "turn_start":
				this.requestAt = Date.now();
				return this.act({ kind: "waiting" });
			case "message_update":
				if (this.requestAt !== undefined) {
					this.firstTokenMs = Date.now() - this.requestAt;
					this.requestAt = undefined;
				}
				return [
					...this.assistantDelta(event.assistantMessageEvent),
					...this.act(this.quiet(event.assistantMessageEvent)),
				];
			case "message_end":
				if (event.message.role !== "assistant") return [];
				this.replied = true;
				this.run.answer(event.message, this.firstTokenMs);
				this.requestAt = undefined;
				this.firstTokenMs = null;
				return [...this.assistantEnd(event.message), ...this.act({ kind: "none" })];
			case "tool_execution_start":
				// Calls a tool makes inside its own run (nested tool calls) are not rows of their own.
				if (event.parentToolCallId !== undefined) return [];
				return this.toolStart(event.toolCallId, event.toolName, event.args);
			case "tool_execution_update":
				if (event.parentToolCallId !== undefined) return [];
				return this.toolUpdate(event.toolCallId, event.partialResult);
			case "tool_execution_end":
				if (event.parentToolCallId !== undefined) return [];
				this.run.tool(event.durationMs, Date.now());
				return this.toolEnd(event.toolCallId, event.result, event.isError);
			case "entry_appended": {
				const { entry } = event;
				if (entry.type !== "custom" || entry.customType !== AGENT_ENDED_ENTRY) return [];
				const ended = agentNotification(entry.data);
				if (!ended) return [];
				const at = Date.parse(entry.timestamp);
				const change = this.endBackgroundAgent(ended, at);
				if (change) return [change];
				if (this.agents.size) this.earlyAgentEnds.set(ended.taskId, { status: ended.status, at });
				return [];
			}
			case "turn_files": {
				const item = this.turnItem(event.turn);
				if (this.turns.has(event.turn.turnId)) return [{ kind: "item_changed", item }];
				this.turns.add(event.turn.turnId);
				return [{ kind: "item_added", item }];
			}
			case "compaction_start":
				return [activity({ kind: "compacting" }), ...this.act({ kind: "compacting" })];
			case "compaction_end":
				return [activity({ kind: "idle" }), ...this.act({ kind: "none" }), ...this.compactionEnd(event)];
			case "auto_retry_start":
				return [retrying(event), this.failed("warning", this.retryText(event))];
			case "auto_retry_end": {
				if (event.success) return [activity({ kind: "idle" })];
				const text = this.options.t("notice.retryFailed", {
					attempts: String(event.attempt),
					error: event.finalError ?? "",
				});
				return [activity({ kind: "idle" }), this.failed("error", text)];
			}
			case "summarization_retry_scheduled":
				return [retrying(event), this.notice("warning", this.retryText(event))];
			case "summarization_retry_attempt_start":
				return event.source === "compaction"
					? [activity({ kind: "compacting" }), ...this.act({ kind: "compacting" })]
					: [];
			case "agent_start":
				this.run.begin(Date.now());
				return [{ kind: "run", running: true }];
			case "agent_settled":
				this.failure = undefined;
				this.earlyAgentEnds.clear();
				return [...this.act({ kind: "none" }), ...this.replyEnd(), { kind: "run", running: false }];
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

	/** A line where the session's model changed underneath the conversation. */
	modelChange(from: ModelName, to: ModelName): ItemAdded {
		// Two providers' models of one id are told apart by their providers.
		const name = (model: ModelName) => (from.id === to.id ? `${model.provider}/${model.id}` : model.id);
		return this.notice("info", this.options.t("notice.modelChanged", { from: name(from), to: name(to) }));
	}

	/** A line where the session's thinking level changed; levels are named as the model menu names them. */
	thinkingChange(from: string, to: string): ItemAdded {
		const name = (level: string) => {
			// Trust boundary: a session file's entry holds any string.
			const known = THINKING_LEVELS.find((candidate): candidate is ThinkingLevel => candidate === level);
			return known ? this.options.t(`thinking.${known}`) : level;
		};
		return this.notice("info", this.options.t("notice.thinkingChanged", { from: name(from), to: name(to) }));
	}

	/**
	 * What the user decided, for the conversation: an approval's line under its call (while the call runs), a sandbox
	 * approval's line where it stands, and the countdown that answered questions, for their card once the call ends.
	 */
	decided(decision: DecisionData): SessionEvent[] {
		switch (decision.kind) {
			case "approval": {
				this.approvals.set(decision.callId, decision.record);
				const current = this.tools.get(decision.callId);
				if (!current) return [];
				const item = { ...current, approval: decision.record };
				this.tools.set(decision.callId, item);
				return [{ kind: "item_changed", item }];
			}
			case "sandbox":
				return [this.notice("info", approvalLine(decision.record, this.options.t))];
			case "questions":
				this.timedOut.set(decision.callId, decision.seconds);
				return [];
		}
	}

	/** The file the SDK kept a step's whole output in, as the step's result named it. */
	fullOutput(stepId: string): string | undefined {
		return this.fullOutputs.get(stepId);
	}

	/** Records the file a plan was saved to, which its approval named; its card shows it while the call runs. */
	planFile(id: string, file: string): SessionEvent[] {
		this.planFiles.set(id, file);
		const card = this.cards.get(id);
		if (card?.kind !== "plan") return [];
		const item = { ...card, file };
		this.cards.set(id, item);
		return [{ kind: "item_changed", item }];
	}

	/** The file of a plan this app run asked to approve. */
	fileOfPlan(id: string): string | undefined {
		return this.planFiles.get(id);
	}

	/** The HTML of a visual card on the branch, by its id; undefined once its call failed. */
	visualHtml(id: string): string | undefined {
		return this.visuals.get(id);
	}

	private keepVisual(id: string, name: string, args: unknown): void {
		const visual = visualOf(name, args);
		if (visual) this.visuals.set(id, visual.html);
	}

	// A card with what this run knows besides its call: a plan's file.
	private known(card: CardItem): CardItem {
		return card.kind === "plan" ? { ...card, file: this.planFiles.get(card.id) ?? null } : card;
	}

	private newId(prefix: string): string {
		this.nextId += 1;
		return `${prefix}${this.nextId}`;
	}

	// The images a tool's result returned, kept in the store by the call's id.
	private keepImages(callId: string, content: unknown): ImageRef[] {
		return contentImages(content).map((image, index) =>
			this.options.images.put({ kind: "tool", callId, index }, image),
		);
	}

	private storedResult(message: ToolResultMessage): ToolResult {
		const text = message.content.map((part) => (part.type === "text" ? part.text : "")).join("");
		return {
			isError: message.isError,
			output: tail(text),
			cut: outputCut(message.details, text),
			images: this.keepImages(message.toolCallId, message.content),
			details: message.details,
			endedAt: message.timestamp,
			durationMs: message.durationMs ?? null,
		};
	}

	private keepFullOutput(stepId: string, details: unknown): void {
		const path = fullOutputPath(details);
		if (path !== undefined) this.fullOutputs.set(stepId, path);
	}

	// What the run does now; windows hear of it only when it changed. One quiet stretch keeps its start while the
	// model goes from waiting to thinking to writing a call, so its timer does not start over; a compaction has its own.
	private act(next: Quiet): SessionEvent[] {
		const now = this.activity;
		const same =
			now.kind === next.kind &&
			(now.kind !== "writing" || next.kind !== "writing" || (now.tool === next.tool && now.target === next.target));
		if (same) return [];
		const carried = now.kind !== "none" && now.kind !== "compacting" && next.kind !== "compacting";
		this.activity = next.kind === "none" ? { kind: "none" } : { ...next, since: carried ? now.since : Date.now() };
		return [{ kind: "run_activity", activity: this.activity }];
	}

	// What the run does after a piece of the assistant's message streamed: text is being written, so nothing
	// needs saying; a thought or a tool call's arguments are not.
	private quiet(event: AssistantMessageEvent): Quiet {
		switch (event.type) {
			case "thinking_start":
			case "thinking_delta":
				return { kind: "thinking" };
			case "toolcall_start":
			case "toolcall_delta":
			case "toolcall_end": {
				const call = event.partial.content[event.contentIndex];
				if (call?.type !== "toolCall") return this.quietNow();
				return { kind: "writing", tool: call.name, target: callTarget(call.arguments, this.options.cwd) };
			}
			case "text_delta":
				return event.delta === "" ? this.quietNow() : { kind: "none" };
			case "thinking_end":
				return { kind: "waiting" };
			default:
				return this.quietNow();
		}
	}

	private quietNow(): Quiet {
		const now = this.activity;
		return now.kind === "writing" ? { kind: "writing", tool: now.tool, target: now.target } : { kind: now.kind };
	}

	// A failed request shows as an error notice; when the SDK retries it, or gives up retrying, that notice
	// says so instead of a second line about the same failure.
	private failed(level: NoticeLevel, text: string): SessionEvent {
		const shown = this.takeFailure();
		return shown ? { kind: "item_changed", item: { ...shown, level, text } } : this.notice(level, text);
	}

	private takeFailure(): Extract<TranscriptItem, { kind: "notice" }> | undefined {
		const failure = this.failure;
		this.failure = undefined;
		return failure;
	}

	private retryText(retry: Retry): string {
		return this.options.t("notice.retrying", {
			attempt: String(retry.attempt),
			max: String(retry.maxAttempts),
			seconds: String(Math.ceil(retry.delayMs / 1000)),
			error: retry.errorMessage,
		});
	}

	private userItem(message: UserMessage): TranscriptItem {
		const parts =
			typeof message.content === "string" ? [{ type: "text" as const, text: message.content }] : message.content;
		const text = parts.map((part) => (part.type === "text" ? part.text : "")).join("");
		const skill = parseSkillBlock(text);
		const { rest, files } = attachedFiles(skill ? (skill.userMessage ?? "") : text);
		return {
			kind: "user",
			id: this.newId("u"),
			text: rest,
			images: contentImages(parts).map((image, index) =>
				this.options.images.put({ kind: "user", at: message.timestamp, index }, image),
			),
			files,
			skill: skill?.name ?? null,
			at: message.timestamp,
		};
	}

	// The SDK ends a summary with the files the summarized messages read and changed, in tags of their own.
	private summary(source: "compaction" | "branch", text: string, tokensBefore: number | null): TranscriptItem {
		const files = (tag: string) => {
			const block = new RegExp(`<${tag}>\\n?([\\s\\S]*?)</${tag}>`).exec(text)?.[1] ?? "";
			return block
				.split("\n")
				.map((line) => line.trim())
				.filter((line) => line !== "")
				.map((path) => shortPath(path, this.options.cwd));
		};
		return {
			kind: "summary",
			id: this.newId("s"),
			source,
			text: text.replace(/<(read-files|modified-files)>[\s\S]*?<\/\1>/g, "").trim(),
			tokensBefore,
			read: files("read-files"),
			modified: files("modified-files"),
		};
	}

	private turnItem(turn: TurnFileChanges): TranscriptItem {
		return {
			kind: "turn_files",
			id: `turn:${turn.turnId}`,
			turnId: turn.turnId,
			files: turn.files.map((file) => ({ ...file, path: shortPath(file.path, this.options.cwd) })),
			undone: turn.undone,
		};
	}

	private assistantItems(message: AssistantMessage, results: Map<string, ToolResult>): TranscriptItem[] {
		const key = this.newId("a");
		const items: TranscriptItem[] = [];
		message.content.forEach((block, index) => {
			if (block.type === "text" && block.text.trim() !== "") {
				items.push({ kind: "text", id: `${key}.${index}`, text: block.text });
			}
			if (block.type === "thinking" && block.thinking.trim() !== "") {
				items.push({ kind: "thinking", id: `${key}.${index}`, text: block.thinking, durationMs: null });
			}
			if (block.type !== "toolCall") return;
			// A call without a result was cut off (the app quit or the run was stopped mid-call).
			const result = results.get(block.id) ?? {
				isError: true,
				output: "",
				cut: null,
				images: [],
				details: undefined,
				endedAt: message.timestamp,
				durationMs: null,
			};
			const card = startCard(block.id, block.name, block.arguments);
			if (card) {
				this.keepVisual(block.id, block.name, block.arguments);
				items.push(this.cardEnd(this.known(card), result));
				return;
			}
			const startedAt = result.endedAt - (result.durationMs ?? 0);
			if (block.name === AGENT_TOOL_NAME) {
				const started = startAgent(block.id, block.arguments, startedAt);
				const { item, taskId } = updateAgent(started, result.details, result.isError);
				if (taskId) this.background.set(taskId, item);
				items.push(item);
				return;
			}
			items.push({
				kind: "tool",
				id: block.id,
				step: endStep(startStep(block.name, block.arguments, this.options.cwd), result.details, result.output),
				status: result.isError ? "failed" : "done",
				output: result.output,
				cut: result.cut,
				images: result.images,
				approval: this.approvals.get(block.id) ?? null,
				startedAt,
				durationMs: result.durationMs,
			});
		});
		const ending = this.ending(message);
		if (ending) items.push(ending.item);
		return items;
	}

	private assistantDelta(event: AssistantMessageEvent): SessionEvent[] {
		const assistant = this.assistant;
		if (!assistant) return [];
		const id = (index: number) => `${assistant.key}.${index}`;
		switch (event.type) {
			case "text_start":
				assistant.started.add(event.contentIndex);
				return [{ kind: "item_added", item: { kind: "text", id: id(event.contentIndex), text: "" } }];
			case "thinking_start":
				assistant.started.add(event.contentIndex);
				assistant.thinkingFrom.set(event.contentIndex, Date.now());
				return [
					{
						kind: "item_added",
						item: { kind: "thinking", id: id(event.contentIndex), text: "", durationMs: null },
					},
				];
			case "text_delta":
			case "thinking_delta":
				if (!assistant.started.has(event.contentIndex)) return [];
				return [{ kind: "text_delta", id: id(event.contentIndex), delta: event.delta }];
			case "thinking_end": {
				const from = assistant.thinkingFrom.get(event.contentIndex);
				if (from === undefined) return [];
				const durationMs = Date.now() - from;
				assistant.thought.set(event.contentIndex, durationMs);
				return [
					{
						kind: "item_changed",
						item: { kind: "thinking", id: id(event.contentIndex), text: event.content, durationMs },
					},
				];
			}
			default:
				return [];
		}
	}

	// The final message replaces what the deltas built, and adds blocks that never streamed.
	private assistantEnd(message: AssistantMessage): SessionEvent[] {
		const assistant = this.assistant ?? {
			key: this.newId("a"),
			started: new Set<number>(),
			thinkingFrom: new Map<number, number>(),
			thought: new Map<number, number>(),
		};
		this.assistant = undefined;
		const events: SessionEvent[] = [];
		message.content.forEach((block, index) => {
			const id = `${assistant.key}.${index}`;
			const item: TranscriptItem | undefined =
				block.type === "text"
					? { kind: "text", id, text: block.text }
					: block.type === "thinking"
						? { kind: "thinking", id, text: block.thinking, durationMs: assistant.thought.get(index) ?? null }
						: undefined;
			if (!item) return;
			if (assistant.started.has(index)) events.push({ kind: "item_changed", item });
			else if (item.text.trim() !== "") events.push({ kind: "item_added", item });
		});
		const ending = this.ending(message);
		if (ending) events.push(ending);
		return events;
	}

	// A run the user stopped or that failed ends with a notice saying so, and so does a reply the output limit cut
	// off. A message cut off inside its tool calls goes on by itself: the SDK fails the calls and asks again.
	private ending(message: AssistantMessage): ItemAdded | undefined {
		if (message.stopReason === "aborted") return this.notice("info", this.options.t("notice.stopped"));
		if (message.stopReason === "length" && !message.content.some((block) => block.type === "toolCall")) {
			return this.notice("warning", this.options.t("notice.outputLimit"));
		}
		if (message.stopReason !== "error") return undefined;
		const failure = {
			kind: "notice" as const,
			id: this.newId("n"),
			level: "error" as const,
			text: message.errorMessage ?? "Error",
		};
		this.failure = failure;
		return { kind: "item_added", item: failure };
	}

	private toolStart(id: string, name: string, args: unknown): SessionEvent[] {
		const started = startCard(id, name, args);
		if (started) {
			this.keepVisual(id, name, args);
			const card = this.known(started);
			this.cards.set(card.id, card);
			return [{ kind: "item_added", item: card }];
		}
		if (name === AGENT_TOOL_NAME) {
			const item = startAgent(id, args, Date.now());
			this.agents.set(id, item);
			return [{ kind: "item_added", item }];
		}
		const item: ToolItem = {
			kind: "tool",
			id,
			step: startStep(name, args, this.options.cwd),
			status: "running",
			output: "",
			cut: null,
			images: [],
			approval: null,
			startedAt: Date.now(),
			durationMs: null,
		};
		this.tools.set(id, item);
		return [{ kind: "item_added", item }];
	}

	private toolUpdate(id: string, partial: unknown): SessionEvent[] {
		const agent = this.agents.get(id);
		if (agent) {
			const { item } = updateAgent(agent, field(partial, "details"), false);
			this.agents.set(id, item);
			return [{ kind: "item_changed", item }];
		}
		const current = this.tools.get(id);
		if (!current) return [];
		const text = contentText(partial);
		const item = { ...current, output: tail(text), cut: outputCut(field(partial, "details"), text) };
		this.tools.set(id, item);
		return [{ kind: "item_changed", item }];
	}

	private toolEnd(id: string, result: unknown, isError: boolean): SessionEvent[] {
		const details = field(result, "details");
		const text = contentText(result);
		const output = tail(text);
		const cut = outputCut(details, text);
		const images = this.keepImages(id, field(result, "content"));
		const card = this.cards.get(id);
		if (card) {
			this.cards.delete(id);
			const ended = this.cardEnd(card, {
				isError,
				output,
				cut,
				images,
				details,
				endedAt: Date.now(),
				durationMs: null,
			});
			return [{ kind: "item_changed", item: ended }];
		}
		const agent = this.agents.get(id);
		if (agent) {
			this.agents.delete(id);
			const { item, taskId } = updateAgent(agent, details, isError);
			const ended: AgentItem = item.status === "running" ? { ...item, status: "done" } : item;
			if (taskId && ended.status === "background") {
				const early = this.earlyAgentEnds.get(taskId);
				if (early) {
					this.earlyAgentEnds.delete(taskId);
					return [{ kind: "item_changed", item: this.finishedAgent(ended, early.status, early.at) }];
				}
				this.background.set(taskId, ended);
			}
			return [{ kind: "item_changed", item: ended }];
		}
		// Only running calls are kept: a finished call never changes again.
		const current = this.tools.get(id);
		if (!current) return [];
		this.tools.delete(id);
		this.keepFullOutput(id, details);
		const item: ToolItem = {
			...current,
			step: endStep(current.step, details, output),
			status: isError ? "failed" : "done",
			output,
			cut,
			images,
			durationMs: Date.now() - current.startedAt,
		};
		return [{ kind: "item_changed", item }];
	}

	// A card whose call failed, or whose result does not say how it ended, is a tool row like the others.
	private cardEnd(card: CardItem, result: ToolResult): TranscriptItem {
		const ended = result.isError ? undefined : endCard(card, result.details, this.timedOut.get(card.id) ?? null);
		if (!ended) this.visuals.delete(card.id);
		return (
			ended ?? {
				kind: "tool",
				id: card.id,
				step: { kind: "other", name: cardTool(card), summary: "" },
				status: result.isError ? "failed" : "done",
				output: result.output,
				cut: result.cut,
				images: result.images,
				approval: null,
				startedAt: result.endedAt,
				durationMs: result.durationMs,
			}
		);
	}

	private finishedAgent(row: AgentItem, status: AgentNotification["status"], at: number): AgentItem {
		return { ...row, status, durationMs: Math.max(0, at - row.startedAt) };
	}

	private endBackgroundAgent(ended: AgentNotification, at: number): ItemEvent | undefined {
		const row = this.background.get(ended.taskId);
		if (!row) return;
		this.background.delete(ended.taskId);
		return { kind: "item_changed", item: this.finishedAgent(row, ended.status, at) };
	}

	// Notifications are system lines. Older sessions may only have the notification to end the subagent row.
	private customItems(
		customType: string,
		content: CustomMessage["content"],
		details: unknown,
		at: number,
	): ItemEvent[] {
		const t = this.options.t;
		const ended = customType === AGENT_NOTIFICATION_TYPE ? agentNotification(details) : undefined;
		if (ended) {
			const changes: ItemEvent[] = [];
			const change = this.endBackgroundAgent(ended, at);
			if (change) changes.push(change);
			const values = { description: ended.description };
			if (ended.status === "done") changes.push(this.notice("success", t("notice.agentDone", values)));
			else if (ended.status === "failed") changes.push(this.notice("error", t("notice.agentFailed", values)));
			else changes.push(this.notice("warning", t("notice.agentCancelled", values)));
			return changes;
		}
		const command = customType === COMMAND_NOTIFICATION_TYPE ? stringField(details, "command") : undefined;
		if (command !== undefined) {
			const label = command.trim().split("\n")[0] ?? "";
			const code = field(details, "exitCode");
			if (typeof code === "number") {
				const text = t("notice.commandExited", { command: label, code: String(code) });
				return [this.notice(code === 0 ? "success" : "error", text)];
			}
			const error = stringField(details, "error") ?? "";
			return [this.notice("error", t("notice.commandFailed", { command: label, error }))];
		}
		const loop = customType === LOOP_MESSAGE_TYPE ? stringField(details, "label") : undefined;
		if (loop !== undefined) return [this.notice("info", loop)];
		const text =
			typeof content === "string"
				? content
				: content.map((part) => (part.type === "text" ? part.text : "")).join("");
		if (text.trim() === "") return [];
		return [{ kind: "item_added", item: { kind: "custom", id: this.newId("c"), customType, text } }];
	}

	private compactionEnd(event: Extract<AgentSessionEvent, { type: "compaction_end" }>): SessionEvent[] {
		if (event.result) {
			const { summary, tokensBefore } = event.result;
			return [{ kind: "item_added", item: this.summary("compaction", summary, tokensBefore) }];
		}
		if (event.aborted) return [this.notice("info", this.options.t("notice.compactionCancelled"))];
		return event.errorMessage ? [this.notice("error", event.errorMessage)] : [];
	}

	// The row under the reply a run ended with, with what the run used; a run that wrote no assistant message has
	// none.
	private replyEnd(): SessionEvent[] {
		const usage = this.run.usage(Date.now());
		this.run = new RunMeter();
		if (!this.replied) return [];
		this.replied = false;
		const reply = this.options.lastReply();
		return reply ? [{ kind: "item_added", item: { kind: "actions", id: this.newId("r"), ...reply, usage } }] : [];
	}
}

interface Streaming {
	key: string;
	started: Set<number>;
	thinkingFrom: Map<number, number>;
	thought: Map<number, number>;
}

function activity(value: SessionActivity): SessionEvent {
	return { kind: "activity", activity: value };
}

function retrying(retry: Retry): SessionEvent {
	return activity({
		kind: "retrying",
		attempt: retry.attempt,
		maxAttempts: retry.maxAttempts,
		at: Date.now() + retry.delayMs,
		error: retry.errorMessage,
	});
}

// Files the composer attached: `<file name="…">…</file>` blocks, as the CLI writes `@file` arguments.
function attachedFiles(text: string): { rest: string; files: string[] } {
	const files: string[] = [];
	const rest = text.replace(/<file name="([^"]*)">[\s\S]*?<\/file>\n?/g, (_block, name: string) => {
		files.push(name.split(/[\\/]/).at(-1) ?? name);
		return "";
	});
	return { rest: rest.trim(), files };
}
