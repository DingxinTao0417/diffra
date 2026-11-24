// What the subagent view shows of each subagent: the task the parent gave it, its own tool calls and its answer.
// A subagent's calls run through the session's tool pipeline, so the session reports them as tool events with
// the `agent` call's id as their parent; a session file keeps a bounded record of them (`nestedCalls`) on the
// `agent` call's result, without their output. The subagent's own text and thinking never leave its run, and a
// background agent's answer reaches the parent only as model-facing notification text, so neither shows here.
// Each subagent's log has a stream windows subscribe to while the view is open.
import type { AgentSession, AgentSessionEvent, SessionEntry } from "@diffra-ai/cli";
import { itemKey, type OutputCut, type SubagentLog, type TranscriptItem } from "../shared/session.ts";
import { Stream } from "./streams.ts";
import { AGENT_TOOL_NAME } from "./transcript-agents.ts";
import { contentText, endStep, field, outputCut, startStep, stringField, tail } from "./transcript-steps.ts";

type ToolItem = Extract<TranscriptItem, { kind: "tool" }>;
type AgentMessage = AgentSession["messages"][number];
type ToolResultMessage = Extract<AgentMessage, { role: "toolResult" }>;
type NestedCall = NonNullable<ToolResultMessage["nestedCalls"]>["calls"][number];

interface Entry {
	log: SubagentLog;
	stream: Stream<"subagent">;
	/** The id `task_stop` stops it by, for an agent that runs in the background. */
	taskId: string | null;
}

// A subagent's view keeps its latest calls, as many as a session file records.
const CALL_LIMIT = 256;

/** The logs of one session's subagents, by their `agent` call's id. */
export class SubagentLogs {
	private readonly sessionId: string;
	private readonly cwd: string;
	private readonly entries = new Map<string, Entry>();

	constructor(sessionId: string, cwd: string) {
		this.sessionId = sessionId;
		this.cwd = cwd;
	}

	/** The stream of one subagent's log. */
	stream(agentId: string): Stream<"subagent"> | undefined {
		return this.entries.get(agentId)?.stream;
	}

	/** The id a background subagent is stopped by, or undefined when it does not run in the background. */
	taskId(agentId: string): string | undefined {
		return this.entries.get(agentId)?.taskId ?? undefined;
	}

	/** Reads the subagents of a branch (root first): when the session opens, and after the SDK reloaded it. */
	read(branch: readonly SessionEntry[]): void {
		const results = new Map<string, ToolResultMessage>();
		for (const entry of branch) {
			if (entry.type === "message" && entry.message.role === "toolResult") {
				results.set(entry.message.toolCallId, entry.message);
			}
		}
		const seen = new Set<string>();
		for (const entry of branch) {
			if (entry.type !== "message" || entry.message.role !== "assistant") continue;
			for (const block of entry.message.content) {
				if (block.type !== "toolCall" || block.name !== AGENT_TOOL_NAME) continue;
				const result = results.get(block.id);
				const records = result?.nestedCalls?.calls ?? [];
				const details = result?.details;
				const background = stringField(details, "status") === "background";
				this.put(
					block.id,
					{
						task: taskOf(block.arguments),
						calls: this.recorded(records, block.id, result?.timestamp ?? entry.message.timestamp),
						answer: result && !background ? contentText(result) : null,
					},
					background ? (stringField(details, "taskId") ?? null) : null,
				);
				seen.add(block.id);
				// Subagents the subagent started have their calls in the same record, one level down.
				for (const record of records) {
					if (record.name !== AGENT_TOOL_NAME) continue;
					const calls = this.recorded(records, record.id, result?.timestamp ?? entry.message.timestamp);
					this.put(record.id, { task: taskOf(record.arguments), calls, answer: null }, null);
					seen.add(record.id);
				}
			}
		}
		for (const id of [...this.entries.keys()]) if (!seen.has(id)) this.entries.delete(id);
	}

	/** Follows one SDK event; most change nothing here. */
	map(event: AgentSessionEvent): void {
		switch (event.type) {
			case "tool_execution_start": {
				if (event.toolName === AGENT_TOOL_NAME && !this.entries.has(event.toolCallId)) {
					this.put(event.toolCallId, { task: taskOf(event.args), calls: [], answer: null }, null);
				}
				const parent = this.parentOf(event.parentToolCallId);
				if (!parent) return;
				this.call(parent, {
					kind: "tool",
					id: event.toolCallId,
					step: startStep(event.toolName, event.args, this.cwd),
					status: "running",
					output: "",
					cut: null,
					images: [],
					approval: null,
					startedAt: Date.now(),
					durationMs: null,
				});
				return;
			}
			case "tool_execution_update": {
				const parent = this.parentOf(event.parentToolCallId);
				const current = parent?.log.calls.find((call) => call.id === event.toolCallId);
				if (parent && current) {
					const text = contentText(event.partialResult);
					this.call(parent, { ...current, output: tail(text), cut: nestedCut(event.partialResult, text) });
				}
				return;
			}
			case "tool_execution_end":
				this.end(event);
				return;
		}
	}

	private parentOf(parentToolCallId: string | undefined): Entry | undefined {
		return parentToolCallId === undefined ? undefined : this.entries.get(parentToolCallId);
	}

	private end(event: Extract<AgentSessionEvent, { type: "tool_execution_end" }>): void {
		const parent = this.parentOf(event.parentToolCallId);
		const current = parent?.log.calls.find((call) => call.id === event.toolCallId);
		if (parent && current) {
			const text = contentText(event.result);
			const output = tail(text);
			this.call(parent, {
				...current,
				step: endStep(current.step, field(event.result, "details"), output),
				status: event.isError ? "failed" : "done",
				output,
				cut: nestedCut(event.result, text),
				durationMs: Date.now() - current.startedAt,
			});
		}
		// The agent call itself returned: with its answer, or at once for an agent that goes on in the background.
		const agent = this.entries.get(event.toolCallId);
		if (!agent) return;
		const details = field(event.result, "details");
		if (stringField(details, "status") === "background") {
			agent.taskId = stringField(details, "taskId") ?? null;
			return;
		}
		const text = contentText(event.result);
		agent.log = { ...agent.log, answer: text };
		agent.stream.publish({ kind: "answer", text });
	}

	private call(entry: Entry, item: ToolItem): void {
		const known = entry.log.calls.some((call) => call.id === item.id);
		const calls = known
			? entry.log.calls.map((call) => (call.id === item.id ? item : call))
			: [...entry.log.calls, item].slice(-CALL_LIMIT);
		entry.log = { ...entry.log, calls };
		entry.stream.publish({ kind: "call", item });
	}

	// A log read again keeps its stream, so a window that shows it gets the new log.
	private put(id: string, log: SubagentLog, taskId: string | null): void {
		const existing = this.entries.get(id);
		if (existing) {
			existing.log = log;
			existing.taskId = taskId;
			existing.stream.publish({ kind: "reset", log });
			return;
		}
		const entry: Entry = {
			log,
			taskId,
			stream: new Stream("subagent", itemKey(this.sessionId, id), () => entry.log),
		};
		this.entries.set(id, entry);
	}

	// The calls a record lists directly under `parentId`, as steps without output; a call that had not finished
	// when its caller did was cut off.
	private recorded(records: readonly NestedCall[], parentId: string, endedAt: number): ToolItem[] {
		const prefix = `${parentId}/`;
		return records
			.filter((record) => record.id.startsWith(prefix) && !record.id.slice(prefix.length).includes("/"))
			.map((record) => ({
				kind: "tool",
				id: record.id,
				step: endStep(startStep(record.name, record.arguments, this.cwd), undefined, record.error ?? ""),
				status: record.status === "ok" ? "done" : "failed",
				output: record.error ?? "",
				cut: null,
				images: [],
				approval: null,
				startedAt: endedAt - (record.durationMs ?? 0),
				durationMs: record.durationMs ?? null,
			}));
	}
}

// What a nested call's row leaves out of its output. Its whole output opens only from the session's own steps,
// which main finds by their ids.
function nestedCut(result: unknown, text: string): OutputCut | null {
	const cut = outputCut(field(result, "details"), text);
	return cut && (cut.tool || cut.characters > 0) ? { ...cut, full: false } : null;
}

// The task an `agent` call gave (trust boundary: tool arguments come from the model).
function taskOf(args: unknown): string {
	return stringField(args, "prompt") ?? "";
}
