// Default thinking per model: the level each model of a signed-in provider starts with when a session
// switches to it. "Default" removes the model's own level, so the default thinking level applies.
import { modelKey, THINKING_LEVELS } from "../../shared/models.ts";
import { useActions } from "../actions.tsx";
import { useT } from "../i18n.tsx";
import { THINKING_KEYS, thinks } from "../models/model-text.ts";
import { request } from "../request.ts";
import { useModels } from "../streams.ts";
import { Dialog } from "../ui/Dialog.tsx";

export function ModelThinkingDialog({ onClose }: { onClose: () => void }) {
	const t = useT();
	const actions = useActions();
	const snapshot = useModels();
	const levels = snapshot?.defaults.modelThinking ?? {};
	return (
		<Dialog
			title={t("perModel.title")}
			subtitle={<span className="xs faint">{t("perModel.help")}</span>}
			wide
			onClose={onClose}
			footer={
				<button type="button" className="btn primary" onClick={onClose}>
					{t("common.close")}
				</button>
			}
		>
			{snapshot?.models.length === 0 && <p className="faint">{t("models.noneBody")}</p>}
			<ul className="list box">
				{snapshot?.models.map((model) => {
					const ref = { provider: model.provider, id: model.id };
					const label = t("perModel.for", { model: model.id });
					return (
						<li key={modelKey(ref)} className="li">
							<span className="grow ell">
								{model.id} <span className="faint">{model.provider}</span>
							</span>
							{thinks(model) ? (
								<select
									className="input select-sm"
									aria-label={label}
									value={levels[modelKey(ref)] ?? ""}
									onChange={(event) => {
										const level = THINKING_LEVELS.find((value) => value === event.target.value);
										const done = level
											? request("models.setThinking", { model: ref, level, sessionId: null })
											: request("models.clearThinking", { model: ref });
										done.catch(actions.report);
									}}
								>
									<option value="">{t("perModel.default")}</option>
									{model.thinkingLevels.map((level) => (
										<option key={level} value={level}>
											{t(THINKING_KEYS[level])}
										</option>
									))}
								</select>
							) : (
								<span className="xs faint">{t("perModel.none")}</span>
							)}
						</li>
					);
				})}
			</ul>
		</Dialog>
	);
}
