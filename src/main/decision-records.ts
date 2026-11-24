// What the user decided, kept in the session file so the conversation still says it when the session opens again:
// an approval's answer (allowed once, always, denied with a note, or unanswered until it closed by itself) and agent
// questions nobody answered before their countdown ended. They are custom entries of the desktop's own type, which
// the SDK keeps on the branch and leaves out of the model's context, and which the CLI does not show.
import { type Static, Type } from "typebox";
import { Compile } from "typebox/compile";
import type { Approval, ApprovalRecord } from "../shared/decisions.ts";
import type { DecisionAnswer } from "../shared/ipc.ts";

/** The custom entry type of a decision record. */
export const DECISION_ENTRY = "diffra-desktop.decision";

const RecordSchema = Type.Object({
	subject: Type.String(),
	answer: Type.Union([
		Type.Object({ kind: Type.Literal("once") }),
		Type.Object({ kind: Type.Literal("always") }),
		Type.Object({ kind: Type.Literal("deny"), note: Type.Union([Type.String(), Type.Null()]) }),
		Type.Object({ kind: Type.Literal("timed-out"), seconds: Type.Number() }),
	]),
});

/**
 * A record's data: an approval of a tool call (by its id), one of the sandbox (which names no call), or questions
 * answered with their recommended options after `seconds` without an answer.
 */
const DecisionData = Type.Union([
	Type.Object({ kind: Type.Literal("approval"), callId: Type.String(), record: RecordSchema }),
	Type.Object({ kind: Type.Literal("sandbox"), record: RecordSchema }),
	Type.Object({ kind: Type.Literal("questions"), callId: Type.String(), seconds: Type.Number() }),
]);
export type DecisionData = Static<typeof DecisionData>;
const checkData = Compile(DecisionData);

/** A record read from a session file entry's data; undefined for data that is not one (trust boundary: the file). */
export function readDecision(data: unknown): DecisionData | undefined {
	return checkData.Check(data) ? data : undefined;
}

// A command's first line names it, up to this many characters.
const SUBJECT_LIMIT = 120;

/**
 * The record of an answered approval; `answer` is null when nobody answered before it closed by itself after
 * `seconds`. Esc answers as Deny without a note.
 */
export function approvalRecord(approval: Approval, answer: DecisionAnswer | null, seconds: number): ApprovalRecord {
	const given: ApprovalRecord["answer"] =
		answer === null
			? { kind: "timed-out", seconds }
			: answer.kind === "approval" && answer.answer.kind !== "deny"
				? { kind: answer.answer.kind }
				: {
						kind: "deny",
						note:
							answer.kind === "approval" && answer.answer.kind === "deny"
								? answer.answer.feedback?.trim() || null
								: null,
					};
	return { subject: approvalSubject(approval), answer: given };
}

function approvalSubject(approval: Approval): string {
	if (approval.kind === "sandbox") {
		return approval.action.kind === "command" ? firstLine(approval.action.command) : approval.action.path;
	}
	switch (approval.subject.kind) {
		case "command":
			return firstLine(approval.subject.command);
		case "edit":
			return approval.subject.path;
		case "tool":
			return approval.toolName;
	}
}

function firstLine(text: string): string {
	const line = text.trim().split("\n")[0] ?? "";
	return line.length > SUBJECT_LIMIT ? `${line.slice(0, SUBJECT_LIMIT)}…` : line;
}
