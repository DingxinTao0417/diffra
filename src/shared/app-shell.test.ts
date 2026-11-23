import { describe, expect, it } from "vitest";
import { goalWorks, quitQuestion, type SessionActivity, trayEntries } from "./app-shell.ts";

const idle = (id: string, title: string | null = id): SessionActivity => ({
	id,
	title,
	state: "idle",
	goal: null,
	loops: false,
});

describe("trayEntries", () => {
	it("offers the app's actions and a plain Quit when nothing goes on", () => {
		expect(trayEntries([])).toEqual([
			{ kind: "new-session" },
			{ kind: "open" },
			{ kind: "pause-goals", goals: 0 },
			{ kind: "quit", stops: 0 },
		]);
		expect(trayEntries([idle("a")])).toEqual(trayEntries([]));
	});

	it("lists what waits first, then how many run, and what Quit stops", () => {
		const entries = trayEntries([
			{ ...idle("a", "Desktop shell layout"), state: "waiting" },
			{ ...idle("b", "Release notes"), state: "question" },
			{ ...idle("c"), state: "running" },
			idle("d"),
			{ ...idle("e"), state: "failed" },
		]);
		expect(entries).toEqual([
			{ kind: "waiting-header" },
			{ kind: "waiting", sessionId: "a", title: "Desktop shell layout", what: "approval" },
			{ kind: "waiting", sessionId: "b", title: "Release notes", what: "question" },
			{ kind: "running", count: 3 },
			{ kind: "new-session" },
			{ kind: "open" },
			{ kind: "pause-goals", goals: 0 },
			{ kind: "quit", stops: 3 },
		]);
	});

	it("counts the goals at work for Pause goals and says that loops keep running", () => {
		const entries = trayEntries([
			{ ...idle("a"), goal: "active" },
			{ ...idle("b"), goal: "checking" },
			{ ...idle("c"), goal: "paused", loops: true },
		]);
		expect(entries).toContainEqual({ kind: "pause-goals", goals: 2 });
		expect(entries.map(({ kind }) => kind)).toEqual(["new-session", "open", "pause-goals", "loops-note", "quit"]);
	});
});

describe("goalWorks", () => {
	it("is true while a goal runs turns or its checker runs", () => {
		expect(goalWorks("active")).toBe(true);
		expect(goalWorks("checking")).toBe(true);
		for (const status of ["paused", "blocked", "usage-limited", "complete", null] as const) {
			expect(goalWorks(status)).toBe(false);
		}
	});
});

describe("quitQuestion", () => {
	it("asks nothing when no run, goal at work or loop goes on", () => {
		expect(quitQuestion([])).toBeNull();
		expect(quitQuestion([idle("a"), { ...idle("b"), goal: "paused" }, { ...idle("c"), state: "failed" }])).toBeNull();
	});

	it("names the sessions whose runs, goals and loops quitting stops", () => {
		expect(
			quitQuestion([
				{ ...idle("a", "Refactor"), state: "running" },
				{ ...idle("b", null), state: "waiting" },
				{ ...idle("c", "Goal work"), goal: "active" },
				{ ...idle("d", "Watch CI"), loops: true },
			]),
		).toEqual({ running: ["Refactor", null], goals: ["Goal work"], loops: ["Watch CI"] });
	});
});
