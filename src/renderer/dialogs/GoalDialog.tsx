// Set a goal, or edit the objective of the goal there is: `/goal set` replaces the goal with new meters and new
// evidence, `/goal edit` keeps the goal and starts its evidence over. The budgets new goals get come from the goals
// settings, which the SDK has no setters for (C20), so they show read-only. Goals need a trusted folder.
import { useEffect, useState } from "react";
import { type GoalBudgets, goalTokens } from "../../shared/goal.ts";
import { useT } from "../i18n.tsx";
import { request } from "../request.ts";
import { Dialog } from "../ui/Dialog.tsx";

export function GoalDialog({
	sessionId,
	mode,
	objective,
	trusted,
	onTrust,
	onClose,
	report,
}: {
	sessionId: string;
	mode: "set" | "edit";
	/** The objective to edit, when this app run knows it. */
	objective: string | null;
	trusted: boolean;
	/** Opens Settings › Project trust; absent where the window cannot (a popped-out panel). */
	onTrust?: () => void;
	onClose: () => void;
	report: (error: unknown) => void;
}) {
	const t = useT();
	const [text, setText] = useState(objective ?? "");
	const [budgets, setBudgets] = useState<GoalBudgets | null>(null);

	useEffect(() => {
		request("session.goalBudgets", { sessionId }).then(setBudgets).catch(report);
	}, [sessionId, report]);

	const ready = text.trim() !== "" && trusted;
	const start = () => {
		if (!ready) return;
		request("session.goal", { sessionId, command: { kind: mode, objective: text.trim() } }).catch(report);
		onClose();
	};
	const noLimit = t("goal.noLimit");
	return (
		<Dialog
			title={t(mode === "set" ? "goal.setTitle" : "goal.editTitle")}
			subtitle={<p className="sm muted">{t(mode === "set" ? "goal.setSubtitle" : "goal.editSubtitle")}</p>}
			onClose={onClose}
			footer={
				<>
					<button type="button" className="btn ghost" onClick={onClose}>
						{t("common.cancel")}
					</button>
					<button type="button" className="btn primary" disabled={!ready} onClick={start}>
						{t(mode === "set" ? "goal.start" : "common.save")}
					</button>
				</>
			}
		>
			<div className="field">
				<label className="label" htmlFor="goal-objective">
					{t("goal.objective")}
				</label>
				<textarea
					id="goal-objective"
					className="input area"
					rows={3}
					maxLength={10_000}
					data-autofocus
					value={text}
					onChange={(event) => setText(event.target.value)}
					onKeyDown={(event) => {
						if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) start();
					}}
				/>
				<span className="help">{t("goal.objectiveHelp")}</span>
			</div>
			<div className="grid3 goal-budgets">
				<BudgetField
					id="goal-tokens"
					label={t("goal.tokens")}
					value={budgets && (budgets.tokens === null ? noLimit : goalTokens(budgets.tokens))}
				/>
				<BudgetField
					id="goal-turns"
					label={t("goal.turns")}
					value={budgets && (budgets.turns === null ? noLimit : String(budgets.turns))}
				/>
				<BudgetField
					id="goal-minutes"
					label={t("goal.minutes")}
					value={budgets && (budgets.minutes === null ? noLimit : String(budgets.minutes))}
				/>
			</div>
			<span className="help">{t("goal.budgetsHelp")}</span>
			{!trusted && (
				<p className="note warn sm">
					{t("goal.untrusted")}{" "}
					{onTrust && (
						<button type="button" className="link" onClick={onTrust}>
							{t("goal.trustFolder")}
						</button>
					)}
				</p>
			)}
		</Dialog>
	);
}

function BudgetField({ id, label, value }: { id: string; label: string; value: string | null }) {
	return (
		<div className="field">
			<label className="label" htmlFor={id}>
				{label}
			</label>
			<input id={id} className="input" readOnly value={value ?? ""} />
		</div>
	);
}
