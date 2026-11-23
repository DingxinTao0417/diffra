import { afterEach, describe, expect, it, vi } from "vitest";
import {
	canStartLoop,
	loopCadence,
	loopMaxAgeDays,
	loopMessage,
	nextRun,
	readLoopCommand,
	startSpread,
} from "./loops.ts";

describe("loopMessage", () => {
	it("writes the /loop command of each schedule", () => {
		expect(loopMessage(" check CI ", { kind: "every", count: 7, unit: "minutes" })).toBe("/loop 7m check CI");
		expect(loopMessage("", { kind: "every", count: 2, unit: "hours" })).toBe("/loop 2h");
		expect(loopMessage("check the deploy", { kind: "self-paced" })).toBe("/loop check the deploy");
		expect(loopMessage("ignored", { kind: "autonomous" })).toBe("/loop");
		expect(readLoopCommand("/loop 7m check CI")).toEqual({ kind: "schedule" });
		expect(readLoopCommand("/loop list")).toEqual({ kind: "list" });
		expect(readLoopCommand("/loop clear")).toEqual({ kind: "clear" });
		expect(readLoopCommand("/loops")).toBeNull();
	});

	it("needs a prompt to let Diffra pick, and an interval of at least 1", () => {
		expect(canStartLoop(" ", { kind: "self-paced" })).toBe(false);
		expect(canStartLoop("", { kind: "every", count: 0, unit: "minutes" })).toBe(false);
		expect(canStartLoop("", { kind: "every", count: 1.5, unit: "minutes" })).toBe(false);
		expect(canStartLoop("", { kind: "autonomous" })).toBe(true);
	});
});

describe("loopCadence", () => {
	it("rounds intervals to ones that repeat evenly, as the cron extension does", () => {
		expect(loopCadence(5, "minutes")).toEqual({
			kind: "valid",
			cadence: { unit: "minute", step: 5, cron: "*/5 * * * *" },
			rounded: null,
			monthly: false,
		});
		expect(loopCadence(7, "minutes")).toMatchObject({
			cadence: { cron: "*/6 * * * *" },
			rounded: { asked: "7m", used: "6m" },
		});
		expect(loopCadence(90, "minutes")).toMatchObject({ cadence: { cron: "0 */2 * * *" }, rounded: { used: "2h" } });
		expect(loopCadence(4, "hours")).toMatchObject({ cadence: { cron: "0 */4 * * *" }, rounded: null });
		expect(loopCadence(20, "hours")).toMatchObject({ cadence: { cron: "0 0 * * *" }, rounded: { used: "1d" } });
		expect(loopCadence(1, "days")).toMatchObject({ cadence: { cron: "0 0 * * *" }, rounded: null, monthly: false });
		expect(loopCadence(3, "days")).toMatchObject({ cadence: { cron: "0 0 */3 * *" }, monthly: true });
		expect(loopCadence(31, "days")).toEqual({ kind: "too-long", days: 31 });
	});
});

describe("loopMaxAgeDays", () => {
	it("takes the variable, then the setting, then 7 days; 0 never expires", () => {
		expect(loopMaxAgeDays(undefined, undefined)).toBe(7);
		expect(loopMaxAgeDays(undefined, 3)).toBe(3);
		expect(loopMaxAgeDays("2", 3)).toBe(2);
		expect(loopMaxAgeDays("0", 3)).toBe(0);
		expect(loopMaxAgeDays("soon", -1)).toBe(7);
	});
});

describe("nextRun", () => {
	// Times are read through the clock of the time zone TZ names; the tests pick zones with daylight saving time.
	afterEach(() => {
		vi.unstubAllEnvs();
	});
	const cadence = (count: number, unit: "minutes" | "hours" | "days") => {
		const made = loopCadence(count, unit);
		if (made.kind !== "valid") throw new Error("invalid");
		return made.cadence;
	};
	const at = (iso: string) => new Date(iso).getTime();

	it("comes at the next slot after the current minute, never in it", () => {
		vi.stubEnv("TZ", "Asia/Shanghai");
		expect(nextRun(cadence(6, "minutes"), at("2026-11-23T10:47:30+08:00"))).toBe(at("2026-11-23T10:48:00+08:00"));
		expect(nextRun(cadence(6, "minutes"), at("2026-11-23T10:48:00+08:00"))).toBe(at("2026-11-23T10:54:00+08:00"));
		expect(nextRun(cadence(4, "hours"), at("2026-11-23T10:47:30+08:00"))).toBe(at("2026-11-23T12:00:00+08:00"));
		expect(nextRun(cadence(1, "days"), at("2026-11-23T10:47:30+08:00"))).toBe(at("2026-11-24T00:00:00+08:00"));
		expect(nextRun(cadence(10, "days"), at("2026-11-23T10:47:30+08:00"))).toBe(at("2026-12-01T00:00:00+08:00"));
	});

	it("skips a wall time daylight saving time leaves out, and comes twice in an hour it repeats", () => {
		vi.stubEnv("TZ", "America/New_York");
		// 2026-03-08: 02:00 becomes 03:00, so the 02:00 slot of every 2 hours does not come that day.
		expect(nextRun(cadence(2, "hours"), at("2026-03-08T00:30:00-05:00"))).toBe(at("2026-03-08T04:00:00-04:00"));
		// 2026-11-01: 01:00 to 02:00 happens twice, and every 30 minutes comes in both.
		const first = nextRun(cadence(30, "minutes"), at("2026-11-01T01:40:00-04:00"));
		expect(first).toBe(at("2026-11-01T01:00:00-05:00"));
	});

	it("starts recurring jobs up to a tenth of their period late, at most 15 minutes", () => {
		expect(startSpread(cadence(10, "minutes"))).toBe(60_000);
		expect(startSpread(cadence(4, "hours"))).toBe(15 * 60_000);
	});
});
