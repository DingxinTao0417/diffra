// Short times: how long ago for session rows (now, 12m, 3h, 2d, 1mo, 1y), how long something took for
// transcript rows (0.8s, 39s, 1m 4s, 1h 5m), the time of day a message was written, and a clock that ticks while
// something on screen counts.
import { useEffect, useState } from "react";
import type { StringKey } from "../shared/strings.ts";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const MONTH = 30 * DAY;
const YEAR = 365 * DAY;

/** How long ago `time` was, in the shortest form the sidebar uses. */
export function ago(time: number, now: number, t: (key: StringKey, values?: Record<string, string>) => string): string {
	const elapsed = Math.max(0, now - time);
	if (elapsed < MINUTE) return t("time.now");
	if (elapsed < HOUR) return t("time.minutes", { count: String(Math.floor(elapsed / MINUTE)) });
	if (elapsed < DAY) return t("time.hours", { count: String(Math.floor(elapsed / HOUR)) });
	if (elapsed < MONTH) return t("time.days", { count: String(Math.floor(elapsed / DAY)) });
	if (elapsed < YEAR) return t("time.months", { count: String(Math.floor(elapsed / MONTH)) });
	return t("time.years", { count: String(Math.floor(elapsed / YEAR)) });
}

/** How long `ms` milliseconds are: tenths of a second under a second, then seconds, minutes and hours. */
export function duration(ms: number, t: (key: StringKey, values?: Record<string, string>) => string): string {
	if (ms < 1000) return t("time.seconds", { count: (Math.max(0, ms) / 1000).toFixed(1) });
	const seconds = Math.round(ms / 1000);
	if (seconds < 60) return t("time.seconds", { count: String(seconds) });
	if (seconds < 3600) {
		return t("time.minutesSeconds", { minutes: String(Math.floor(seconds / 60)), seconds: String(seconds % 60) });
	}
	return t("time.hoursMinutes", {
		hours: String(Math.floor(seconds / 3600)),
		minutes: String(Math.floor((seconds % 3600) / 60)),
	});
}

/** The time of day of `time`, in hours and minutes as the system writes them. */
export function clock(time: number): string {
	return new Date(time).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

/** The current time, in milliseconds since the epoch, again every second while `ticking`. */
export function useNow(ticking: boolean): number {
	const [now, setNow] = useState(Date.now);
	useEffect(() => {
		if (!ticking) return;
		setNow(Date.now());
		const timer = setInterval(() => setNow(Date.now()), 1000);
		return () => clearInterval(timer);
	}, [ticking]);
	return now;
}
