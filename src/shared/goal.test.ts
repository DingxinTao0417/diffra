import { describe, expect, it } from "vitest";
import { type GoalState, goalBudgets, goalFromStatus, goalMessage, NO_GOAL, readGoalCommand } from "./goal.ts";

describe("goalFromStatus", () => {
	it("reads each status line of the goals extension, with its meters", () => {
		expect(goalFromStatus("◎ goal active", NO_GOAL, null)).toEqual({
			kind: "goal",
			status: "active",
			meters: "",
			objective: null,
		});
		expect(goalFromStatus("◎ goal active · 2.1m/30.0m · 23m", NO_GOAL, "Ship it")).toEqual({
			kind: "goal",
			status: "active",
			meters: "2.1m/30.0m · 23m",
			objective: "Ship it",
		});
		const states = [
			"○ goal checking · 12.0k/30.0m · 4s",
			"! goal paused · 1.2k/30.0m",
			"✕ goal blocked · 3s",
			"! goal usage limited · 30.0m/30.0m · 1h 2m",
		].map((line) => goalFromStatus(line, NO_GOAL, null));
		expect(states.map((state) => (state.kind === "goal" ? state.status : state.kind))).toEqual([
			"checking",
			"paused",
			"blocked",
			"usage-limited",
		]);
	});

	it("is complete when the line goes away after checking, and none when it goes away otherwise", () => {
		const checking: GoalState = { kind: "goal", status: "checking", meters: "1s", objective: "Ship it" };
		expect(goalFromStatus(null, checking, null)).toEqual({
			kind: "goal",
			status: "complete",
			meters: "",
			objective: "Ship it",
		});
		const paused: GoalState = { kind: "goal", status: "paused", meters: "", objective: "Ship it" };
		expect(goalFromStatus(null, paused, "Ship it")).toEqual(NO_GOAL);
		expect(goalFromStatus(null, NO_GOAL, null)).toEqual(NO_GOAL);
	});

	it("shows no goal for a line it does not know", () => {
		expect(goalFromStatus("◆ goal sleeping", NO_GOAL, "Ship it")).toEqual(NO_GOAL);
		expect(goalFromStatus("◎ goal activated", NO_GOAL, null)).toEqual(NO_GOAL);
	});
});

describe("readGoalCommand", () => {
	it("reads keywords alone as commands and other text as an objective, as the goals extension does", () => {
		expect(readGoalCommand("/goal")).toEqual({ kind: "status" });
		expect(readGoalCommand("/goal pause")).toEqual({ kind: "pause" });
		expect(readGoalCommand("/goal RESUME")).toEqual({ kind: "resume" });
		expect(readGoalCommand("/goal off")).toEqual({ kind: "clear" });
		expect(readGoalCommand("/goal pause the world")).toEqual({ kind: "set", objective: "pause the world" });
		expect(readGoalCommand("/goal set make\n  tests pass")).toEqual({ kind: "set", objective: "make tests pass" });
		expect(readGoalCommand("/goal edit ship v2")).toEqual({ kind: "edit", objective: "ship v2" });
		expect(readGoalCommand("/goal edit")).toBeNull();
		expect(readGoalCommand("/goals")).toBeNull();
		expect(readGoalCommand("set a goal")).toBeNull();
	});

	it("writes the message each command runs as", () => {
		expect(goalMessage({ kind: "set", objective: "make\ntests pass" })).toBe("/goal set make tests pass");
		expect(goalMessage({ kind: "edit", objective: "ship v2" })).toBe("/goal edit ship v2");
		expect(goalMessage({ kind: "clear" })).toBe("/goal clear");
		expect(readGoalCommand(goalMessage({ kind: "set", objective: "pause" }))).toEqual({
			kind: "set",
			objective: "pause",
		});
	});
});

describe("goalBudgets", () => {
	it("gives the documented default tokens, -1 as no limit, and values as they are", () => {
		expect(goalBudgets({})).toEqual({ tokens: 30_000_000, turns: null, minutes: null });
		expect(goalBudgets({ tokenBudget: -1, maxTurns: 50, maxActiveMinutes: 60 })).toEqual({
			tokens: null,
			turns: 50,
			minutes: 60,
		});
	});
});
