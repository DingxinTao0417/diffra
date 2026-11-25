// The model menu: the models of signed-in providers in a list grouped by provider, with a search box on top and
// Add models at the bottom. A card beside the list shows the highlighted model: what it can do, its context
// window and price, its thinking level, and Set as default. Opened from the composer's model control (Ctrl L)
// and from Default model in Settings. It shows the cached list at once and refreshes the catalogs over the
// network while it is open, as the CLI's /model does.
import { Box, Check, CircleCheck, Search, Settings } from "lucide-react";
import { Fragment, type KeyboardEvent, useEffect, useLayoutEffect, useRef, useState } from "react";
import {
	type CatalogRefresh,
	type CustomModel,
	type ModelRef,
	type ModelSummary,
	modelKey,
	type ThinkingLevel,
} from "../../shared/models.ts";
import { useActions } from "../actions.tsx";
import { useT } from "../i18n.tsx";
import { request } from "../request.ts";
import { CustomModelDialog } from "../settings/CustomModelDialog.tsx";
import { useModels, useSession } from "../streams.ts";
import { Popover, type PopoverAnchor } from "../ui/Popover.tsx";
import { same } from "./ModelTable.tsx";
import { contextText, priceText, THINKING_KEYS, thinks } from "./model-text.ts";

/** What picking a model does: switch a session, choose the new session's model, or set the default. */
export type ModelMenuTarget =
	| { kind: "session"; sessionId: string }
	| { kind: "new"; current: ModelRef | null; pick: (model: ModelSummary) => void }
	| { kind: "default" };

export function ModelMenu({
	anchor,
	target,
	onClose,
}: {
	anchor: PopoverAnchor;
	target: ModelMenuTarget;
	onClose: () => void;
}) {
	const t = useT();
	const actions = useActions();
	const catalog = useModels();
	const sessionId = target.kind === "session" ? target.sessionId : null;
	const session = useSession(sessionId);
	const [models, setModels] = useState<ModelSummary[] | null>(null);
	// Null while the catalogs refresh.
	const [refresh, setRefresh] = useState<CatalogRefresh | null>(null);
	const [query, setQuery] = useState("");
	const [highlight, setHighlight] = useState<ModelRef | null>(null);
	const [error, setError] = useState<string | null>(null);
	const showError = (failure: unknown) => setError(failure instanceof Error ? failure.message : String(failure));
	const list = useRef<HTMLDivElement>(null);
	const card = useRef<HTMLElement>(null);
	// The model config dialog, open over the menu; the menu keeps its place under it until it closes.
	const [config, setConfig] = useState(false);

	useEffect(() => {
		let current = true;
		const fail = (failure: unknown) => {
			if (current) setError(failure instanceof Error ? failure.message : String(failure));
		};
		const list = () =>
			request("models.list", { sessionId }).then((found) => {
				if (current) setModels(found);
			});
		list().catch(fail);
		request("models.refresh", { sessionId })
			.then((result) => {
				if (!current) return;
				setRefresh(result);
				return list();
			})
			.catch((failure: unknown) => {
				if (current) setRefresh({ kind: "failed", providers: [] });
				fail(failure);
			});
		return () => {
			current = false;
		};
	}, [sessionId]);

	const defaults = catalog?.defaults ?? null;
	const defaultModel = defaults?.model ?? null;
	const current =
		target.kind === "session"
			? (session?.model ?? null)
			: target.kind === "new"
				? (target.current ?? defaultModel)
				: defaultModel;
	const customProviders = new Set(catalog?.custom.kind === "ok" ? catalog.custom.providers.map(({ id }) => id) : []);
	// Grouped by provider; the catalog's order within a provider.
	const sorted = [...(models ?? [])].sort((a, b) => a.provider.localeCompare(b.provider));
	const needle = query.trim().toLowerCase();
	const shown = needle
		? sorted.filter((model) =>
				`${model.provider} ${model.providerName} ${model.id} ${model.name}`.toLowerCase().includes(needle),
			)
		: sorted;
	const active =
		shown.find((model) => same(model, highlight)) ?? shown.find((model) => same(model, current)) ?? shown[0];
	// A model of a custom provider: its models.json entry holds what the card shows and the dialog edits.
	const customProvider =
		active === undefined || catalog?.custom.kind !== "ok"
			? null
			: (catalog.custom.providers.find(({ id }) => id === active.provider) ?? null);
	const entry = active === undefined ? null : (customProvider?.models.find(({ id }) => id === active.id) ?? null);

	const use = (model: ModelSummary) => {
		const ref = { provider: model.provider, id: model.id };
		switch (target.kind) {
			case "session":
				request("session.setModel", { sessionId: target.sessionId, model: ref }).then(onClose).catch(showError);
				return;
			case "new":
				target.pick(model);
				onClose();
				return;
			case "default":
				request("models.setDefault", { model: ref }).then(onClose).catch(showError);
				return;
		}
	};

	const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
		const index = active ? shown.indexOf(active) : -1;
		if (event.key === "ArrowDown") setHighlight(shown[Math.min(shown.length - 1, index + 1)] ?? null);
		else if (event.key === "ArrowUp") setHighlight(shown[Math.max(0, index - 1)] ?? null);
		else if (event.key === "Enter" && !event.nativeEvent.isComposing && active) use(active);
		else return;
		event.preventDefault();
	};

	// The level shown for the highlighted model: the session's own when the session uses it, else its default.
	const activeThinking: ThinkingLevel | null = !active
		? null
		: session?.model && same(active, session.model)
			? session.thinking
			: (defaults?.modelThinking[modelKey(active)] ?? defaults?.thinking ?? null);
	const setThinking = (model: ModelSummary, level: ThinkingLevel) => {
		request("models.setThinking", { model: { provider: model.provider, id: model.id }, level, sessionId }).catch(
			showError,
		);
	};

	// The highlighted row stays in view as the arrow keys move it, and the card sits beside it: right of the
	// list, or left of it when the window ends there, and never past the window's top or bottom.
	const activeKey = active ? modelKey(active) : null;
	// biome-ignore lint/correctness/useExhaustiveDependencies: placed again when the highlighted model or the list changes
	useLayoutEffect(() => {
		const row = list.current?.querySelector<HTMLElement>("[aria-selected=true]");
		const box = card.current;
		const menu = list.current?.parentElement;
		if (!row || !box || !menu) return;
		row.scrollIntoView({ block: "nearest" });
		const place = () => {
			const around = menu.getBoundingClientRect();
			const { width, height } = box.getBoundingClientRect();
			const top = Math.min(row.getBoundingClientRect().top, window.innerHeight - height - CARD_MARGIN);
			const fitsRight = around.right + CARD_GAP + width <= window.innerWidth - CARD_MARGIN;
			box.style.top = `${Math.max(CARD_MARGIN, top) - around.top}px`;
			box.style.left = fitsRight ? `${around.width + CARD_GAP}px` : `${-width - CARD_GAP}px`;
			// As the menu, which is hidden until it has its own place.
			box.style.visibility = "inherit";
		};
		place();
		// Again once the menu has moved to its place, which decides the card's side.
		const frame = requestAnimationFrame(place);
		return () => cancelAnimationFrame(frame);
	}, [activeKey, models, refresh, anchor]);

	return (
		<Popover
			anchor={anchor}
			label={t("models.menu")}
			className="model-menu"
			// A press in the dialog over the menu is outside the menu, and must not take the menu away.
			onClose={() => {
				if (!config) onClose();
			}}
		>
			<div className="mm-search">
				<Search size={15} strokeWidth={1.7} aria-hidden="true" />
				<input
					// biome-ignore lint/a11y/noAutofocus: the menu opens to type a model's name
					autoFocus
					aria-label={t("models.search")}
					placeholder={t("models.search")}
					value={query}
					onChange={(event) => setQuery(event.target.value)}
					onKeyDown={onKeyDown}
				/>
			</div>
			<RefreshStatus refresh={refresh} />
			{error && <p className="note err mm-note">{error}</p>}
			{models?.length === 0 && (
				<div className="note col mm-note">
					<span className="b">{t("models.noneTitle")}</span>
					<span>{t("models.noneBody")}</span>
				</div>
			)}
			<div ref={list} className="mm-list" role="listbox" aria-label={t("models.list")}>
				{shown.map((model, index) => {
					const on = active !== undefined && same(model, active);
					return (
						<Fragment key={modelKey(model)}>
							{model.provider !== shown[index - 1]?.provider && (
								<div className="mm-group" aria-hidden="true">
									{model.providerName}
									{customProviders.has(model.provider) && ` · ${t("models.customProvider")}`}
								</div>
							)}
							<button
								type="button"
								role="option"
								aria-selected={on}
								className={on ? "mm-row on" : "mm-row"}
								onMouseEnter={() => setHighlight(model)}
								onClick={() => use(model)}
							>
								<Box size={15} strokeWidth={1.6} aria-hidden="true" />
								<span className="grow ell">{model.id}</span>
								{same(model, defaultModel) && <span className="xs faint">{t("models.default")}</span>}
								{same(model, current) && (
									<Check
										className="ok"
										size={15}
										strokeWidth={2}
										role="img"
										aria-label={t("models.current")}
									/>
								)}
							</button>
						</Fragment>
					);
				})}
			</div>
			{models !== null && models.length > 0 && shown.length === 0 && (
				<p className="xs faint mm-note">{t("models.noMatch")}</p>
			)}
			<hr className="pop-sep" />
			<button
				type="button"
				className="mm-row mm-add"
				onClick={() => {
					onClose();
					actions.signIn();
				}}
			>
				<Settings size={15} strokeWidth={1.6} aria-hidden="true" />
				{t("models.add")}
			</button>
			{active && (
				<section ref={card} className="mm-card" aria-label={active.id}>
					{entry !== null ? (
						<dl className="mm-facts">
							<dt>{t("models.context")}</dt>
							<dd>{entry.contextWindow === null ? t("models.unset") : contextText(entry.contextWindow)}</dd>
							<dt>{t("customModel.maxTokens")}</dt>
							<dd>{entry.maxTokens === null ? t("models.unset") : contextText(entry.maxTokens)}</dd>
							<dt>{t("models.abilityThinking")}</dt>
							<dd>{entry.reasoning ? levelNames(entry.thinkingLevels, t) : t("models.unsupported")}</dd>
							<dt>{t("models.imagesFact")}</dt>
							<dd>{entry.image ? t("models.yes") : t("models.no")}</dd>
							<dt>{t("models.priceFact")}</dt>
							<dd>
								{entry.cost === null
									? t("models.unset")
									: priceText({ input: entry.cost.input, output: entry.cost.output })}
							</dd>
						</dl>
					) : (
						<>
							{(active.image || thinks(active)) && <span className="b">{t("models.abilities")}</span>}
							{active.image && <Ability label={t("models.abilityImage")} />}
							{thinks(active) && <Ability label={t("models.abilityThinking")} />}
							<dl className="mm-facts">
								<dt>{t("models.context")}</dt>
								<dd>{contextText(active.contextWindow)}</dd>
								<dt>{t("models.price")}</dt>
								<dd>{priceText(active.price)}</dd>
							</dl>
						</>
					)}
					{thinks(active) && (
						<>
							<hr className="pop-sep" />
							<span className="b">{t("models.thinkingLevel")}</span>
							<fieldset className="seg" aria-label={t("models.thinkingLevel")}>
								{active.thinkingLevels.map((level) => (
									<button
										type="button"
										key={level}
										aria-pressed={level === activeThinking}
										onClick={() => setThinking(active, level)}
									>
										{t(THINKING_KEYS[level])}
									</button>
								))}
							</fieldset>
							<span className="xs faint">{t("models.thinkingHint")}</span>
						</>
					)}
					{entry !== null && (
						<button type="button" className="btn sm" onClick={() => setConfig(true)}>
							{t("models.editConfig")}
						</button>
					)}
					{target.kind !== "default" && (
						<>
							<hr className="pop-sep" />
							<button
								type="button"
								className="btn sm"
								disabled={same(active, defaultModel)}
								onClick={() => {
									request("models.setDefault", { model: { provider: active.provider, id: active.id } }).catch(
										showError,
									);
								}}
							>
								{t("models.setDefault")}
							</button>
						</>
					)}
				</section>
			)}
			{config && customProvider !== null && entry !== null && (
				<CustomModelDialog
					providerId={customProvider.id}
					models={customProvider.models}
					model={entry}
					onClose={() => setConfig(false)}
				/>
			)}
		</Popover>
	);
}

/** The thinking levels a custom model offers, without "off": "low · medium · high". */
function levelNames(levels: CustomModel["thinkingLevels"], t: ReturnType<typeof useT>): string {
	return levels
		.filter((level) => level !== "off")
		.map((level) => t(THINKING_KEYS[level]))
		.join(" · ");
}

// The card's distance from the list, and from the window's edges.
const CARD_GAP = 6;
const CARD_MARGIN = 8;

function Ability({ label }: { label: string }) {
	return (
		<span className="mm-able">
			<CircleCheck size={15} strokeWidth={1.8} aria-hidden="true" />
			{label}
		</span>
	);
}

function RefreshStatus({ refresh }: { refresh: CatalogRefresh | null }) {
	const t = useT();
	if (refresh === null) {
		return (
			<div className="row xs faint mm-note">
				<span className="spin" />
				<span className="grow">{t("models.refreshing")}</span>
			</div>
		);
	}
	switch (refresh.kind) {
		case "done":
			return null;
		case "timed-out":
			return <p className="xs warn mm-note">{t("models.refreshTimedOut")}</p>;
		case "failed":
			if (refresh.providers.length === 0) return null;
			return (
				<p className="xs warn mm-note">
					{refresh.providers.length === 1
						? t("models.refreshFailedOne", { provider: refresh.providers[0] ?? "" })
						: t("models.refreshFailedMany", {
								count: String(refresh.providers.length),
								providers: refresh.providers.join(", "),
							})}
				</p>
			);
	}
}
