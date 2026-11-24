// What a session waits for the user to decide at the composer: approvals, the agent's questions, plan
// approvals, the sites Diffra's browser tools want to open, and extension dialogs, as windows show them. Main
// keeps the open ones in the session snapshot, one queue per session, and maps them to and from the SDK's
// requests and answers.
import type { DiffLines } from "./diff.ts";
import type { StringKey } from "./strings.ts";

/** The SDK's approval modes: read-only planning, ask, allow edits, a classifier decides, allow everything. */
export const APPROVAL_MODES = ["plan", "default", "auto-edit", "auto", "yolo"] as const;
export type ApprovalMode = (typeof APPROVAL_MODES)[number];

/** The tiers the composer offers, in the order Shift Tab cycles them (plan mode comes before them). */
export const APPROVAL_TIERS = ["default", "auto", "yolo"] as const;
export type ApprovalTier = (typeof APPROVAL_TIERS)[number];

/** What the new-session page picked for a session: a tier (null keeps the default mode), and plan mode on top. */
export interface StartApproval {
	tier: ApprovalTier | null;
	plan: boolean;
}

/** A session's approval mode, the mode plan mode returns to, and whether Full access may be chosen. */
export interface ApprovalState {
	mode: ApprovalMode;
	prePlanMode: ApprovalMode | null;
	/** Full access is for trusted projects only. */
	trusted: boolean;
}

/** What a tool call works on: a shell command, an edit with its diff, or another tool and its arguments. */
export type ApprovalSubject =
	| { kind: "command"; command: string }
	| { kind: "edit"; path: string; diff: DiffLines | null }
	| { kind: "tool"; input: string };

/** Why a tool call needs the user: the mode asks, plan mode can't tell, auto mode gave up, or a hook asks. */
export type ApprovalCause =
	| { kind: "mode" }
	| { kind: "plan-mode" }
	| { kind: "auto-blocked"; reason: string }
	| { kind: "auto-unavailable" }
	| { kind: "hook"; reason: string | null };

/** What "always" allows for the rest of the session. */
export type ApprovalRemember = { kind: "tool"; name: string } | { kind: "shell"; roots: string[] } | { kind: "edits" };

/** An action the sandbox denied, which the user may allow once without it. */
export type SandboxAction = { kind: "command"; command: string } | { kind: "write"; path: string; reason: string };

export type Approval =
	| {
			kind: "tool-call";
			toolName: string;
			subject: ApprovalSubject;
			cause: ApprovalCause;
			/** Null when the request offers only once and no. */
			remember: ApprovalRemember | null;
	  }
	| { kind: "sandbox"; action: SandboxAction };

/**
 * What the user decided about a tool call's approval, for the quiet line under the call: what was asked (a command's
 * first line, an edit's path, a tool's name) and the answer, or that nobody answered before it closed by itself.
 */
export interface ApprovalRecord {
	subject: string;
	answer:
		| { kind: "once" }
		| { kind: "always" }
		| { kind: "deny"; note: string | null }
		| { kind: "timed-out"; seconds: number };
}

/** The line an approval record reads as: "Allowed once: npm test", "Denied: rm -rf build · note: keep the cache". */
export function approvalLine(
	record: ApprovalRecord,
	t: (key: StringKey, values?: Record<string, string>) => string,
): string {
	const subject = record.subject;
	switch (record.answer.kind) {
		case "once":
			return t("approval.record.once", { subject });
		case "always":
			return t("approval.record.always", { subject });
		case "deny":
			return record.answer.note
				? t("approval.record.deniedNote", { subject, note: record.answer.note })
				: t("approval.record.denied", { subject });
		case "timed-out":
			return t("approval.record.timedOut", { subject, seconds: String(record.answer.seconds) });
	}
}

export interface QuestionOption {
	label: string;
	description: string | null;
}

/** One of the agent's questions; the user may also answer in their own words or have no preference. */
export interface Question {
	question: string;
	/** A short label, such as "Auth method". */
	header: string;
	options: QuestionOption[];
	multiSelect: boolean;
	/** Index of the option the agent recommends. */
	recommended: number | null;
}

export type QuestionAnswer =
	| { kind: "options"; labels: string[] }
	| { kind: "text"; text: string }
	| { kind: "no-preference" };

/** What a decision asks. */
export type DecisionRequest =
	| { kind: "approval"; approval: Approval }
	| { kind: "questions"; questions: Question[] }
	| {
			kind: "plan";
			toolCallId: string;
			plan: string;
			/** The plan as a file in the project's `.diffra/plans/`; edits to it before approving reach the agent. */
			planFile: string | null;
			/** The mode before plan mode. */
			previousMode: ApprovalMode;
			canRunAsGoal: boolean;
	  }
	/** Diffra wants to open a page of a site the workspace has not allowed; `site` is what "Always" allows. */
	| { kind: "site"; url: string; site: string }
	| { kind: "select"; title: string; options: string[] }
	| { kind: "confirm"; title: string; message: string }
	| { kind: "input"; title: string; placeholder: string | null }
	| { kind: "editor"; title: string; text: string };

/** An open decision; `closesAt` (milliseconds since the epoch) is set when it closes by itself. */
export type Decision = DecisionRequest & { id: string; closesAt: number | null };
