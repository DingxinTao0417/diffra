// Settings › Appearance: light, dark or the system's mode, the accent, the interface and code fonts (the desktop's own
// settings) and the density, which is the CLI's `outputPad`. Theme files wait for the SDK to list themes for apps
// (proposed core prerequisite C35): the page names the theme the terminal uses and where theme files live.
import { useCallback } from "react";
import {
	ACCENTS,
	type Accent,
	CODE_FONTS,
	type CodeFont,
	type DesktopChange,
	UI_FONTS,
	type UiFont,
} from "../../shared/settings.ts";
import type { StringKey } from "../../shared/strings.ts";
import { useT } from "../i18n.tsx";
import { request } from "../request.ts";
import { useDesktopSettings } from "../streams.ts";
import {
	Choice,
	Page,
	PageHeader,
	type PageProps,
	SettingRow,
	SettingsSection,
	useFieldFocus,
	usePageData,
} from "./controls.tsx";

/** The accents' swatches, as the canvas draws them. */
export const ACCENT_COLORS: Record<Accent, string> = {
	violet: "#7C3AED",
	cyan: "#0E7490",
	pink: "#BE185D",
	blue: "#2563EB",
};
const ACCENT_KEYS: Record<Accent, StringKey> = {
	violet: "appearance.violet",
	cyan: "appearance.cyan",
	pink: "appearance.pink",
	blue: "appearance.blue",
};
const UI_FONT_KEYS: Record<UiFont, StringKey> = { inter: "appearance.inter", system: "appearance.systemUi" };
const CODE_FONT_KEYS: Record<CodeFont, StringKey> = {
	jetbrains: "appearance.jetbrains",
	cascadia: "appearance.cascadia",
	sf: "appearance.sf",
};

export function AppearancePage({ field }: PageProps) {
	const t = useT();
	const desktop = useDesktopSettings();
	const load = useCallback(() => request("settings.shared", { folder: null }), []);
	const { data: view, error, reload, fail } = usePageData(load);
	useFieldFocus(field, view !== null && desktop !== null);
	const setDesktop = (change: DesktopChange) => request("settings.setDesktop", { change }).catch(fail);
	return (
		<Page error={error}>
			<PageHeader title={t("settings.appearance")} />
			{desktop && view && (
				<>
					<SettingsSection title={t("appearance.theme")}>
						<div className="box">
							<SettingRow id="mode" label={t("appearance.mode")} help={t("appearance.modeHelp")}>
								<Choice
									label={t("appearance.mode")}
									value={desktop.appearance}
									options={[
										{ value: "system", label: t("appearance.system") },
										{ value: "light", label: t("appearance.light") },
										{ value: "dark", label: t("appearance.dark") },
									]}
									onChange={(value) => setDesktop({ kind: "appearance", value })}
								/>
							</SettingRow>
							<SettingRow id="theme" label={t("appearance.theme")} help={t("appearance.themeHelp")} top>
								<div className="row wrap g12">
									<ThemeCard
										name={t("appearance.diffraDark")}
										use={t("appearance.forDark")}
										colors={["#0E0F13", "#A78BFA", "#4ADE80"]}
									/>
									<ThemeCard
										name={t("appearance.diffraLight")}
										use={t("appearance.forLight")}
										colors={["#FFFFFF", "#7C3AED", "#15803D"]}
									/>
								</div>
								<p className="xs faint full">
									{t("appearance.themeNote", { theme: view.settings.theme.value ?? "system" })}
								</p>
							</SettingRow>
							<SettingRow id="accent" label={t("appearance.accent")}>
								<fieldset className="row g4 swatches" aria-label={t("appearance.accent")}>
									{ACCENTS.map((accent) => (
										<button
											type="button"
											key={accent}
											className="swatch"
											aria-pressed={desktop.accent === accent}
											aria-label={t("appearance.accentLabel", { name: t(ACCENT_KEYS[accent]) })}
											style={{ background: ACCENT_COLORS[accent] }}
											onClick={() => setDesktop({ kind: "accent", value: accent })}
										/>
									))}
								</fieldset>
							</SettingRow>
						</div>
					</SettingsSection>

					<SettingsSection title={t("appearance.typography")}>
						<div className="box">
							<SettingRow id="ui-font" label={t("appearance.uiFont")}>
								<select
									className="input select-font"
									aria-label={t("appearance.uiFont")}
									value={desktop.uiFont}
									onChange={(event) => {
										const value = UI_FONTS.find((font) => font === event.target.value);
										if (value) setDesktop({ kind: "uiFont", value });
									}}
								>
									{UI_FONTS.map((font) => (
										<option key={font} value={font}>
											{t(UI_FONT_KEYS[font])}
										</option>
									))}
								</select>
							</SettingRow>
							<SettingRow id="code-font" label={t("appearance.codeFont")} help={t("appearance.fontNote")}>
								<select
									className="input select-font"
									aria-label={t("appearance.codeFont")}
									value={desktop.codeFont}
									onChange={(event) => {
										const value = CODE_FONTS.find((font) => font === event.target.value);
										if (value) setDesktop({ kind: "codeFont", value });
									}}
								>
									{CODE_FONTS.map((font) => (
										<option key={font} value={font}>
											{t(CODE_FONT_KEYS[font])}
										</option>
									))}
								</select>
							</SettingRow>
							<SettingRow id="density" label={t("appearance.density")} help={t("appearance.densityHelp")}>
								<Choice
									label={t("appearance.density")}
									value={desktop.density}
									options={[
										{ value: "compact", label: t("appearance.compact") },
										{ value: "comfortable", label: t("appearance.comfortable") },
									]}
									onChange={(value) =>
										request("settings.setShared", {
											change: { key: "outputPad", value: value === "compact" ? 0 : 1 },
										})
											.then(reload)
											.catch(fail)
									}
								/>
							</SettingRow>
						</div>
					</SettingsSection>

					<SettingsSection title={t("appearance.files")}>
						<div className="box">
							<SettingRow id="theme-files" label={t("appearance.folders")} readOnly>
								<span className="help mono">
									{t("appearance.foldersHelp", { folder: view.userFile.replace(/settings\.json$/, "themes") })}
								</span>
							</SettingRow>
						</div>
						<p className="xs faint">{t("appearance.filesNote")}</p>
					</SettingsSection>
				</>
			)}
		</Page>
	);
}

function ThemeCard({ name, use, colors }: { name: string; use: string; colors: string[] }) {
	return (
		<div className="theme-card">
			<span className="row g4" aria-hidden="true">
				{colors.map((color) => (
					<span key={color} className="theme-dot" style={{ background: color }} />
				))}
			</span>
			<span className="b sm">{name}</span>
			<span className="xs muted">{use}</span>
		</div>
	);
}
