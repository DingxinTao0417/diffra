// Settings › Memory: the auto memory settings, read-only until the SDK has setters for them, and what the board's
// memory list, Remember, Forget and Consolidate now wait for: the SDK sharing its memory store with apps (proposed
// core prerequisite C38). In a session the CLI's memory commands work meanwhile.
import { useCallback } from "react";
import { useT } from "../i18n.tsx";
import { request } from "../request.ts";
import {
	Page,
	PageHeader,
	type PageProps,
	SettingRow,
	SettingsSection,
	SharedText,
	SharedToggle,
	useFieldFocus,
	usePageData,
} from "./controls.tsx";

export function MemoryPage({ field }: PageProps) {
	const t = useT();
	const load = useCallback(() => request("settings.shared", { folder: null }), []);
	const { data: view, error } = usePageData(load);
	useFieldFocus(field, view !== null);
	return (
		<Page error={error}>
			<PageHeader title={t("settings.memory")} />
			{view && (
				<>
					<SettingsSection title={t("memory.settings")}>
						<div className="box">
							<SettingRow id="memory-auto" label={t("memory.auto")} help={t("memory.autoHelp")} readOnly>
								<SharedToggle
									setting={view.settings.memoryAuto}
									scope="user"
									label={t("memory.auto")}
									fallback
								/>
							</SettingRow>
							<SettingRow id="memory-dream" label={t("memory.dream")} help={t("memory.dreamHelp")} readOnly>
								<SharedToggle
									setting={view.settings.memoryDream}
									scope="user"
									label={t("memory.dream")}
									fallback
								/>
							</SettingRow>
							<SettingRow id="memory-limits" label={t("memory.limits")} help={t("memory.limitsHelp")} readOnly>
								<SharedText
									setting={view.settings.memoryTurns}
									scope="user"
									label={t("memory.turns")}
									placeholder={t("settings.default")}
									className="input tiny"
								/>
								<SharedText
									setting={view.settings.memoryMinutes}
									scope="user"
									label={t("memory.minutes")}
									placeholder={t("settings.default")}
									className="input tiny"
								/>
							</SettingRow>
						</div>
					</SettingsSection>
					<p className="xs muted">{t("memory.defaultsNote", { file: view.userFile })}</p>
					<p className="note sm">{t("memory.listNote")}</p>
				</>
			)}
		</Page>
	);
}
