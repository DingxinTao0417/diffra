// The model menu: the models of signed-in providers with context, price and capabilities, the thinking
// level of the highlighted model, and Set as default. Opened from the composer's model control (Ctrl L), from
// "with <model>" on the new-session page, and from Default model in Settings. It shows the cached list at
// once and refreshes the catalogs over the network while it is open, as the CLI's /model does.
import { type KeyboardEvent, useEffect, useState } from "react";
import {
	type CatalogRefresh,
	type ModelRef,
	type ModelSummary,
	modelKey,
	type ThinkingLevel,
} from "../../shared/models.ts";
import { useActions } from "../actions.tsx";
import { useT } from "../i18n.tsx";
import { request } from "../request.ts";
import { useModels, useSession } from "../streams.ts";
import { Popover, type PopoverAnchor } from "../ui/Popover.tsx";
import { ModelTable, same } from "./ModelTable.tsx";
import { THINKING_KEYS, thinks } from "./model-text.ts";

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
	// The current model first, then the default, then by provider; the catalog's order within a provider.
	const rank = (model: ModelSummary) => (same(model, current) ? 0 : same(model, defaultModel) ? 1 : 2);
	const sorted = [...(models ?? [])].sort((a, b) => rank(a) - rank(b) || a.provider.localeCompare(b.provider));
	const needle = query.trim().toLowerCase();
	const shown = needle
		? sorted.filter((model) =>
				`${model.provider} ${model.providerName} ${model.id} ${model.name}`.toLowerCase().includes(needle),
			)
		: sorted;
	const active =
		shown.find((model) => same(model, highlight)) ?? shown.find((model) => same(model, current)) ?? shown[0];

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

	return (
		<Popover anchor={anchor} label={t("models.menu")} className="model-menu" onClose={onClose}>
			<div className="row mm-sec">
				<input
					className="input"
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
			{models?.length === 0 ? (
				<div className="note row wrap mm-note">
					<span className="b">{t("models.noneTitle")}</span>
					<span className="grow">{t("models.noneBody")}</span>
					<button
						type="button"
						className="btn sm primary"
						onClick={() => {
							onClose();
							actions.signIn();
						}}
					>
						{t("models.signIn")}
					</button>
				</div>
			) : (
				<ModelTable
					models={shown}
					label={t("models.list")}
					highlighted={active ?? null}
					current={current}
					defaultModel={defaultModel}
					customProviders={customProviders}
					onUse={use}
				/>
			)}
			{models !== null && models.length > 0 && shown.length === 0 && (
				<p className="xs faint mm-note">{t("models.noMatch")}</p>
			)}
			{active && (
				<div className="col g4 mm-sec mm-line">
					<div className="row">
						<span className="b sm grow">{t("models.thinking")}</span>
						<span className="xs faint">
							{thinks(active)
								? t("models.supports", {
										model: active.id,
										from: t(THINKING_KEYS[active.thinkingLevels[0] ?? "off"]).toLowerCase(),
										to: t(THINKING_KEYS[active.thinkingLevels.at(-1) ?? "off"]).toLowerCase(),
									})
								: t("models.noThinking", { model: active.id })}
						</span>
					</div>
					{thinks(active) && (
						<>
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
				</div>
			)}
			<div className="row wrap mm-sec mm-line">
				<span className="xs faint grow">
					{t(
						target.kind === "session"
							? "models.enterSession"
							: target.kind === "new"
								? "models.enterNew"
								: "models.enterDefault",
					)}
				</span>
				{target.kind !== "default" && (
					<button
						type="button"
						className="btn sm"
						disabled={!active || same(active, defaultModel)}
						onClick={() => {
							if (!active) return;
							request("models.setDefault", { model: { provider: active.provider, id: active.id } }).catch(
								showError,
							);
						}}
					>
						{t("models.setDefault")}
					</button>
				)}
				<button
					type="button"
					className="btn sm ghost"
					onClick={() => {
						onClose();
						actions.signIn();
					}}
				>
					{t("models.signInMore")}
				</button>
			</div>
		</Popover>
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
