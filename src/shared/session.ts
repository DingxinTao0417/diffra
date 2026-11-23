// What a window shows of a session: its transcript items, run state, queue, model and thinking level, the
// decisions it waits for and its approval mode. Main keeps the snapshot a window starts from; main and
// renderer apply the same events with the same reducer.
import type { ApprovalMode, ApprovalState, Decision, Question, QuestionAnswer } from "./decisions.ts";
import type { ModelSummary, ThinkingLevel } from "./models.ts";

/** Where a tool call stands. */
export type ToolStatus = "running" | "done" | "failed";

export type NoticeLevel = "info" | "warning" | "error";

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

/**
 * One row of the transcript. Assistant thinking is not shown at the Normal detail level. The agent's
 * questions and plans are cards of their own, keyed by their tool call; a failed call is a tool row.
 */
export type TranscriptItem =
	| { kind: "user"; id: string; text: string; images: number }
	| { kind: "text"; id: string; text: string }
	| { kind: "tool"; id: string; name: string; summary: string; status: ToolStatus; output: string }
	| { kind: "questions"; id: string; questions: Question[]; status: QuestionsStatus }
	| { kind: "plan"; id: string; plan: string; status: PlanStatus }
	| { kind: "notice"; id: string; level: NoticeLevel; text: string };

export interface SessionQueue {
	steering: string[];
	followUp: string[];
}

export interface SessionSnapshot {
	items: TranscriptItem[];
	running: boolean;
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
 * A change to a session's snapshot. `reset` replaces it, after the SDK replaced the session in place;
 * `moved` says the runtime now runs another session, which has its own stream.
 */
export type SessionEvent =
	| { kind: "item_added"; item: TranscriptItem }
	| { kind: "item_changed"; item: TranscriptItem }
	| { kind: "text_delta"; id: string; delta: string }
	| { kind: "run"; running: boolean }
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
					item.id === event.id && item.kind === "text" ? { ...item, text: item.text + event.delta } : item,
				),
			};
		case "run":
			return { ...snapshot, running: event.running };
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
