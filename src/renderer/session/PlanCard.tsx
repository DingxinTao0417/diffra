// A plan in the transcript, from the agent's `exit_plan_mode` call: its title, its first steps, and where its
// approval stands. While the approval is open the card names the plan file. The whole plan opens in the card;
// the Plan pane comes with the right panel (S6).
import { memo, useState } from "react";
import type { TranscriptItem } from "../../shared/session.ts";
import { MODE_KEYS } from "../decision/approval-text.ts";
import { useT } from "../i18n.tsx";
import { Markdown } from "./Markdown.tsx";

// The card lists this many steps until the plan is opened.
const SHOWN_STEPS = 2;

export const PlanCard = memo(function PlanCard({
	item,
	file,
}: {
	item: Extract<TranscriptItem, { kind: "plan" }>;
	/** The plan file while its approval is open. */
	file: string | null;
}) {
	const t = useT();
	const [open, setOpen] = useState(false);
	const { title, steps } = outline(item.plan);
	const status = item.status;
	const details = [file?.split(/[\\/]/).slice(-3).join("/"), t("plan.steps", { count: String(steps.length) })];
	return (
		<section className="efc" aria-label={t("plan.card", { title })}>
			<div className="efc-h">
				<span className="ficon" aria-hidden="true">
					plan
				</span>
				<span className="col grow">
					<span className="b ell">{title}</span>
					<span className="xs faint mono ell">{details.filter(Boolean).join(" · ")}</span>
				</span>
				{status.kind === "waiting" && <span className="badge b-warn">{t("plan.waiting")}</span>}
				{status.kind === "approved" && (
					<span className="badge b-ok">
						{t(status.goal ? "plan.approvedGoal" : "plan.approved", { mode: t(MODE_KEYS[status.mode]) })}
					</span>
				)}
				{status.kind === "kept" && <span className="badge">{t("plan.kept")}</span>}
				<button type="button" className="btn ghost sm" aria-expanded={open} onClick={() => setOpen(!open)}>
					{open ? t("plan.hide") : t("plan.show")}
				</button>
			</div>
			{open ? (
				<div className="efc-b">
					<Markdown text={item.plan} />
				</div>
			) : (
				<>
					{steps.slice(0, SHOWN_STEPS).map((step, index) => (
						// Steps are lines of the plan; their place in it is their identity.
						// biome-ignore lint/suspicious/noArrayIndexKey: see above
						<div key={index} className="efc-i muted">
							<span>
								{index + 1}. {step}
							</span>
						</div>
					))}
					{steps.length > SHOWN_STEPS && (
						<div className="efc-i faint">{t("plan.more", { count: String(steps.length - SHOWN_STEPS) })}</div>
					)}
				</>
			)}
		</section>
	);
});

// The title is the first line without its heading marks; steps are the top-level list items.
function outline(plan: string): { title: string; steps: string[] } {
	const lines = plan.split("\n");
	const first = lines.find((line) => line.trim() !== "") ?? "";
	const steps = lines.flatMap((line) => {
		const step = /^ {0,3}(?:\d+[.)]|[-*+])\s+(.*)$/.exec(line);
		return step?.[1] ? [step[1].trim()] : [];
	});
	return { title: first.replace(/^#+\s*/, "").trim(), steps };
}
