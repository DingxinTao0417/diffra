// How models read in the interface: thinking level names, the composer's model control, context sizes and
// prices.
import type { ModelSummary, ThinkingLevel } from "../../shared/models.ts";
import type { StringKey } from "../../shared/strings.ts";

type Translate = (key: StringKey, values?: Record<string, string>) => string;

export const THINKING_KEYS: Record<ThinkingLevel, StringKey> = {
	off: "thinking.off",
	minimal: "thinking.minimal",
	low: "thinking.low",
	medium: "thinking.medium",
	high: "thinking.high",
	xhigh: "thinking.xhigh",
	max: "thinking.max",
};

/** Whether the model has levels to pick beyond "off". */
export function thinks(model: Pick<ModelSummary, "thinkingLevels">): boolean {
	return model.thinkingLevels.length > 1;
}

/** "claude-opus-5-5 · High", or the id alone for a model that does not think or a level not known yet. */
export function modelControlText(model: ModelSummary, thinking: ThinkingLevel | null, t: Translate): string {
	return thinks(model) && thinking ? `${model.id} · ${t(THINKING_KEYS[thinking])}` : model.id;
}

/** 200000 tokens read "200k", a million "1M". */
export function contextText(tokens: number): string {
	if (tokens >= 1_000_000) return `${Number((tokens / 1_000_000).toFixed(1))}M`;
	return `${Math.round(tokens / 1000)}k`;
}

/** "15 / 75" dollars in and out per million tokens; "—" without a price. */
export function priceText(price: ModelSummary["price"]): string {
	if (!price) return "—";
	const amount = (value: number) => String(Number(value.toFixed(2)));
	return `${amount(price.input)} / ${amount(price.output)}`;
}
