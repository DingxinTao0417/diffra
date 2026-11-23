// What an extension asks with `select`, `confirm`, `input` or `editor`, docked above the message box. A select
// picks on click or with its number key; a timed request shows when it closes by itself.
import { type KeyboardEvent, useState } from "react";
import type { Decision } from "../../shared/decisions.ts";
import { useT } from "../i18n.tsx";
import type { DecisionProps } from "./DecisionArea.tsx";

type DialogDecision = Extract<Decision, { kind: "select" | "confirm" | "input" | "editor" }>;

export function DialogDock({ decision, badges, answer }: DecisionProps<DialogDecision>) {
	const t = useT();
	const [text, setText] = useState(decision.kind === "editor" ? decision.text : "");
	const submit = () => answer({ kind: "text", value: text });
	const onNumber = (event: KeyboardEvent<HTMLDivElement>) => {
		if (decision.kind !== "select" || !/^[1-9]$/.test(event.key)) return;
		const option = decision.options[Number(event.key) - 1];
		if (option !== undefined) answer({ kind: "select", value: option });
	};
	return (
		<section className="dock" aria-label={decision.title}>
			<div className="dock-h">
				<span className="pre-line">{decision.title}</span>
				<span className="sp" />
				{badges}
			</div>
			{decision.kind === "select" && (
				// Number keys pick an option, as the numbers on them say.
				// biome-ignore lint/a11y/noStaticElementInteractions: the options inside are buttons
				<div className="dock-b options" onKeyDown={onNumber}>
					{decision.options.map((option, index) => (
						<button
							type="button"
							key={option}
							className="aopt"
							data-autofocus={index === 0 ? true : undefined}
							onClick={() => answer({ kind: "select", value: option })}
						>
							<span className="anum">{index + 1}</span>
							<span className="pre-line">{option}</span>
						</button>
					))}
				</div>
			)}
			{decision.kind === "confirm" && (
				<>
					{decision.message && (
						<div className="dock-b">
							<p className="sm muted pre-line">{decision.message}</p>
						</div>
					)}
					<div className="dock-f">
						<span className="sp" />
						<button
							type="button"
							className="btn sm"
							onClick={() => answer({ kind: "confirm", confirmed: false })}
						>
							{t("decision.no")}
						</button>
						<button
							type="button"
							className="btn sm primary"
							onClick={() => answer({ kind: "confirm", confirmed: true })}
						>
							{t("decision.yes")}
						</button>
					</div>
				</>
			)}
			{(decision.kind === "input" || decision.kind === "editor") && (
				<>
					<div className="dock-b">
						{decision.kind === "input" ? (
							<input
								className="input"
								data-autofocus
								aria-label={decision.title}
								placeholder={decision.placeholder ?? undefined}
								value={text}
								onChange={(event) => setText(event.target.value)}
								onKeyDown={(event) => {
									if (event.key === "Enter" && !event.nativeEvent.isComposing) submit();
								}}
							/>
						) : (
							<textarea
								className="input"
								data-autofocus
								aria-label={decision.title}
								value={text}
								onChange={(event) => setText(event.target.value)}
							/>
						)}
					</div>
					<div className="dock-f">
						<span className="sp" />
						<button type="button" className="btn sm" onClick={() => answer({ kind: "dismiss" })}>
							{t("common.cancel")}
						</button>
						<button type="button" className="btn sm primary" onClick={submit}>
							{decision.kind === "input" ? t("common.ok") : t("common.save")}
						</button>
					</div>
				</>
			)}
		</section>
	);
}
