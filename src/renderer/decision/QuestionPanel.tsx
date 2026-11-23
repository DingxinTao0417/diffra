// The agent's questions, one page each, in the message box's place. An option picks on click (or with its
// number key) and moves on; a multi-select question collects options until Next. The user may answer in
// their own words or have no preference; the last answer sends them all.
import { type KeyboardEvent, useState } from "react";
import type { Decision, QuestionAnswer } from "../../shared/decisions.ts";
import { useT } from "../i18n.tsx";
import type { DecisionProps } from "./DecisionArea.tsx";

export function QuestionPanel({ decision, badges, answer }: DecisionProps<Extract<Decision, { kind: "questions" }>>) {
	const t = useT();
	const questions = decision.questions;
	const [page, setPage] = useState(0);
	const [answers, setAnswers] = useState<Array<QuestionAnswer | null>>(() => questions.map(() => null));
	const [picked, setPicked] = useState<string[]>([]);
	const [own, setOwn] = useState("");
	const question = questions[page];

	if (!question) return null;
	const current = answers[page];
	const last = page === questions.length - 1;

	const turnTo = (next: number, given: Array<QuestionAnswer | null>) => {
		const shown = given[next];
		setPage(next);
		setPicked(shown?.kind === "options" ? shown.labels : []);
		setOwn(shown?.kind === "text" ? shown.text : "");
	};
	// Records the answer and moves to the next question without one; with none left, sends them all.
	const give = (given: QuestionAnswer) => {
		const next = answers.map((existing, index) => (index === page ? given : existing));
		setAnswers(next);
		const open = next.findIndex((entry, index) => entry === null && index > page);
		const waiting = open >= 0 ? open : next.indexOf(null);
		if (waiting >= 0) turnTo(waiting, next);
		else answer({ kind: "questions", answers: next.filter((entry) => entry !== null) });
	};
	const choose = (label: string) => {
		if (!question.multiSelect) give({ kind: "options", labels: [label] });
		else setPicked(picked.includes(label) ? picked.filter((entry) => entry !== label) : [...picked, label]);
	};
	const onNumber = (event: KeyboardEvent<HTMLDivElement>) => {
		if (!/^[1-9]$/.test(event.key) || event.target instanceof HTMLInputElement) return;
		const option = question.options[Number(event.key) - 1];
		if (option) choose(option.label);
	};
	const chosen = (label: string) =>
		question.multiSelect ? picked.includes(label) : current?.kind === "options" && current.labels.includes(label);

	return (
		<section className="dock" aria-label={question.question}>
			<div className="dock-h">
				<span className="badge">{question.header}</span>
				<span>{question.question}</span>
				<span className="sp" />
				{badges}
				{questions.length > 1 && (
					<>
						<button
							type="button"
							className="btn ghost sm"
							aria-label={t("questions.previous")}
							disabled={page === 0}
							onClick={() => turnTo(page - 1, answers)}
						>
							‹
						</button>
						<span className="xs faint">
							{t("questions.page", { page: String(page + 1), count: String(questions.length) })}
						</span>
						<button
							type="button"
							className="btn ghost sm"
							aria-label={t("questions.next")}
							disabled={last}
							onClick={() => turnTo(page + 1, answers)}
						>
							›
						</button>
					</>
				)}
			</div>
			{/* biome-ignore lint/a11y/noStaticElementInteractions: number keys pick the buttons inside */}
			<div className="dock-b options" onKeyDown={onNumber}>
				{question.options.map((option, index) => (
					<button
						type="button"
						key={option.label}
						className={chosen(option.label) ? "aopt on" : "aopt"}
						aria-pressed={chosen(option.label)}
						data-autofocus={index === 0 ? true : undefined}
						onClick={() => choose(option.label)}
					>
						{question.multiSelect ? (
							<span className={chosen(option.label) ? "check on" : "check"} aria-hidden="true" />
						) : (
							<span className="anum">{index + 1}</span>
						)}
						<span className="col">
							<span className="b">
								{option.label}{" "}
								{index === question.recommended && (
									<span className="badge b-acc">{t("questions.recommended")}</span>
								)}
							</span>
							{option.description && <span className="xs muted">{option.description}</span>}
						</span>
					</button>
				))}
				<div className="row own-answer">
					<input
						className="input"
						aria-label={t("questions.own")}
						placeholder={t("questions.own")}
						value={own}
						onChange={(event) => setOwn(event.target.value)}
						onKeyDown={(event) => {
							if (event.key === "Enter" && !event.nativeEvent.isComposing && own.trim() !== "")
								give({ kind: "text", text: own.trim() });
						}}
					/>
					<button
						type="button"
						className={current?.kind === "no-preference" ? "btn sm primary" : "btn sm"}
						onClick={() => give({ kind: "no-preference" })}
					>
						{t("questions.noPreference")}
					</button>
				</div>
			</div>
			{question.multiSelect && (
				<div className="dock-f">
					<span className="xs faint grow">{t("questions.multi")}</span>
					<button
						type="button"
						className="btn sm primary"
						disabled={picked.length === 0}
						onClick={() => give({ kind: "options", labels: picked })}
					>
						{answers.filter((entry) => entry === null).length <= 1 && current === null
							? t("questions.send")
							: t("questions.nextQuestion")}
					</button>
				</div>
			)}
		</section>
	);
}
