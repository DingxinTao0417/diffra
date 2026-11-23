// What the app shell knows about the open sessions besides their windows: the tray menu (menu bar extra on macOS)
// with what waits, what runs and what quitting stops, and the question before quitting while something goes on.
import type { GoalStatus } from "./goal.ts";
import type { SessionState } from "./ipc.ts";

/** An open session as the tray and the quit question see it. */
export interface SessionActivity {
	id: string;
	title: string | null;
	state: SessionState;
	/** The goal's status, or null without a goal. */
	goal: GoalStatus | null;
	/** A loop was scheduled in the session this app run and not cleared. */
	loops: boolean;
}

/** One row of the tray menu, in its order; the main process gives each its label and action. */
export type TrayEntry =
	| { kind: "waiting-header" }
	/** A session that waits for an approval or for answers; clicking it opens the session at the request. */
	| { kind: "waiting"; sessionId: string; title: string | null; what: "approval" | "question" }
	| { kind: "running"; count: number }
	| { kind: "new-session" }
	| { kind: "open" }
	/** Pauses the goals that work (`/goal pause`); disabled when none does. */
	| { kind: "pause-goals"; goals: number }
	/** Loops keep running: the cron extension offers hosts no pause yet (C44). */
	| { kind: "loops-note" }
	| { kind: "quit"; stops: number };

/** Whether a goal with this status works now: it runs turns or its checker runs. */
export function goalWorks(status: GoalStatus | null): boolean {
	return status === "active" || status === "checking";
}

/** A session in the middle of a run: running, or waiting for the user inside it. */
export function runs(activity: SessionActivity): boolean {
	return activity.state === "running" || activity.state === "waiting" || activity.state === "question";
}

/** The tray menu for the open sessions: what waits first, then what runs, the app's actions and Quit. */
export function trayEntries(sessions: readonly SessionActivity[]): TrayEntry[] {
	const waiting = sessions.flatMap((session): TrayEntry[] =>
		session.state === "waiting" || session.state === "question"
			? [
					{
						kind: "waiting",
						sessionId: session.id,
						title: session.title,
						what: session.state === "question" ? "question" : "approval",
					},
				]
			: [],
	);
	const running = sessions.filter(runs).length;
	return [
		...(waiting.length > 0 ? [{ kind: "waiting-header" } as const, ...waiting] : []),
		...(running > 0 ? [{ kind: "running", count: running } as const] : []),
		{ kind: "new-session" },
		{ kind: "open" },
		{ kind: "pause-goals", goals: sessions.filter((session) => goalWorks(session.goal)).length },
		...(sessions.some((session) => session.loops) ? [{ kind: "loops-note" } as const] : []),
		{ kind: "quit", stops: running },
	];
}

/** What quitting stops, by session title: runs, goals at work, and loops (which do not come back). */
export interface QuitQuestion {
	running: Array<string | null>;
	goals: Array<string | null>;
	loops: Array<string | null>;
}

/** The question to ask before quitting, or null when nothing goes on and the app quits at once. */
export function quitQuestion(sessions: readonly SessionActivity[]): QuitQuestion | null {
	const titles = (keep: (session: SessionActivity) => boolean) =>
		sessions.filter(keep).map((session) => session.title);
	const question = {
		running: titles(runs),
		goals: titles((session) => goalWorks(session.goal)),
		loops: titles((session) => session.loops),
	};
	return question.running.length + question.goals.length + question.loops.length > 0 ? question : null;
}
