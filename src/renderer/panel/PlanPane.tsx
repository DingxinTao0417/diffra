// The Plan pane: the session's latest plan, from the agent's `exit_plan_mode` call. Its title, where its
// approval stands, the file it was saved to (Edit file opens it in the system's editor while this app run knows
// it), its steps and the whole plan; in plan mode, what the agent may do while it plans.
import { useState } from "react";
import { useT } from "../i18n.tsx";
import { request } from "../request.ts";
import { Markdown } from "../session/Markdown.tsx";
import { outline, PlanBadge, planFileName } from "../session/PlanCard.tsx";
import type { PaneProps } from "./Panel.tsx";

export function PlanPane({ sessionId, snapshot, host }: PaneProps) {
	const t = useT();
	const [whole, setWhole] = useState(false);
	const plan = snapshot.items.findLast((item) => item.kind === "plan");
	const planning = snapshot.approval.mode === "plan";
	if (!plan) {
		return (
			<div className="mon">
				<p className="muted sm">{t("planPane.empty")}</p>
				{planning && <WhilePlanning />}
			</div>
		);
	}
	const { title, steps } = outline(plan.plan);
	const file = plan.file;
	return (
		<div className="mon">
			<div className="row">
				<span className="b grow">{title}</span>
				{file && (
					<button
						type="button"
						className="btn ghost sm"
						title={file}
						onClick={() => request("session.openPlanFile", { sessionId, planId: plan.id }).catch(host.report)}
					>
						{t("planPane.editFile")}
					</button>
				)}
			</div>
			<div className="row xs">
				<PlanBadge status={plan.status} />
				{file && <span className="faint mono ell">{planFileName(file)}</span>}
			</div>
			{steps.length > 0 && (
				<section className="mon-s" aria-label={t("planPane.steps")}>
					<span className="eyebrow">{t("planPane.steps")}</span>
					{steps.map((step, index) => (
						// Steps are lines of the plan; their place in it is their identity.
						// biome-ignore lint/suspicious/noArrayIndexKey: see above
						<div key={index} className="mon-i top">
							<span className="check" aria-hidden="true" />
							<span>{step}</span>
						</div>
					))}
				</section>
			)}
			<section className="mon-s">
				<button type="button" className="btn ghost sm start" aria-expanded={whole} onClick={() => setWhole(!whole)}>
					{whole ? t("planPane.hidePlan") : t("planPane.showPlan")}
				</button>
				{whole && <Markdown text={plan.plan} />}
			</section>
			{planning && <WhilePlanning />}
		</div>
	);
}

function WhilePlanning() {
	const t = useT();
	return (
		<div className="rcard">
			<div className="rcard-h">{t("planPane.whilePlanning")}</div>
			<div className="rcard-b muted">
				<span>
					<span className="ok">✓</span> {t("planPane.allowed")}
				</span>
				<span>
					<span className="err">✕</span> {t("planPane.blocked")}
				</span>
				<span>{t("planPane.switch")}</span>
			</div>
		</div>
	);
}
