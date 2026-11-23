// What a window shows of a session: its transcript items, run state, queue, model and thinking level, the
// decisions it waits for, its approval mode and what it is busy with besides runs (compacting, retrying).
// Main keeps the snapshot a window starts from; main and renderer apply the same events with the same reducer.
import type { ApprovalMode, ApprovalState, Decision, Question, QuestionAnswer } from "./decisions.ts";
import type { DiffLines } from "./diff.ts";
import type { ModelSummary, ThinkingLevel } from "./models.ts";

/** Where a tool call stands. */
export type ToolStatus = "running" | "done" | "failed";

/** A system line's mark: a dot in the color of how something went. */
export type NoticeLevel = "info" | "success" | "warning" | "error";

/** Where the agent's questions stand: waiting for the user, answered, or dismissed without answers. */
export type QuestionsStatus =
	| { kind: "waiting" }
	| { kind: "answered"; answers: QuestionAnswer[] }
	| { kind: "dismissed" };

/** Where a plan stands: waiting for approval, approved to run in a mode (as a goal or not), or kept planning. */
export type PlanStatus =
	| { kind: "waiting" }
	| { kind: "approved"; mode: ApprovalMode; goal: boolean }
	| { kind: "kept" };

/** How a shell command ended, when its result says so. */
export type CommandOutcome = { kind: "exit"; code: number } | { kind: "timed-out"; seconds: number };

/** The lines an edit added and removed, and the start of its diff. */
export interface EditDiff {
	added: number;
	removed: number;
	diff: DiffLines;
}

/**
 * What a tool call works on, as its step row names it ("Read sdk.ts:1-120", "Command npm test"). Main reads
 * it from the call's arguments and result; paths inside the session's folder are relative to it. Tools the
 * desktop has no step for are `other`, with their name.
 */
export type ToolStep =
	| { kind: "read"; path: string; lines: string | null }
	| { kind: "skill"; name: string }
	| { kind: "write"; path: string }
	| { kind: "edit"; path: string; change: EditDiff | null }
	| { kind: "command"; shell: "bash" | "powershell"; command: string; outcome: CommandOutcome | null }
	| { kind: "search"; pattern: string }
	| { kind: "find"; pattern: string }
	| { kind: "list"; path: string }
	| { kind: "fetch"; url: string }
	| { kind: "web-search"; query: string }
	| { kind: "mcp"; server: string; tool: string; input: string }
	| { kind: "script"; summary: string }
	| { kind: "tasks"; inProgress: number; pending: number; done: number }
	| { kind: "code"; operation: string; subject: string }
	| { kind: "other"; name: string; summary: string };

/** Where a subagent stands; `background` runs on after its call returned. */
export type AgentStatus = "running" | "background" | "done" | "failed" | "cancelled";

/** One of a running subagent's latest tool calls. */
export interface AgentCall {
	name: string;
	summary: string;
	status: ToolStatus;
}

/** A file one turn changed; the path is relative to the session's folder when it is inside it. */
export interface TurnFile {
	path: string;
	kind: "added" | "modified" | "deleted";
	/** Both 0 for binary files and files over 1 MiB. */
	additions: number;
	deletions: number;
	/** False when the file was too large to snapshot. */
	undoable: boolean;
}

/**
 * One row of the transcript. Thinking shows as much as the transcript detail setting says. The agent's
 * questions and plans are cards of their own, keyed by their tool call; a failed call is a tool row.
 * `turn_files` closes a turn that edited files, `actions` the reply a run ended with (copy, fork from here).
 */
export type TranscriptItem =
	/** `files` names the files attached to it; `skill` the skill it invoked, with `text` as the skill's arguments. */
	| { kind: "user"; id: string; text: string; images: number; files: string[]; skill: string | null }
	| { kind: "text"; id: string; text: string }
	/** `durationMs` is known for thinking that streamed in this app run. */
	| { kind: "thinking"; id: string; text: string; durationMs: number | null }
	| {
			kind: "tool";
			id: string;
			step: ToolStep;
			status: ToolStatus;
			output: string;
			/** Milliseconds since the epoch. */
			startedAt: number;
			durationMs: number | null;
	  }
	| {
			kind: "agent";
			id: string;
			agentType: string;
			description: string;
			status: AgentStatus;
			calls: AgentCall[];
			startedAt: number;
			durationMs: number | null;
	  }
	| { kind: "questions"; id: string; questions: Question[]; status: QuestionsStatus }
	| { kind: "plan"; id: string; plan: string; status: PlanStatus }
	| { kind: "turn_files"; id: string; turnId: string; files: TurnFile[]; undone: boolean }
	/** The session entry of the reply, which "fork from here" forks at, and when it was written. */
	| { kind: "actions"; id: string; entryId: string; at: number }
	| { kind: "summary"; id: string; source: "compaction" | "branch"; text: string; tokensBefore: number | null }
	/** A message an extension added to the conversation for the user to see. */
	| { kind: "custom"; id: string; customType: string; text: string }
	| { kind: "notice"; id: string; level: NoticeLevel; text: string };

export interface SessionQueue {
	steering: string[];
	followUp: string[];
}

/** What a session does besides runs: compacting its context, or waiting to retry a failed request. */
export type SessionActivity =
	| { kind: "idle" }
	| { kind: "compacting" }
	/** `at` is when the next attempt starts, in milliseconds since the epoch. */
	| { kind: "retrying"; attempt: number; maxAttempts: number; at: number; error: string };

export interface SessionSnapshot {
	items: TranscriptItem[];
	running: boolean;
	activity: SessionActivity;
	queue: SessionQueue;
	model: ModelSummary | null;
	thinking: ThinkingLevel;
	/** Open decisions, oldest first; the decision area shows the first. */
	decisions: Decision[];
	approval: ApprovalState;
	/** The session this one became (a new session or another file opened in its runtime); windows follow it. */
	movedTo: string | null;
}

/**
 * A change to a session's snapshot. `text_delta` streams into a text or thinking item. `reset` replaces the
 * snapshot, after the SDK replaced the session in place; `moved` says the runtime now runs another session,
 * which has its own stream.
 */
export type SessionEvent =
	| { kind: "item_added"; item: TranscriptItem }
	| { kind: "item_changed"; item: TranscriptItem }
	| { kind: "text_delta"; id: string; delta: string }
	| { kind: "run"; running: boolean }
	| { kind: "activity"; activity: SessionActivity }
	| { kind: "queue"; queue: SessionQueue }
	| { kind: "model"; model: ModelSummary | null; thinking: ThinkingLevel }
	| { kind: "decision_open"; decision: Decision }
	| { kind: "decision_closed"; id: string }
	| { kind: "approval"; approval: ApprovalState }
	| { kind: "reset"; snapshot: SessionSnapshot }
	| { kind: "moved"; sessionId: string };

/** Returns the snapshot after `event`; never changes the snapshot it is given. */
export function applySessionEvent(snapshot: SessionSnapshot, event: SessionEvent): SessionSnapshot {
	switch (event.kind) {
		case "item_added":
			return { ...snapshot, items: [...snapshot.items, event.item] };
		case "item_changed":
			return { ...snapshot, items: snapshot.items.map((item) => (item.id === event.item.id ? event.item : item)) };
		case "text_delta":
			return {
				...snapshot,
				items: snapshot.items.map((item) =>
					item.id === event.id && (item.kind === "text" || item.kind === "thinking")
						? { ...item, text: item.text + event.delta }
						: item,
				),
			};
		case "run":
			return { ...snapshot, running: event.running };
		case "activity":
			return { ...snapshot, activity: event.activity };
		case "queue":
			return { ...snapshot, queue: event.queue };
		case "model":
			return { ...snapshot, model: event.model, thinking: event.thinking };
		case "decision_open":
			return { ...snapshot, decisions: [...snapshot.decisions, event.decision] };
		case "decision_closed":
			return { ...snapshot, decisions: snapshot.decisions.filter((decision) => decision.id !== event.id) };
		case "approval":
			return { ...snapshot, approval: event.approval };
		case "reset":
			return event.snapshot;
		case "moved":
			return { ...snapshot, movedTo: event.sessionId };
	}
}
