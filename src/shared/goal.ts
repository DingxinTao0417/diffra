// A session's goal as the goal bar and the overview card show it. The goals extension tells hosts only its status
// line (docs/goals.md: `◎ goal active`, `○ goal checking`, `! goal paused`, `✕ goal blocked` or `! goal usage limited`,
// then the tokens spent and the active time), so the state and meters come from that line; the objective is known
// when this app run set it (C20). The line goes away when the goal is cleared or complete: after `checking`, a goal
// the user did not clear is complete, since only the checker's acceptance ends a goal that way.

/** Where a goal stands. */
export type GoalStatus = "active" | "checking" | "paused" | "blocked" | "usage-limited" | "complete";

/** The session's goal: none, or one with its status, its meters ("2.1m/30.0m · 23m") and its objective when known. */
export type GoalState =
	| { kind: "none" }
	| { kind: "goal"; status: GoalStatus; meters: string; objective: string | null };

export const NO_GOAL: GoalState = { kind: "none" };

// The status line's labels, as the goals extension writes them.
const LABELS: Array<[string, Exclude<GoalStatus, "complete">]> = [
	["◎ goal active", "active"],
	["○ goal checking", "checking"],
	["! goal paused", "paused"],
	["✕ goal blocked", "blocked"],
	["! goal usage limited", "usage-limited"],
];

/**
 * The goal after its status line changed to `line` (null when the extension removed it). An unknown line leaves no
 * goal: the bar shows only what it understands, and the overview card still shows the line itself.
 */
export function goalFromStatus(line: string | null, previous: GoalState, objective: string | null): GoalState {
	if (line === null) {
		return previous.kind === "goal" && previous.status === "checking"
			? { kind: "goal", status: "complete", meters: "", objective: previous.objective }
			: NO_GOAL;
	}
	const known = LABELS.find(([label]) => line === label || line.startsWith(`${label} · `));
	if (!known) return NO_GOAL;
	const [label, status] = known;
	return { kind: "goal", status, meters: line.slice(label.length).replace(/^ · /, ""), objective };
}

/** A `/goal` command as the goals extension reads it (docs/goals.md, Commands). */
export type GoalCommand =
	| { kind: "status" }
	| { kind: "set"; objective: string }
	| { kind: "edit"; objective: string }
	| { kind: "pause" }
	| { kind: "resume" }
	| { kind: "clear" };

const CLEAR_WORDS = new Set(["clear", "stop", "off", "reset", "none", "cancel"]);

/**
 * Reads a message the way the goals extension reads `/goal`: a keyword alone is a command, any other text an
 * objective to set, and line breaks in an objective become spaces. Null for a message that is no `/goal` command,
 * or one the extension refuses (`/goal edit` without an objective).
 */
export function readGoalCommand(message: string): GoalCommand | null {
	const match = /^\/goal(?:\s+([\s\S]*))?$/.exec(message.trim());
	if (!match) return null;
	const text = (match[1] ?? "").trim();
	if (text === "") return { kind: "status" };
	const first = text.split(/\s/, 1)[0] ?? "";
	const word = first.toLowerCase();
	const rest = oneLine(text.slice(first.length).trim());
	if (word === "set" || word === "edit") return rest === "" ? null : { kind: word, objective: rest };
	if (rest === "") {
		if (word === "pause") return { kind: "pause" };
		if (word === "resume") return { kind: "resume" };
		if (CLEAR_WORDS.has(word)) return { kind: "clear" };
	}
	return { kind: "set", objective: oneLine(text) };
}

/** The `/goal` message that runs a command. */
export function goalMessage(command: GoalCommand): string {
	switch (command.kind) {
		case "status":
			return "/goal";
		case "set":
		case "edit":
			return `/goal ${command.kind} ${oneLine(command.objective)}`;
		case "pause":
		case "resume":
		case "clear":
			return `/goal ${command.kind}`;
	}
}

/** The goal budgets new goals get from the settings (`goals.*`); null is no limit. */
export interface GoalBudgets {
	tokens: number | null;
	turns: number | null;
	minutes: number | null;
}

/** The documented default when `goals.tokenBudget` is not set (docs/goals.md, Budgets). */
export const DEFAULT_GOAL_TOKENS = 30_000_000;

/**
 * The budgets the settings give new goals: a number in range is that budget, -1 none, and an unset token budget
 * the default. A value out of range makes `/goal` refuse to start, so it shows as it is.
 */
export function goalBudgets(settings: { tokenBudget?: number; maxTurns?: number; maxActiveMinutes?: number }) {
	const limit = (value: number | undefined, fallback: number | null) =>
		value === undefined ? fallback : value === -1 ? null : value;
	return {
		tokens: limit(settings.tokenBudget, DEFAULT_GOAL_TOKENS),
		turns: limit(settings.maxTurns, null),
		minutes: limit(settings.maxActiveMinutes, null),
	} satisfies GoalBudgets;
}

/** Tokens as the goals extension writes them: 950, 12.5k, 30.0m. */
export function goalTokens(count: number): string {
	if (count < 1000) return String(count);
	if (count < 1_000_000) return `${(count / 1000).toFixed(1)}k`;
	return `${(count / 1_000_000).toFixed(1)}m`;
}

function oneLine(text: string): string {
	return text.replace(/\s*\r?\n\s*/g, " ");
}
