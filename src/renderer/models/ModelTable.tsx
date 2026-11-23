// A list of models laid out as the canvas table: model and provider, context window, price in and out per
// million tokens, and what it can do. The current model has a check; one row is highlighted for the keyboard.
// The model menu uses it, and the sign-in success screen to pick a default model.
import { useEffect, useRef } from "react";
import { type ModelRef, type ModelSummary, modelKey } from "../../shared/models.ts";
import { useT } from "../i18n.tsx";
import { contextText, priceText, thinks } from "./model-text.ts";

export function ModelTable({
	models,
	label,
	highlighted,
	current,
	defaultModel,
	customProviders,
	onUse,
}: {
	models: ModelSummary[];
	label: string;
	highlighted: ModelRef | null;
	current: ModelRef | null;
	defaultModel: ModelRef | null;
	/** Ids of the providers that come from models.json. */
	customProviders: ReadonlySet<string>;
	onUse: (model: ModelSummary) => void;
}) {
	const t = useT();
	const list = useRef<HTMLDivElement>(null);

	// Keep the highlighted row in view as the arrow keys move it.
	const highlightedKey = highlighted && modelKey(highlighted);
	useEffect(() => {
		if (highlightedKey) list.current?.querySelector("[aria-selected=true]")?.scrollIntoView({ block: "nearest" });
	}, [highlightedKey]);

	return (
		<div ref={list} className="mtable" role="listbox" aria-label={label}>
			<div className="mrow mhead" aria-hidden="true">
				<span>{t("models.model")}</span>
				<span>{t("models.context")}</span>
				<span>{t("models.price")}</span>
				<span>{t("models.can")}</span>
			</div>
			{models.map((model) => {
				const on = same(model, highlighted);
				return (
					<button
						type="button"
						key={`${model.provider}/${model.id}`}
						role="option"
						aria-selected={on}
						className={on ? "mrow on" : "mrow"}
						onClick={() => onUse(model)}
					>
						<span className="mname">
							<span className="b ell">
								{model.id}
								{same(model, current) && <span className="accent"> ✓</span>}
							</span>
							<span className="xs faint ell">
								{model.provider}
								{same(model, defaultModel) && ` · ${t("models.default")}`}
								{customProviders.has(model.provider) && ` · ${t("models.customProvider")}`}
							</span>
						</span>
						<span>{contextText(model.contextWindow)}</span>
						<span>{priceText(model.price)}</span>
						<span className="row g4">
							{thinks(model) && <span className="badge">{t("models.think")}</span>}
							{model.image && <span className="badge">{t("models.image")}</span>}
						</span>
					</button>
				);
			})}
		</div>
	);
}

/** Whether the model is the one `ref` names. */
export function same(model: ModelRef, ref: ModelRef | null): boolean {
	return ref !== null && model.provider === ref.provider && model.id === ref.id;
}
