// The model defaults: the model and thinking level new sessions start with, the thinking level each model
// keeps, and cache warming. They are the CLI's user settings, so the terminal uses them too.
import { type CacheWarming, type ModelDefaults, THINKING_LEVELS, type ThinkingLevel } from "../../shared/models.ts";
import type { StringKey } from "../../shared/strings.ts";
import { useActions } from "../actions.tsx";
import { useT } from "../i18n.tsx";
import { THINKING_KEYS } from "../models/model-text.ts";
import { request } from "../request.ts";

const CACHE_WARMING: ReadonlyArray<{ mode: CacheWarming; label: StringKey }> = [
	{ mode: "off", label: "defaults.warmOff" },
	{ mode: "streaming", label: "defaults.warmRunning" },
	{ mode: "idle", label: "defaults.warmIdle" },
];

export function DefaultsPanel({ defaults }: { defaults: ModelDefaults }) {
	const t = useT();
	const actions = useActions();
	const perModel = Object.entries(defaults.modelThinking);
	const setThinking = (level: ThinkingLevel) =>
		request("settings.setDefaultThinking", { level }).catch(actions.report);
	return (
		<div className="box">
			<div className="set-row" id="setting-default-model">
				<div className="grow">
					<div className="b">{t("defaults.model")}</div>
					<div className="help">{t("defaults.modelHelp")}</div>
				</div>
				<button
					type="button"
					className="btn sm"
					aria-haspopup="dialog"
					onClick={(event) =>
						actions.modelMenu(
							{ kind: "below", rect: event.currentTarget.getBoundingClientRect() },
							{ kind: "default" },
						)
					}
				>
					{defaults.model ? `${defaults.model.provider}/${defaults.model.id}` : t("defaults.notSet")} ▾
				</button>
			</div>
			<div className="set-row" id="setting-default-thinking">
				<div className="grow">
					<div className="b">{t("defaults.thinking")}</div>
					<div className="help">{t("defaults.thinkingHelp")}</div>
				</div>
				<fieldset className="seg" aria-label={t("defaults.thinking")}>
					{THINKING_LEVELS.map((level) => (
						<button
							type="button"
							key={level}
							aria-pressed={defaults.thinking === level}
							onClick={() => setThinking(level)}
						>
							{t(THINKING_KEYS[level])}
						</button>
					))}
				</fieldset>
			</div>
			<div className="set-row" id="setting-model-thinking">
				<div className="grow">
					<div className="b">{t("defaults.perModel")}</div>
					<div className="help">{t("defaults.perModelHelp")}</div>
				</div>
				<span className="mono xs">
					{perModel.length === 0
						? t("defaults.perModelNone")
						: perModel
								.map(
									([key, level]) =>
										`${key.slice(key.indexOf("/") + 1)} → ${t(THINKING_KEYS[level]).toLowerCase()}`,
								)
								.join(" · ")}
				</span>
				<button type="button" className="btn ghost sm" onClick={actions.modelThinking}>
					{t("defaults.edit")}
				</button>
			</div>
			<div className="set-row" id="setting-cache-warming">
				<div className="grow">
					<div className="b">{t("defaults.warming")}</div>
					<div className="help">{t("defaults.warmingHelp")}</div>
				</div>
				<fieldset className="seg" aria-label={t("defaults.warming")}>
					{CACHE_WARMING.map((option) => (
						<button
							type="button"
							key={option.mode}
							aria-pressed={defaults.cacheWarming === option.mode}
							onClick={() => request("settings.setCacheWarming", { mode: option.mode }).catch(actions.report)}
						>
							{t(option.label)}
						</button>
					))}
				</fieldset>
			</div>
		</div>
	);
}
