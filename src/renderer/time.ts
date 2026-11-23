// Short relative times for session rows: now, 12m, 3h, 2d, 1mo, 1y.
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
