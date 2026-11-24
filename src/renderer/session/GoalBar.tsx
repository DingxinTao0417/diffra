// The goal bar over the message box: where the session's goal stands (active, checking, paused, blocked, out of
// budget, complete), its objective when this app run set it (else Show, which prints the goals extension's card of
// it into the transcript), its meters, and what can be done in that state: pause, resume, edit, clear, dismiss.
import type { GoalState, GoalStatus } from "../../shared/goal.ts";
import type { StringKey } from "../../shared/strings.ts";
import { useT } from "../i18n.tsx";
import { request } from "../request.ts";

type Goal = Extract<GoalState, { kind: "goal" }>;

/** Each state's mark, its color, and its name, as the Goals board shows them. */
export const GOAL_LOOKS: Record<GoalStatus, { mark: string; tone: string; name: StringKey }> = {
	active: { mark: "◎", tone: "accent", name: "goal.active" },
	checking: { mark: "○", tone: "muted", name: "goal.checking" },
	paused: { mark: "!", tone: "warn", name: "goal.paused" },
	blocked: { mark: "✕", tone: "err", name: "goal.blocked" },
	"usage-limited": { mark: "!", tone: "warn", name: "goal.budgetUsed" },
	complete: { mark: "●", tone: "ok", name: "goal.complete" },
};

export function GoalBar({
	sessionId,
	goal,
	onEdit,
	report,
}: {
	sessionId: string;
	goal: Goal;
	onEdit: () => void;
	report: (error: unknown) => void;
}) {
	const t = useT();
	const look = GOAL_LOOKS[goal.status];
	const run = (command: { kind: "pause" | "resume" | "clear" }) => {
		request("session.goal", { sessionId, command }).catch(report);
	};
	const button = (label: StringKey, onClick: () => void, style = "btn ghost sm") => (
		<button type="button" className={style} onClick={onClick}>
			{t(label)}
		</button>
	);
	const checking = goal.status === "checking";
	return (
		<section className="goalbar" aria-label={t("goal.bar")}>
			<span className={`${look.tone} b`}>
				{look.mark} {t(look.name)}
			</span>
			{checking ? (
				<span className="grow ell">{t("goal.checkingText")}</span>
			) : goal.objective !== null ? (
				<span className="grow ell" title={goal.objective}>
					{goal.objective}
				</span>
			) : (
				<span className="grow ell">
					<button
						type="button"
						className="link"
						onClick={() => request("session.prompt", { sessionId, text: "/goal", images: [] }).catch(report)}
					>
						{t("goal.show")}
					</button>
				</span>
			)}
			{checking ? (
				<span className="faint">{t("goal.checkingLimit")}</span>
			) : (
				goal.meters !== "" && <span className="faint">{goal.meters}</span>
			)}
			{goal.status === "active" && button("goal.pause", () => run({ kind: "pause" }))}
			{goal.status === "paused" && button("goal.resume", () => run({ kind: "resume" }), "btn sm primary")}
			{goal.status === "blocked" && button("goal.resume", () => run({ kind: "resume" }), "btn sm")}
			{goal.status === "usage-limited" && button("goal.resumeMore", () => run({ kind: "resume" }), "btn sm")}
			{(goal.status === "active" || goal.status === "paused") && button("goal.edit", onEdit)}
			{goal.status !== "checking" &&
				goal.status !== "complete" &&
				button("goal.clear", () => run({ kind: "clear" }))}
			{goal.status === "complete" &&
				button("goal.dismiss", () => request("session.dismissGoal", { sessionId }).catch(report))}
		</section>
	);
}
