// New loop: a prompt and how it comes back, run as `/loop` in the session. It runs once now, then on its schedule:
// every so many minutes, hours or days (rounded to an interval that repeats evenly, as the cron extension rounds
// it), when Diffra decides, or as an autonomous loop over the session's work. The note says what the extension will
// do with it, with the next time in the system's time zone and what daylight saving time does to it.
import { type ReactNode, useState } from "react";
import {
	canStartLoop,
	LOOP_UNITS,
	type LoopSchedule,
	type LoopsState,
	type LoopUnit,
	loopCadence,
	nextRun,
	startSpread,
} from "../../shared/loops.ts";
import type { StringKey } from "../../shared/strings.ts";
import { useT } from "../i18n.tsx";
import { request } from "../request.ts";
import { Dialog } from "../ui/Dialog.tsx";

type Translate = ReturnType<typeof useT>;
type Pacing = LoopSchedule["kind"];

const UNIT_KEYS: Record<LoopUnit, StringKey> = {
	minutes: "loop.minutes",
	hours: "loop.hours",
	days: "loop.days",
};

export function LoopDialog({
	sessionId,
	loops,
	onClose,
	report,
}: {
	sessionId: string;
	loops: Extract<LoopsState, { kind: "on" }>;
	onClose: () => void;
	report: (error: unknown) => void;
}) {
	const t = useT();
	const [prompt, setPrompt] = useState("");
	const [pacing, setPacing] = useState<Pacing>("every");
	const [count, setCount] = useState("10");
	const [unit, setUnit] = useState<LoopUnit>("minutes");
	const schedule: LoopSchedule = pacing === "every" ? { kind: "every", count: Number(count), unit } : { kind: pacing };
	const ready = canStartLoop(prompt, schedule);

	const start = () => {
		if (!ready) return;
		request("session.loop", { sessionId, prompt, schedule }).catch(report);
		onClose();
	};
	const option = (value: Pacing, title: ReactNode, help: StringKey | null) => (
		<label className="opt">
			<input
				type="radio"
				className="radio"
				name="loop-pacing"
				checked={pacing === value}
				onChange={() => setPacing(value)}
			/>
			<span className="col" style={{ gap: 2 }}>
				{title}
				{help && <span className="xs muted">{t(help)}</span>}
			</span>
		</label>
	);
	return (
		<Dialog
			title={t("loop.title")}
			subtitle={<p className="sm muted">{t("loop.subtitle")}</p>}
			wide
			onClose={onClose}
			footer={
				<>
					<button type="button" className="btn ghost" onClick={onClose}>
						{t("common.cancel")}
					</button>
					<button type="button" className="btn primary" disabled={!ready} onClick={start}>
						{t("loop.start")}
					</button>
				</>
			}
		>
			<div className="field">
				<label className="label" htmlFor="loop-prompt">
					{t("loop.prompt")}
				</label>
				<textarea
					id="loop-prompt"
					className="input area"
					rows={3}
					maxLength={10_000}
					data-autofocus
					disabled={pacing === "autonomous"}
					value={pacing === "autonomous" ? "" : prompt}
					onChange={(event) => setPrompt(event.target.value)}
				/>
				<span className="help">{t("loop.promptHelp")}</span>
			</div>
			<fieldset className="field loop-schedule">
				<legend className="label">{t("loop.schedule")}</legend>
				{option(
					"every",
					<span className="row wrap g8">
						{t("loop.every")}
						<input
							className="input loop-count"
							type="number"
							min={1}
							aria-label={t("loop.interval")}
							value={count}
							onFocus={() => setPacing("every")}
							onChange={(event) => setCount(event.target.value)}
						/>
						<select
							className="input loop-unit"
							aria-label={t("loop.unit")}
							value={unit}
							onFocus={() => setPacing("every")}
							onChange={(event) =>
								setUnit(LOOP_UNITS.find((value) => value === event.target.value) ?? "minutes")
							}
						>
							{LOOP_UNITS.map((value) => (
								<option key={value} value={value}>
									{t(UNIT_KEYS[value])}
								</option>
							))}
						</select>
					</span>,
					null,
				)}
				{option("self-paced", <span>{t("loop.selfPaced")}</span>, "loop.selfPacedHelp")}
				{option("autonomous", <span>{t("loop.autonomous")}</span>, "loop.autonomousHelp")}
			</fieldset>
			<p className="note info xs" aria-live="polite">
				{scheduleNote(schedule, loops.maxAgeDays, Date.now(), t)}
			</p>
			<p className="xs faint">{t("loop.notice")}</p>
		</Dialog>
	);
}

// What the cron extension will do with the schedule: rounding, the cron expression, the next run, expiry.
function scheduleNote(schedule: LoopSchedule, maxAgeDays: number, now: number, t: Translate): string {
	if (schedule.kind === "self-paced") return t("loop.noteSelfPaced");
	if (schedule.kind === "autonomous") return t("loop.noteAutonomous");
	if (!Number.isInteger(schedule.count) || schedule.count < 1) return t("loop.noteInvalid");
	const made = loopCadence(schedule.count, schedule.unit);
	if (made.kind === "too-long") return t("loop.noteTooLong", { days: String(made.days) });
	const { cadence, rounded, monthly } = made;
	const next = nextRun(cadence, now);
	const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
	const sentences = [
		rounded
			? t("loop.noteRounded", { asked: rounded.asked, used: rounded.used, cron: cadence.cron })
			: t("loop.noteCron", { cron: cadence.cron }),
		monthly ? t("loop.noteMonthly") : null,
		t("loop.noteNext", {
			time: clock(next, now),
			zone,
			minutes: String(Math.max(1, Math.round(startSpread(cadence) / 60_000))),
		}),
		cadence.unit === "minute" ? null : t("loop.noteDst"),
		maxAgeDays === 0 ? t("loop.noteNoExpiry") : t("loop.noteExpiry", { days: String(maxAgeDays) }),
	];
	return sentences.filter((sentence) => sentence !== null).join(" ");
}

// A time today as hours and minutes, another day with its date.
function clock(at: number, now: number): string {
	const date = new Date(at);
	const time = date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
	return date.toDateString() === new Date(now).toDateString()
		? time
		: `${date.toLocaleDateString([], { month: "short", day: "numeric" })} ${time}`;
}
