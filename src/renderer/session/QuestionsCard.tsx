// The record of the agent's questions in the transcript, from its `ask_user_question` call: each question
// with the answer it got, or that the user has not answered yet or dismissed them, and who answered: the user, or
// nobody before the countdown ended, when the recommended options were taken.
import { memo } from "react";
import type { QuestionAnswer } from "../../shared/decisions.ts";
import type { TranscriptItem } from "../../shared/session.ts";
import { useT } from "../i18n.tsx";

export const QuestionsCard = memo(function QuestionsCard({
	item,
}: {
	item: Extract<TranscriptItem, { kind: "questions" }>;
}) {
	const t = useT();
	const status = item.status;
	const count = item.questions.length;
	return (
		<section className="efc" aria-label={t("questions.card")}>
			<div className="efc-h">
				<span className="ficon" aria-hidden="true">
					?
				</span>
				<span className="b grow">
					{count === 1 ? t("questions.oneAsked") : t("questions.asked", { count: String(count) })}
				</span>
				{status.kind === "waiting" && <span className="badge b-warn">{t("questions.waiting")}</span>}
				{status.kind === "answered" && <span className="badge b-ok">{t("questions.answered")}</span>}
				{status.kind === "dismissed" && <span className="badge">{t("questions.dismissed")}</span>}
			</div>
			{status.kind === "answered" && (
				<div className={status.timedOut === null ? "efc-by xs faint" : "efc-by xs warn"}>
					{status.timedOut === null
						? t("questions.byUser")
						: t("questions.byTimeout", { seconds: String(status.timedOut) })}
				</div>
			)}
			{item.questions.map((question, index) => {
				const answer = status.kind === "answered" ? status.answers[index] : undefined;
				return (
					// Questions are fixed once asked; their place in the call is their identity.
					// biome-ignore lint/suspicious/noArrayIndexKey: see above
					<div key={index} className="efc-i">
						<span className="faint">{question.header}</span>
						<span className="grow">{question.question}</span>
						{answer && <span className="b">{answerText(answer, t)}</span>}
					</div>
				);
			})}
		</section>
	);
});

function answerText(answer: QuestionAnswer, t: ReturnType<typeof useT>): string {
	switch (answer.kind) {
		case "options":
			return answer.labels.join(", ");
		case "text":
			return answer.text;
		case "no-preference":
			return t("questions.noPreference");
	}
}
