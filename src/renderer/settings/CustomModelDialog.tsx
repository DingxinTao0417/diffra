// The dialog for one model entry of a models.json provider: its id and display name, the tokens it reads and writes,
// whether it thinks and at which levels, whether it reads images, and what it costs. Adding a model and changing one
// share it. Only the fields below are written: the entry keeps every other field it has, and the file's other entries
// stay as they are (custom-providers.ts writes it). Problems show under the field they belong to, never as a popup.
import { ChevronRight } from "lucide-react";
import { useState } from "react";
import {
	type CustomModel,
	type CustomModelCost,
	type CustomModelEntry,
	THINKING_LEVELS,
	type ThinkingLevel,
} from "../../shared/models.ts";
import type { StringKey } from "../../shared/strings.ts";
import { useT } from "../i18n.tsx";
import { contextText, THINKING_KEYS } from "../models/model-text.ts";
import { request } from "../request.ts";
import { Dialog } from "../ui/Dialog.tsx";
import { Toggle } from "./controls.tsx";

// The context sizes the dialog offers to fill in: what most endpoints take.
const CONTEXT_CHOICES = [8_000, 32_000, 128_000, 200_000, 1_000_000];
// The levels a model that thinks supports unless the dialog says otherwise, which is what the SDK uses.
const DEFAULT_LEVELS: ThinkingLevel[] = ["off", "minimal", "low", "medium", "high"];
const RATE_FIELDS = ["input", "output", "cacheRead", "cacheWrite"] as const;
type RateField = (typeof RATE_FIELDS)[number];

const RATE_LABELS: Record<RateField, StringKey> = {
	input: "customModel.input",
	output: "customModel.output",
	cacheRead: "customModel.cacheRead",
	cacheWrite: "customModel.cacheWrite",
};

/** A whole number from a field, null when it is empty and NaN when it is something else. */
function whole(text: string): number | null {
	const trimmed = text.trim();
	if (trimmed === "") return null;
	return /^\d+$/.test(trimmed) ? Number(trimmed) : Number.NaN;
}

/** A number as its field shows it: an entry that leaves it out says nothing. */
function fieldText(value: number | null | undefined): string {
	return value === null || value === undefined ? "" : String(value);
}

/** A price from a field, null when it is empty and NaN when it is something else. */
function rate(text: string): number | null {
	const trimmed = text.trim();
	if (trimmed === "") return null;
	return /^\d+(\.\d+)?$/.test(trimmed) ? Number(trimmed) : Number.NaN;
}

/**
 * The dialog for a model of `providerId`; `model` is the entry to change, or null to add one. `models` are the
 * provider's entries, whose ids the new one must not repeat.
 */
export function CustomModelDialog({
	providerId,
	models,
	model,
	onClose,
}: {
	providerId: string;
	models: CustomModel[];
	model: CustomModel | null;
	onClose: () => void;
}) {
	const t = useT();
	const [id, setId] = useState(model?.id ?? "");
	const [name, setName] = useState(model?.name ?? "");
	const [context, setContext] = useState(fieldText(model?.contextWindow));
	const [maxTokens, setMaxTokens] = useState(fieldText(model?.maxTokens));
	const [reasoning, setReasoning] = useState(model?.reasoning ?? false);
	const [levels, setLevels] = useState<ThinkingLevel[]>(model?.thinkingLevels ?? DEFAULT_LEVELS);
	const [image, setImage] = useState(model?.image ?? false);
	const [price, setPrice] = useState<Record<RateField, string>>({
		input: fieldText(model?.cost?.input),
		output: fieldText(model?.cost?.output),
		cacheRead: fieldText(model?.cost?.cacheRead),
		cacheWrite: fieldText(model?.cost?.cacheWrite),
	});
	// The price group starts folded: most endpoints are priced by the provider, not in this file.
	const [prices, setPrices] = useState(false);
	// The id's own message waits for the first save: an empty new model says nothing until it is asked to.
	const [tried, setTried] = useState(false);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);

	const idText = id.trim();
	const idProblem =
		idText === ""
			? tried
				? t("customModel.idRequired")
				: null
			: models.some((entry) => entry.id === idText && entry.id !== model?.id)
				? t("customModel.idTaken", { id: idText })
				: null;
	const contextValue = whole(context);
	const contextProblem = contextValue !== null && !Number.isInteger(contextValue) ? t("customModel.positive") : null;
	const maxValue = whole(maxTokens);
	const maxProblem = maxValue !== null && !Number.isInteger(maxValue) ? t("customModel.positive") : null;
	const rates = {
		input: rate(price.input),
		output: rate(price.output),
		cacheRead: rate(price.cacheRead),
		cacheWrite: rate(price.cacheWrite),
	};
	const priceStarted = RATE_FIELDS.some((field) => price[field].trim() !== "");
	const priceBad = RATE_FIELDS.some((field) => {
		const value = rates[field];
		return value !== null && !(Number.isFinite(value) && value >= 0);
	});
	const priceProblem = !priceStarted
		? null
		: RATE_FIELDS.some((field) => price[field].trim() === "")
			? t("customModel.priceAll")
			: priceBad
				? t("customModel.priceBad")
				: null;
	const cost: CustomModelCost | null =
		priceStarted && priceProblem === null
			? {
					input: rates.input ?? 0,
					output: rates.output ?? 0,
					cacheRead: rates.cacheRead ?? 0,
					cacheWrite: rates.cacheWrite ?? 0,
				}
			: null;
	const ready = idProblem === null && contextProblem === null && maxProblem === null && priceProblem === null;

	const save = () => {
		setTried(true);
		if (!ready || busy) return;
		const entry: CustomModelEntry = {
			id: idText,
			name: name.trim() === "" ? null : name.trim(),
			contextWindow: contextValue,
			maxTokens: maxValue,
			reasoning,
			thinkingLevels: reasoning ? THINKING_LEVELS.filter((level) => levels.includes(level)) : [],
			image,
			cost,
		};
		setBusy(true);
		setError(null);
		request("providers.saveCustomModel", { providerId, originalId: model?.id ?? null, model: entry })
			.then(onClose)
			.catch((failure: unknown) => setError(failure instanceof Error ? failure.message : String(failure)))
			.finally(() => setBusy(false));
	};

	const toggleLevel = (level: ThinkingLevel) =>
		setLevels((current) =>
			current.includes(level)
				? current.filter((value) => value !== level)
				: THINKING_LEVELS.filter((value) => value === level || current.includes(value)),
		);

	return (
		<Dialog
			title={model === null ? t("customModel.addTitle") : t("customModel.editTitle", { id: model.id })}
			eyebrow={providerId}
			onClose={onClose}
			footer={
				<>
					<button type="button" className="btn" onClick={onClose}>
						{t("common.cancel")}
					</button>
					<button type="button" className="btn primary" disabled={busy} onClick={save}>
						{t("common.save")}
					</button>
				</>
			}
		>
			<section className="cm-group" aria-label={t("customModel.basic")}>
				<h3 className="cm-title">{t("customModel.basic")}</h3>
				<label className="field">
					<span className="label">{t("customModel.id")}</span>
					<input
						className="input mono"
						value={id}
						maxLength={300}
						placeholder="qwen3-coder"
						onChange={(event) => setId(event.target.value)}
					/>
					{idProblem ? (
						<span className="err xs">{idProblem}</span>
					) : (
						<span className="help">{t("customModel.idHint")}</span>
					)}
				</label>
				<label className="field">
					<span className="label">{t("customModel.displayName")}</span>
					<input
						className="input"
						value={name}
						maxLength={200}
						placeholder={t("customModel.displayNameHint")}
						onChange={(event) => setName(event.target.value)}
					/>
				</label>
				<div className="grid2">
					<div className="field">
						<span className="label">{t("customModel.contextWindow")}</span>
						<span className="cm-num">
							<input
								className="input"
								inputMode="numeric"
								aria-label={t("customModel.contextWindow")}
								value={context}
								onChange={(event) => setContext(event.target.value)}
							/>
							<span className="cm-unit">{t("customModel.tokens")}</span>
						</span>
						{contextProblem !== null && <span className="err xs">{contextProblem}</span>}
					</div>
					<div className="field">
						<span className="label">{t("customModel.maxTokens")}</span>
						<span className="cm-num">
							<input
								className="input"
								inputMode="numeric"
								aria-label={t("customModel.maxTokens")}
								value={maxTokens}
								onChange={(event) => setMaxTokens(event.target.value)}
							/>
							<span className="cm-unit">{t("customModel.tokens")}</span>
						</span>
						{maxProblem !== null && <span className="err xs">{maxProblem}</span>}
					</div>
				</div>
				{/* The sizes most endpoints take, a click away from the field they belong to. */}
				<span className="chips cm-chips">
					{CONTEXT_CHOICES.map((value) => (
						<button
							type="button"
							key={value}
							className={contextValue === value ? "chip on" : "chip"}
							onClick={() => setContext(String(value))}
						>
							{contextText(value)}
						</button>
					))}
				</span>
			</section>

			<section className="cm-group" aria-label={t("customModel.abilities")}>
				<h3 className="cm-title">{t("customModel.abilities")}</h3>
				<div className="cm-row">
					<span className="grow col">
						<span className="b">{t("customModel.reasoning")}</span>
						<span className="help">{t("customModel.reasoningHint")}</span>
					</span>
					<Toggle
						label={t("customModel.reasoning")}
						checked={reasoning}
						onChange={(checked) => {
							setReasoning(checked);
							// A model that only had "off" starts with the levels the SDK gives a thinking model.
							if (checked && !levels.some((level) => level !== "off")) setLevels(DEFAULT_LEVELS);
						}}
					/>
				</div>
				{/* The levels fold out under the switch, opening and closing by its height. */}
				<div className={reasoning ? "cm-more open" : "cm-more"}>
					<div className="col g6">
						<span className="label">{t("customModel.levels")}</span>
						<fieldset className="seg cm-levels" aria-label={t("customModel.levels")}>
							{THINKING_LEVELS.map((level) => (
								<button
									type="button"
									key={level}
									aria-pressed={levels.includes(level)}
									onClick={() => toggleLevel(level)}
								>
									{t(THINKING_KEYS[level])}
								</button>
							))}
						</fieldset>
						<span className="help">{t("customModel.levelsHint")}</span>
					</div>
				</div>
				<div className="cm-row">
					<span className="grow col">
						<span className="b">{t("customModel.image")}</span>
						<span className="help">{t("customModel.imageHint")}</span>
					</span>
					<Toggle label={t("customModel.image")} checked={image} onChange={setImage} />
				</div>
			</section>

			<section className="cm-group" aria-label={t("customModel.price")}>
				<button type="button" className="cm-more-btn" aria-expanded={prices} onClick={() => setPrices(!prices)}>
					<ChevronRight className="caret" size={15} aria-hidden="true" />
					{t("customModel.price")}
				</button>
				{prices && (
					<div className="col g8">
						<div className="grid2">
							{RATE_FIELDS.map((field) => (
								<div className="field" key={field}>
									<span className="label">{t(RATE_LABELS[field])}</span>
									<span className="cm-num">
										<input
											className="input"
											inputMode="decimal"
											aria-label={t(RATE_LABELS[field])}
											value={price[field]}
											onChange={(event) =>
												setPrice((current) => ({ ...current, [field]: event.target.value }))
											}
										/>
										<span className="cm-unit">{t("customModel.perMillion")}</span>
									</span>
								</div>
							))}
						</div>
						{priceProblem !== null && <span className="err xs">{priceProblem}</span>}
					</div>
				)}
			</section>
			{error !== null && <p className="dlg-error">{error}</p>}
		</Dialog>
	);
}
