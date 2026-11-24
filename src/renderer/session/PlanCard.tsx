// A plan in the transcript, from the agent's `exit_plan_mode` call: its title, where its approval stands, the file
// it was saved to when this app run knows it (Edit plan file opens it in the system's editor), and its first steps.
// Show the whole plan opens the card in place: every step, then the plan as the agent wrote it.
import { memo, useState } from "react";
import type { PlanStatus, TranscriptItem } from "../../shared/session.ts";
import { useActions } from "../actions.tsx";
import { MODE_KEYS } from "../decision/approval-text.ts";
import { useT } from "../i18n.tsx";
import { request } from "../request.ts";
import { Markdown } from "./Markdown.tsx";

// The closed card lists this many steps; opened, it shows them all.
const SHOWN_STEPS = 2;

export const PlanCard = memo(function PlanCard({
	sessionId,
	item,
}: {
	sessionId: string;
	item: Extract<TranscriptItem, { kind: "plan" }>;
}) {
	const t = useT();
	const actions = useActions();
	const [whole, setWhole] = useState(false);
	const { title, steps } = outline(item.plan);
	const details = [item.file && planFileName(item.file), t("plan.steps", { count: String(steps.length) })];
	return (
		<section className="efc" aria-label={t("plan.card", { title })}>
			<div className="efc-h">
				<span className="ficon" aria-hidden="true">
					plan
				</span>
				<span className="col grow">
					<span className="b ell">{title}</span>
					<span className="xs faint mono ell" title={item.file ?? undefined}>
						{details.filter(Boolean).join(" · ")}
					</span>
				</span>
				<PlanBadge status={item.status} />
				{item.file && (
					<button
						type="button"
						className="btn ghost sm"
						onClick={() => request("session.openPlanFile", { sessionId, planId: item.id }).catch(actions.report)}
					>
						{t("plan.editFile")}
					</button>
				)}
				<button type="button" className="btn ghost sm" aria-expanded={whole} onClick={() => setWhole(!whole)}>
					{t(whole ? "plan.hidePlan" : "plan.showPlan")}
				</button>
			</div>
			{(whole ? steps : steps.slice(0, SHOWN_STEPS)).map((step, index) => (
				// Steps are lines of the plan; their place in it is their identity.
				// biome-ignore lint/suspicious/noArrayIndexKey: see above
				<div key={index} className="efc-i muted">
					<span>
						{index + 1}. {step}
					</span>
				</div>
			))}
			{!whole && steps.length > SHOWN_STEPS && (
				<div className="efc-i faint">{t("plan.more", { count: String(steps.length - SHOWN_STEPS) })}</div>
			)}
			{whole && (
				<div className="efc-b plan-whole">
					<Markdown text={item.plan} />
				</div>
			)}
		</section>
	);
});

/** Where a plan's approval stands, as a badge. */
export function PlanBadge({ status }: { status: PlanStatus }) {
	const t = useT();
	switch (status.kind) {
		case "waiting":
			return <span className="badge b-warn">{t("plan.waiting")}</span>;
		case "approved":
			return (
				<span className="badge b-ok">
					{t(status.goal ? "plan.approvedGoal" : "plan.approved", { mode: t(MODE_KEYS[status.mode]) })}
				</span>
			);
		case "kept":
			return <span className="badge">{t("plan.kept")}</span>;
	}
}

/** A plan's title (its first line without heading marks) and its steps (its top-level list items). */
export function outline(plan: string): { title: string; steps: string[] } {
	const lines = plan.split("\n");
	const first = lines.find((line) => line.trim() !== "") ?? "";
	const steps = lines.flatMap((line) => {
		const step = /^ {0,3}(?:\d+[.)]|[-*+])\s+(.*)$/.exec(line);
		return step?.[1] ? [step[1].trim()] : [];
	});
	return { title: first.replace(/^#+\s*/, "").trim(), steps };
}

/** A plan file as `.diffra/plans/<name>.md`. */
export function planFileName(file: string): string {
	return file.split(/[\\/]/).slice(-3).join("/");
}
