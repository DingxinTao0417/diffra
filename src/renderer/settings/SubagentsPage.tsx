// Settings › Subagents: the definition files Diffra's agent tool loads (the user's and a trusted project's), each to
// open in the external editor, and the defaults for every agent, read-only. The built-in agents, invalid files and
// creating or editing definitions here wait for the SDK to share them with apps (proposed core prerequisite C37).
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

export function SubagentsPage({ project, field }: PageProps) {
	const t = useT();
	const folder = project?.folder ?? null;
	const load = useCallback(
		() => Promise.all([request("settings.subagents", { folder }), request("settings.shared", { folder: null })]),
		[folder],
	);
	const { data, error, fail } = usePageData(load);
	useFieldFocus(field, data !== null);
	const [files, view] = data ?? [null, null];
	return (
		<Page error={error} wide>
			<PageHeader title={t("settings.subagents")} description={t("subagents.intro")} />
			{files && view && (
				<>
					<SettingsSection title={t("subagents.definitions")}>
						<div className="box scrollx">
							{files.files.length === 0 ? (
								<p className="faint list-empty mono">{t("subagents.none", { folder: files.userFolder })}</p>
							) : (
								<table className="tbl">
									<thead>
										<tr>
											<th>{t("subagents.name")}</th>
											<th>{t("subagents.from")}</th>
											<th>{t("subagents.tools")}</th>
											<th>{t("subagents.model")}</th>
											<th>
												<span className="sr-only">{t("trust.actions")}</span>
											</th>
										</tr>
									</thead>
									<tbody>
										{files.files.map((file) => (
											<tr key={file.path}>
												<td>
													<span className="b">{file.name}</span>
													{file.unreadable && (
														<span className="badge b-warn">{t("subagents.unreadable")}</span>
													)}
													{file.description && <div className="xs muted">{file.description}</div>}
												</td>
												<td>
													<span className="badge">
														{t(file.level === "user" ? "subagents.user" : "subagents.project")}
													</span>
												</td>
												<td className="xs muted">{file.tools?.join(", ") ?? t("subagents.allTools")}</td>
												<td className="xs mono">{file.model ?? t("subagents.inherit")}</td>
												<td>
													<button
														type="button"
														className="btn ghost sm"
														aria-label={t("subagents.openLabel", { name: file.name })}
														onClick={() =>
															request("settings.openFile", {
																folder,
																file: { kind: "subagent", path: file.path },
															}).catch(fail)
														}
													>
														{t("settings.openInEditor")}
													</button>
												</td>
											</tr>
										))}
									</tbody>
								</table>
							)}
						</div>
						{project && files.projectFolder === null && (
							<p className="note warn sm">{t("subagents.projectUntrusted")}</p>
						)}
						<p className="note sm">{t("subagents.builtinNote")}</p>
					</SettingsSection>

					<SettingsSection title={t("subagents.defaults")}>
						<div className="box">
							<SettingRow id="agents-background" label={t("subagents.background")} readOnly>
								<SharedToggle
									setting={view.settings.agentsBackground}
									scope="user"
									label={t("subagents.background")}
									fallback
								/>
							</SettingRow>
							<SettingRow id="agents-depth" label={t("subagents.depth")} readOnly>
								<SharedText
									setting={view.settings.agentsDepth}
									scope="user"
									label={t("subagents.depth")}
									placeholder={t("settings.default")}
									className="input tiny"
								/>
							</SettingRow>
							<SettingRow id="agents-parallel" label={t("subagents.parallel")} readOnly>
								<SharedText
									setting={view.settings.agentsParallel}
									scope="user"
									label={t("subagents.parallel")}
									placeholder={t("settings.default")}
									className="input tiny"
								/>
							</SettingRow>
						</div>
					</SettingsSection>
					<p className="xs faint">{t("subagents.defaultsNote", { file: view.userFile })}</p>
				</>
			)}
		</Page>
	);
}
