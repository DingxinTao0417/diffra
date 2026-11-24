// What a run used, in the row under its reply: one short line ("42s · claude-opus-5-5 · High · 12.3k tokens ·
// $0.08 · 85 tok/s") that opens a breakdown while it is pointed at or has the focus: the requests and the models
// that answered them, the tokens by kind, model and tool time, the time to the first token, and the cost with where
// the number comes from. A run with a request that reported no usage shows its time and model only, and says so.
import { type ReactNode, useId, useState } from "react";
import type { RunModel, RunUsage } from "../../shared/session.ts";
import type { StringKey } from "../../shared/strings.ts";
import { useT } from "../i18n.tsx";
import { THINKING_KEYS } from "../models/model-text.ts";
import { duration } from "../time.ts";

type Translate = (key: StringKey, values?: Record<string, string>) => string;

// The breakdown opens over the line when there is this much room above it in the conversation, else under it.
const CARD_ROOM = 300;

export function RunUsageLine({ usage }: { usage: RunUsage }) {
	const t = useT();
	const id = useId();
	const [side, setSide] = useState<"above" | "below" | null>(null);
	const line = usageLine(usage, t);
	if (line === "") return null;
	const open = (target: HTMLElement) => {
		const top = target.closest(".session-scroll")?.getBoundingClientRect().top ?? 0;
		setSide(target.getBoundingClientRect().top - top > CARD_ROOM ? "above" : "below");
	};
	return (
		// The wrapper only follows the pointer and the focus of the button inside it.
		// biome-ignore lint/a11y/noStaticElementInteractions: see above
		<span
			className="usage"
			onMouseEnter={(event) => open(event.currentTarget)}
			onMouseLeave={() => setSide(null)}
			onFocus={(event) => open(event.currentTarget)}
			onBlur={() => setSide(null)}
			onKeyDown={(event) => {
				if (event.key === "Escape") setSide(null);
			}}
		>
			<button type="button" className="usage-line" aria-describedby={side ? id : undefined}>
				{line}
			</button>
			{side && (
				<span id={id} className={`usage-card ${side}`} role="tooltip">
					<span className="usage-t">{t("usage.label")}</span>
					{usageRows(usage, t).map(([label, value]) => (
						<span key={label} className="usage-row">
							<span className="faint">{label}</span>
							<span>{value}</span>
						</span>
					))}
					{usage.tokens === null && <span className="usage-note">{t("usage.incomplete")}</span>}
				</span>
			)}
		</span>
	);
}

// The line: only what is whole. Speed is output tokens over the model's own time.
function usageLine(usage: RunUsage, t: Translate): string {
	const parts: string[] = [];
	if (usage.wallMs !== null) parts.push(duration(usage.wallMs, t));
	const last = usage.models.at(-1);
	if (last) {
		parts.push(usage.models.length > 1 ? `${last.id} +${usage.models.length - 1}` : last.id);
		if (last.thinking && last.thinking !== "off") parts.push(t(THINKING_KEYS[last.thinking]));
	}
	const tokens = usage.tokens;
	if (tokens) {
		parts.push(t("usage.tokens", { count: shortCount(tokens.total) }));
		if (tokens.cost > 0) parts.push(tokens.cost < 0.01 ? "<$0.01" : `$${tokens.cost.toFixed(2)}`);
		if (usage.modelMs && tokens.output > 0) {
			const speed = tokens.output / (usage.modelMs / 1000);
			parts.push(t("usage.speed", { count: speed < 10 ? speed.toFixed(1) : String(Math.round(speed)) }));
		}
	}
	return parts.join(" · ");
}

// The breakdown's rows, each a label and its value; rows without a number to show are left out.
function usageRows(usage: RunUsage, t: Translate): Array<[string, ReactNode]> {
	const rows: Array<[string, ReactNode]> = [];
	const requests = usage.models.reduce((sum, model) => sum + model.requests, 0);
	rows.push([t("usage.requests"), String(requests)]);
	if (usage.models.length > 1 || usage.models.some((model) => model.thinking && model.thinking !== "off")) {
		rows.push([
			t(usage.models.length > 1 ? "usage.models" : "usage.model"),
			usage.models.map((model) => modelText(model, usage.models.length > 1, t)).join(", "),
		]);
	}
	const tokens = usage.tokens;
	if (tokens) {
		rows.push([t("usage.input"), count(tokens.input)]);
		rows.push([t("usage.cacheRead"), count(tokens.cacheRead)]);
		rows.push([t("usage.cacheWrite"), count(tokens.cacheWrite)]);
		rows.push([
			t("usage.output"),
			tokens.reasoning === null
				? count(tokens.output)
				: t("usage.reasoning", { output: count(tokens.output), reasoning: count(tokens.reasoning) }),
		]);
	}
	if (usage.wallMs !== null) rows.push([t("usage.wall"), duration(usage.wallMs, t)]);
	if (usage.modelMs !== null) rows.push([t("usage.modelTime"), duration(usage.modelMs, t)]);
	if (usage.toolMs > 0) rows.push([t("usage.toolTime"), duration(usage.toolMs, t)]);
	if (usage.firstTokenMs !== null) rows.push([t("usage.firstToken"), duration(usage.firstTokenMs, t)]);
	if (tokens) {
		// Small costs keep the digits that tell them apart.
		const cost = `$${tokens.cost.toFixed(tokens.cost < 1 ? 4 : 2)}`;
		rows.push([t("usage.cost"), t(tokens.costReported ? "usage.costReported" : "usage.costEstimated", { cost })]);
	}
	return rows;
}

// "claude-opus-5-5 · High × 3": the level when the model thought, the requests when several models answered.
function modelText(model: RunModel, counted: boolean, t: Translate): string {
	const name =
		model.thinking && model.thinking !== "off" ? `${model.id} · ${t(THINKING_KEYS[model.thinking])}` : model.id;
	return counted ? `${name} × ${model.requests}` : name;
}

// 850, 12.3k, 1.2M.
function shortCount(tokens: number): string {
	if (tokens < 1000) return String(tokens);
	if (tokens < 1_000_000) return `${Number((tokens / 1000).toFixed(1))}k`;
	return `${Number((tokens / 1_000_000).toFixed(2))}M`;
}

function count(tokens: number): string {
	return tokens.toLocaleString("en-US");
}
