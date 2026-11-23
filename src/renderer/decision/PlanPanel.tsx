// Plan approval in the message box's place: implement the plan back in the mode before plan mode, with
// Auto-approve (or Ask, when that was Auto-approve), or as a goal, or keep planning, with a note for the agent.
// Clicking or the arrow keys choose, Enter or the main button picks, Esc keeps planning. The model control
// switches the session's model before the plan runs; the plan file can be edited before approving.
import { type KeyboardEvent, useRef, useState } from "react";
import type { ApprovalMode, Decision } from "../../shared/decisions.ts";
import type { StringKey } from "../../shared/strings.ts";
import { useActions } from "../actions.tsx";
import { useT } from "../i18n.tsx";
import { request } from "../request.ts";
import type { ModelControl } from "../session/Composer.tsx";
import { MODE_KEYS } from "./approval-text.ts";
import type { DecisionProps } from "./DecisionArea.tsx";

type Choice =
	| { kind: "approve"; mode: ApprovalMode; goal: boolean; label: string; help: StringKey }
	| { kind: "keep"; label: string };

export function PlanPanel({
	sessionId,
	decision,
	badges,
	answer,
	model,
}: DecisionProps<Extract<Decision, { kind: "plan" }>> & { model: ModelControl | null }) {
	const t = useT();
	const actions = useActions();
	const options = useRef<HTMLDivElement>(null);
	const [selected, setSelected] = useState(0);
	const [feedback, setFeedback] = useState("");
	const previous = decision.previousMode;
	const second: ApprovalMode = previous === "auto" ? "default" : "auto";
	const choices: Choice[] = [
		{
			kind: "approve",
			mode: previous,
			goal: false,
			label: t("plan.backTo", { mode: t(MODE_KEYS[previous]) }),
			help: "plan.backToHelp",
		},
		{
			kind: "approve",
			mode: second,
			goal: false,
			label: t(second === "auto" ? "plan.withAuto" : "plan.withAsk"),
			help: second === "auto" ? "plan.withAutoHelp" : "plan.withAskHelp",
		},
		...(decision.canRunAsGoal
			? [
					{
						kind: "approve" as const,
						mode: previous,
						goal: true,
						label: t("plan.goal"),
						help: "plan.goalHelp" as const,
					},
				]
			: []),
		{ kind: "keep", label: t("plan.keep") },
	];
	const chosen = choices[selected] ?? choices[0];
	const pick = (choice: Choice | undefined) => {
		if (!choice) return;
		answer({
			kind: "plan",
			answer:
				choice.kind === "keep"
					? { kind: "keep-planning", feedback: feedback.trim() || null }
					: { kind: "approve", mode: choice.mode, goal: choice.goal },
		});
	};
	const choose = (index: number) => {
		setSelected(index);
		options.current?.querySelectorAll<HTMLElement>("button.aopt")[index]?.focus();
	};
	const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
		if (event.target instanceof HTMLInputElement) return;
		if (event.key === "ArrowDown" || event.key === "ArrowUp") {
			event.preventDefault();
			const step = event.key === "ArrowDown" ? 1 : -1;
			choose((selected + step + choices.length) % choices.length);
		} else if (/^[1-9]$/.test(event.key) && Number(event.key) <= choices.length) {
			choose(Number(event.key) - 1);
		} else if (event.key === "Enter") {
			event.preventDefault();
			pick(chosen);
		}
	};

	return (
		<section className="dock" aria-label={t("plan.title")}>
			<div className="dock-h">
				{t("plan.title")}
				<span className="sp" />
				{model && (
					<>
						<span className="xs faint">{t("plan.with")}</span>
						<button
							type="button"
							className="ctl"
							aria-haspopup="dialog"
							aria-label={t("composer.model", { model: model.text })}
							onClick={(event) =>
								model.open({ kind: "below", rect: event.currentTarget.getBoundingClientRect() })
							}
						>
							{model.text} ▾
						</button>
					</>
				)}
				{badges}
			</div>
			{/* biome-ignore lint/a11y/noStaticElementInteractions: arrows, numbers and Enter act on the buttons inside */}
			<div className="dock-b options" ref={options} onKeyDown={onKeyDown}>
				{choices.map((choice, index) => (
					<button
						type="button"
						key={choice.label}
						className={index === selected ? "aopt on" : "aopt"}
						aria-pressed={index === selected}
						data-autofocus={index === 0 ? true : undefined}
						onFocus={() => setSelected(index)}
						onClick={() => setSelected(index)}
						onDoubleClick={() => pick(choice)}
					>
						<span className="anum">{index + 1}</span>
						<span className="col">
							<span className="b">{choice.label}</span>
							{choice.kind === "approve" && <span className="xs muted">{t(choice.help)}</span>}
						</span>
					</button>
				))}
				<div className="row own-answer">
					<input
						className="input"
						aria-label={t("plan.feedback")}
						placeholder={t("plan.feedback")}
						value={feedback}
						onChange={(event) => setFeedback(event.target.value)}
						onKeyDown={(event) => {
							if (event.key === "Enter" && !event.nativeEvent.isComposing && feedback.trim() !== "")
								pick({ kind: "keep", label: "" });
						}}
					/>
					<button
						type="button"
						className="btn sm"
						disabled={feedback.trim() === ""}
						onClick={() => pick({ kind: "keep", label: "" })}
					>
						{t("plan.send")}
					</button>
				</div>
			</div>
			<div className="dock-f">
				<span className="xs faint grow">{t(decision.planFile ? "plan.hintFile" : "plan.hint")}</span>
				{decision.planFile && (
					<button
						type="button"
						className="btn ghost sm"
						title={decision.planFile}
						onClick={() =>
							request("session.openPlanFile", { sessionId, planId: decision.toolCallId }).catch(actions.report)
						}
					>
						{t("plan.editFile")}
					</button>
				)}
				<button type="button" className="btn sm primary" onClick={() => pick(chosen)}>
					{chosen?.kind === "keep" ? t("plan.keepButton") : t("plan.implement")}
				</button>
			</div>
		</section>
	);
}
