// Settings › Hooks: the hooks of the user's settings and the project's, by event and matcher, with what each runs and
// its options, and whether hooks run at all (`disableAllHooks`). The SDK has no setter for hooks (proposed core
// prerequisite C41) and reports no hook runs to apps (C17), so the page lists them read-only and opens the settings
// files to edit.
import { useCallback } from "react";
import type { HookInfo } from "../../shared/extensions.ts";
import { useT } from "../i18n.tsx";
import { request } from "../request.ts";
import { Page, PageHeader, type PageProps, SettingsSection, Toggle, useFieldFocus, usePageData } from "./controls.tsx";

export function HooksPage({ project, field }: PageProps) {
	const t = useT();
	const folder = project?.folder ?? null;
	const load = useCallback(() => request("hooks.read", { folder }), [folder]);
	const { data: view, error, fail } = usePageData(load);
	useFieldFocus(field, view !== null);
	const open = (kind: "user-settings" | "project-settings") =>
		request("settings.openFile", { folder, file: { kind } }).catch(fail);
	return (
		<Page wide error={error}>
			<PageHeader
				title={t("settings.hooks")}
				description={t("hooks.intro")}
				actions={
					<div className="row wrap g8" id="setting-run-hooks">
						<span className="sm">{t("hooks.run")}</span>
						<Toggle label={t("hooks.runLabel")} checked={view ? !view.disabled : true} />
						<button type="button" className="btn sm primary" disabled title={t("hooks.addLater")}>
							{t("hooks.add")}
						</button>
					</div>
				}
			/>
			{view && (
				<>
					<SettingsSection title={t("hooks.list")}>
						<div className="box scrollx" id="setting-hooks-list">
							{view.hooks.length === 0 ? (
								<p className="faint list-empty">{t("hooks.none")}</p>
							) : (
								<table className="tbl hooks-table">
									<thead>
										<tr>
											<th>{t("hooks.event")}</th>
											<th>{t("hooks.matcher")}</th>
											<th>{t("hooks.runs")}</th>
											<th>{t("hooks.options")}</th>
											<th>{t("hooks.from")}</th>
										</tr>
									</thead>
									<tbody>
										{view.hooks.map((hook, index) => (
											// Hooks have no id; the same one may be listed twice, as the file has it.
											// biome-ignore lint/suspicious/noArrayIndexKey: see above
											<tr key={index}>
												<td className="b">{hook.event}</td>
												<td className="mono xs">{hook.matcher ?? ""}</td>
												<td>
													<span className="badge">{hook.type}</span>{" "}
													<span className={hook.type === "prompt" ? "xs" : "mono xs"}>
														{hook.type === "prompt" ? `“${hook.target}”` : hook.target}
													</span>
													{hook.name && <div className="xs faint">{hook.name}</div>}
												</td>
												<td className="xs muted">{options(hook, t)}</td>
												<td>
													<span className="badge">
														{t(hook.scope === "user" ? "extensions.user" : "extensions.project")}
													</span>
													{hook.scope === "project" && view.project && !view.project.trusted && (
														<div className="xs warn">{t("hooks.untrusted")}</div>
													)}
												</td>
											</tr>
										))}
									</tbody>
								</table>
							)}
						</div>
						{view.warnings.map((warning) => (
							<p key={warning} className="note warn sm">
								{warning}
							</p>
						))}
						<div className="note sm row wrap">
							<span className="grow">{t("hooks.readOnly")}</span>
							<button type="button" className="btn sm" onClick={() => open("user-settings")}>
								{t("hooks.openUser")}
							</button>
							{view.project && (
								<button type="button" className="btn sm" onClick={() => open("project-settings")}>
									{t("hooks.openProject")}
								</button>
							)}
						</div>
					</SettingsSection>
					<SettingsSection title={t("hooks.recent")} description={t("hooks.thisSession")}>
						<div className="box">
							<p className="faint list-empty">{t("hooks.noRuns")}</p>
						</div>
					</SettingsSection>
				</>
			)}
		</Page>
	);
}

// "60s · async · “Formatting…”", as the board writes a hook's options.
function options(hook: HookInfo, t: ReturnType<typeof useT>): string {
	return [
		hook.timeoutSeconds !== null && t("hooks.timeout", { seconds: String(hook.timeoutSeconds) }),
		hook.async && t("hooks.async"),
		hook.sequential && t("hooks.sequential"),
		hook.once && t("hooks.once"),
		hook.model,
		hook.statusMessage && `“${hook.statusMessage}”`,
	]
		.filter(Boolean)
		.join(" · ");
}
