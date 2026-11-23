// Loops as the New loop dialog makes them: the `/loop` command the cron extension runs, and what the dialog says
// about it beforehand. The extension turns an interval into a cron schedule that repeats evenly, rounding one that
// does not (docs/scheduled-tasks.md, Intervals); it exports no preview for hosts (C44), so this file repeats that
// table. Schedule times are wall-clock times of the system's time zone, read minute by minute as the extension
// reads them: a time that daylight saving time skips does not come that day, and one it repeats comes twice.

/** The units of New loop's interval. */
export const LOOP_UNITS = ["minutes", "hours", "days"] as const;
export type LoopUnit = (typeof LOOP_UNITS)[number];

/** How a new loop comes back: on an interval, when Diffra decides, or as an autonomous loop over the session's work. */
export type LoopSchedule =
	| { kind: "every"; count: number; unit: LoopUnit }
	| { kind: "self-paced" }
	| { kind: "autonomous" };

/**
 * Whether the session runs loops: the cron extension is off when a setting or `DIFFRA_DISABLE_CRON` turns it off, or
 * when it is not loaded. When on: how many days recurring loops live (0: they never expire), and whether one was
 * scheduled in the session this app run, which the extension does not tell hosts otherwise (C44).
 */
export type LoopsState =
	| { kind: "off"; reason: "setting" | "extension" }
	| { kind: "on"; maxAgeDays: number; scheduled: boolean };

/** The `/loop` message that starts a loop; an interval's loop without a prompt is autonomous on that interval. */
export function loopMessage(prompt: string, schedule: LoopSchedule): string {
	const text = prompt.trim();
	switch (schedule.kind) {
		case "every":
			return `/loop ${schedule.count}${schedule.unit[0]}${text === "" ? "" : ` ${text}`}`;
		case "self-paced":
			return `/loop ${text}`;
		case "autonomous":
			return "/loop";
	}
}

/** Whether New loop can start this: a self-paced loop needs a prompt, an interval at least 1. */
export function canStartLoop(prompt: string, schedule: LoopSchedule): boolean {
	if (schedule.kind === "self-paced") return prompt.trim() !== "";
	if (schedule.kind === "every") return Number.isInteger(schedule.count) && schedule.count >= 1;
	return true;
}

/** A schedule that repeats evenly: every `step` minutes or hours, or at midnight every `step` days of the month. */
export type Cadence = { unit: "minute" | "hour" | "day"; step: number; cron: string };

/** What an interval becomes: its cadence and whether it was rounded or restarts each month, or why it can't be. */
export type LoopCadence =
	| { kind: "valid"; cadence: Cadence; rounded: { asked: string; used: string } | null; monthly: boolean }
	| { kind: "too-long"; days: number };

const MINUTE_STEPS = [1, 2, 3, 4, 5, 6, 10, 12, 15, 20, 30];
const HOUR_STEPS = [1, 2, 3, 4, 6, 8, 12];
const MAX_DAY_STEP = 30;

/** The cadence the cron extension makes of an interval of at least 1. */
export function loopCadence(count: number, unit: LoopUnit): LoopCadence {
	const minutes = unit === "minutes" ? count : unit === "hours" ? count * 60 : count * 1440;
	const asked = `${count}${unit[0]}`;
	const rounded = (used: string, exact: boolean) => (exact ? null : { asked, used });
	if (minutes < 60) {
		const step = nearest(MINUTE_STEPS, minutes);
		return valid({ unit: "minute", step, cron: `*/${step} * * * *` }, rounded(`${step}m`, step === minutes), false);
	}
	if (minutes < 1440) {
		const hours = minutes / 60;
		const step = hours > 12 ? (hours >= 18 ? 24 : 12) : nearest(HOUR_STEPS, hours);
		if (step === 24) return valid({ unit: "day", step: 1, cron: "0 0 * * *" }, rounded("1d", false), false);
		return valid({ unit: "hour", step, cron: `0 */${step} * * *` }, rounded(`${step}h`, step === hours), false);
	}
	const days = Math.round(minutes / 1440);
	if (days > MAX_DAY_STEP) return { kind: "too-long", days };
	const exact = days * 1440 === minutes;
	if (days === 1) return valid({ unit: "day", step: 1, cron: "0 0 * * *" }, rounded("1d", exact), false);
	// Day steps restart on the first of each month, so the gap across a month boundary can be shorter.
	return valid({ unit: "day", step: days, cron: `0 0 */${days} * *` }, rounded(`${days}d`, exact), true);
}

/**
 * The first time after the minute of `after` that a cadence comes, in milliseconds since the epoch. It walks the
 * minutes as the clock of the system's time zone reads them, as the cron extension does.
 */
export function nextRun(cadence: Cadence, after: number): number {
	let time = Math.floor(after / 60_000) * 60_000 + 60_000;
	for (;;) {
		const date = new Date(time);
		if (cadence.unit === "day" && (date.getDate() - 1) % cadence.step !== 0) {
			time = new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1).getTime();
		} else if (
			cadence.unit !== "minute" &&
			(cadence.unit === "day" ? date.getHours() !== 0 : date.getHours() % cadence.step !== 0)
		) {
			time += (60 - date.getMinutes()) * 60_000;
		} else if (cadence.unit === "minute" ? date.getMinutes() % cadence.step !== 0 : date.getMinutes() !== 0) {
			time += 60_000;
		} else {
			return time;
		}
	}
}

/** How long after its slot a recurring job may start: a tenth of its period, at most 15 minutes. */
export function startSpread(cadence: Cadence): number {
	const period = cadence.unit === "minute" ? cadence.step : cadence.unit === "hour" ? cadence.step * 60 : 1440;
	return Math.min(period * 6_000, 15 * 60_000);
}

/** Days a recurring loop lives: `DIFFRA_CRON_MAX_AGE_DAYS`, then the setting, then 7; 0 means it never expires. */
export function loopMaxAgeDays(variable: string | undefined, setting: number | undefined): number {
	for (const value of [variable, setting]) {
		if (value === undefined || value === "") continue;
		const days = Number(value);
		if (days === 0 || days === Number.POSITIVE_INFINITY) return 0;
		if (Number.isFinite(days) && days > 0) return days;
	}
	return 7;
}

/** A `/loop` message as the cron extension reads it: listing, clearing, or anything else, which schedules. */
export type LoopCommand = { kind: "list" } | { kind: "clear" } | { kind: "schedule" };

/** Null for a message that is no `/loop` command. */
export function readLoopCommand(message: string): LoopCommand | null {
	const match = /^\/loop(?:\s+([\s\S]*))?$/.exec(message.trim());
	if (!match) return null;
	const text = (match[1] ?? "").trim();
	if (text === "list") return { kind: "list" };
	if (text === "clear") return { kind: "clear" };
	return { kind: "schedule" };
}

function valid(cadence: Cadence, rounded: { asked: string; used: string } | null, monthly: boolean): LoopCadence {
	return { kind: "valid", cadence, rounded, monthly };
}

// The step closest to `value`; on a tie, the longer one.
function nearest(steps: readonly number[], value: number): number {
	return steps.reduce((best, step) => (Math.abs(step - value) <= Math.abs(best - value) ? step : best));
}
