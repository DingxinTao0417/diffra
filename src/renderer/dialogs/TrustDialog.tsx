// Trust this folder? Shown before the first message of a session in a folder with project settings or
// extensions that nobody decided about yet. Closing it is "Don't trust", for this app run only. The first-run
// setup's trust step asks with the same options.
import { useState } from "react";
import type { TrustChoice, TrustPrompt } from "../../shared/ipc.ts";
import type { StringKey } from "../../shared/strings.ts";
import { useActions } from "../actions.tsx";
import { useT } from "../i18n.tsx";
import { request } from "../request.ts";
import { Dialog } from "../ui/Dialog.tsx";

const CHOICES: ReadonlyArray<{ choice: TrustChoice; label: StringKey }> = [
	{ choice: "trust", label: "trust.trust" },
	{ choice: "trust-parent", label: "trust.trustParent" },
	{ choice: "session", label: "trust.session" },
	{ choice: "deny", label: "trust.deny" },
];

export function TrustDialog({ prompt, onDone }: { prompt: TrustPrompt; onDone: () => void }) {
	const t = useT();
	const actions = useActions();
	const [choice, setChoice] = useState<TrustChoice>("trust");

	const decide = (answer: TrustChoice) => {
		request("trust.decide", { folder: prompt.folder, choice: answer }).catch(actions.report).finally(onDone);
	};

	return (
		<Dialog
			title={t("trust.title")}
			subtitle={<p className="mono xs muted">{prompt.folder}</p>}
			onClose={() => decide("deny-session")}
			footer={
				<button type="button" className="btn primary" onClick={() => decide(choice)}>
					{t("common.continue")}
				</button>
			}
		>
			<p className="muted">{t("trust.body", { resources: prompt.resources.join(", ") })}</p>
			<TrustOptions prompt={prompt} choice={choice} onChange={setChoice} />
		</Dialog>
	);
}

/** The question's answers as options; Trust the parent folder only where the folder has a parent. */
export function TrustOptions({
	prompt,
	choice,
	onChange,
}: {
	prompt: TrustPrompt;
	choice: TrustChoice;
	onChange: (choice: TrustChoice) => void;
}) {
	const t = useT();
	return (
		<fieldset className="opts" aria-label={t("trust.title")}>
			{CHOICES.filter((option) => option.choice !== "trust-parent" || prompt.parent !== null).map((option) => (
				<label key={option.choice} className="opt">
					<input
						type="radio"
						className="radio"
						name="trust-choice"
						checked={choice === option.choice}
						onChange={() => onChange(option.choice)}
					/>
					<span>
						{t(option.label)}
						{option.choice === "trust-parent" && prompt.parent && (
							<span className="mono xs muted"> {prompt.parent}</span>
						)}
					</span>
				</label>
			))}
		</fieldset>
	);
}
