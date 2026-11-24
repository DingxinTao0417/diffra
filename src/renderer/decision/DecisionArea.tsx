// The decision area: the first open decision of a session, at the composer. Approvals, site approvals and extension
// dialogs dock above the message box; questions and plan approvals take its place. It takes the focus when a new
// decision arrives, and Esc answers No (deny, dismiss, keep planning) unless a menu or a dialog is open.
import { type ReactNode, useEffect, useRef, useState } from "react";
import type { Decision } from "../../shared/decisions.ts";
import type { DecisionAnswer } from "../../shared/ipc.ts";
import { useActions } from "../actions.tsx";
import { useT } from "../i18n.tsx";
import { request } from "../request.ts";
import type { ModelControl } from "../session/Composer.tsx";
import { ApprovalDock } from "./ApprovalDock.tsx";
import { DialogDock } from "./DialogDock.tsx";
import { PlanPanel } from "./PlanPanel.tsx";
import { QuestionPanel } from "./QuestionPanel.tsx";
import { SiteDock } from "./SiteDock.tsx";

/** What every decision view gets: its answer callback and the badges for its header. */
export interface DecisionProps<D extends Decision> {
	sessionId: string;
	decision: D;
	/** "1 of 2" and the countdown, for the header. */
	badges: ReactNode;
	answer: (answer: DecisionAnswer) => void;
}

export function DecisionArea({
	sessionId,
	decisions,
	model,
}: {
	sessionId: string;
	/** The open decisions, oldest first; there is at least one. */
	decisions: Decision[];
	model: ModelControl | null;
}) {
	const t = useT();
	const actions = useActions();
	const area = useRef<HTMLDivElement>(null);
	const decision = decisions[0];
	const id = decision?.id;

	// A new decision takes the focus, unless a dialog or a menu has it: its first option when it has options,
	// else the area itself, where Enter does nothing until the user picks a button.
	useEffect(() => {
		const element = area.current;
		if (!id || !element || document.activeElement?.closest(".scrim, .pop")) return;
		(element.querySelector<HTMLElement>("[data-autofocus]") ?? element).focus({ preventScroll: true });
	}, [id]);

	const answer = (given: DecisionAnswer) => {
		if (!id) return;
		request("session.answerDecision", { sessionId, decisionId: id, answer: given }).catch((error: unknown) => {
			// Every window that shows the questions counts down; the first to finish answers them, and the others' late
			// answers find them closed.
			if (given.kind === "recommended") console.warn("The questions were answered already", error);
			else actions.report(error);
		});
	};
	const latest = useRef(answer);
	latest.current = answer;

	// Esc answers wherever the focus is, also when a button that went away took it along, but a menu or a
	// dialog over the window takes it first.
	useEffect(() => {
		const onKey = (event: KeyboardEvent) => {
			if (event.key !== "Escape" || event.defaultPrevented || document.querySelector(".pop, .scrim")) return;
			event.preventDefault();
			latest.current({ kind: "dismiss" });
		};
		document.addEventListener("keydown", onKey);
		return () => document.removeEventListener("keydown", onKey);
	}, []);

	if (!decision) return null;
	const badges = (
		<>
			{decisions.length > 1 && (
				<span className="badge">{t("decision.position", { count: String(decisions.length) })}</span>
			)}
			{decision.closesAt !== null && <Countdown key={decision.id} closesAt={decision.closesAt} />}
		</>
	);
	const props = { sessionId, badges, answer };
	return (
		<div ref={area} className="decision-area" tabIndex={-1}>
			{decision.kind === "approval" ? (
				<ApprovalDock key={decision.id} {...props} decision={decision} />
			) : decision.kind === "questions" ? (
				<QuestionPanel key={decision.id} {...props} decision={decision} />
			) : decision.kind === "plan" ? (
				<PlanPanel key={decision.id} {...props} decision={decision} model={model} />
			) : decision.kind === "site" ? (
				<SiteDock key={decision.id} {...props} decision={decision} />
			) : (
				<DialogDock key={decision.id} {...props} decision={decision} />
			)}
		</div>
	);
}

function Countdown({ closesAt }: { closesAt: number }) {
	const t = useT();
	const [now, setNow] = useState(Date.now());
	useEffect(() => {
		const timer = setInterval(() => setNow(Date.now()), 1000);
		return () => clearInterval(timer);
	}, []);
	const seconds = Math.max(0, Math.ceil((closesAt - now) / 1000));
	return <span className="badge">{t("decision.closesIn", { seconds: String(seconds) })}</span>;
}
