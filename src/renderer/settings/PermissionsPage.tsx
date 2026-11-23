// Settings › Permissions & sandbox: the approval mode new sessions start in, for the user or the project (both shared
// with the CLI), what Auto-approve's classifier is told and the sandbox allows, and the sites each workspace lets
// Diffra's browser open without asking. Diffra can't change the classifier's rules and the sandbox yet (the SDK has
// no setters for them): the page shows them and names the settings file that holds them.
import { useCallback, useState } from "react";
import { APPROVAL_TIERS, type ApprovalTier } from "../../shared/decisions.ts";
import type { PermissionSettings } from "../../shared/ipc.ts";
import type { StringKey } from "../../shared/strings.ts";
import { MODE_KEYS, TIER_HELP_KEYS } from "../decision/approval-text.ts";
import { useT } from "../i18n.tsx";
import { request } from "../request.ts";
import {
	Page,
	type PageProps,
	ProjectLine,
	type Scope,
	ScopeControl,
	useFieldFocus,
	usePageData,
} from "./controls.tsx";

const SANDBOX_MODES: ReadonlyArray<{ mode: PermissionSettings["sandbox"]["mode"]; label: StringKey }> = [
	{ mode: "off", label: "permissions.sandboxOff" },
	{ mode: "read-only", label: "permissions.sandboxReadOnly" },
	{ mode: "workspace-write", label: "permissions.sandboxWorkspace" },
];
const BACKENDS: ReadonlyArray<{ backend: PermissionSettings["sandbox"]["windows"]; label: StringKey }> = [
	{ backend: "unelevated", label: "permissions.unelevated" },
	{ backend: "elevated", label: "permissions.elevated" },
];

export function PermissionsPage({ project, field }: PageProps) {
	const t = useT();
	const [scope, setScope] = useState<Scope>("user");
	const folder = project?.folder ?? null;
	// Opening the page reads the files again, so changes made in the CLI show.
	const load = useCallback(
		() => Promise.all([request("settings.permissions", { folder }), request("settings.sites", {})]),
		[folder],
	);
	const { data, error, reload, fail } = usePageData(load);
	useFieldFocus(field, data !== null);
	const [settings, sites] = data ?? [null, null];
	const projectScope = scope === "project" && settings?.project != null;
	const setDefault = (mode: ApprovalTier) =>
		request("settings.setApprovalMode", { mode, folder: projectScope ? folder : null })
			.then(reload)
			.catch(fail);
	const current = projectScope ? settings?.project?.approvalMode : settings?.approvalMode;
	return (
		<Page error={error}>
			<div className="col g4">
				<h1 className="h1">{t("settings.permissions")}</h1>
				<p className="muted sm">{t("permissions.intro")}</p>
			</div>
			{settings && sites && (
				<>
					<section className="col g12" aria-label={t("permissions.defaultMode")} id="setting-approval-mode">
						<div className="row wrap">
							<h2 className="h2 grow">{t("permissions.defaultMode")}</h2>
							<ScopeControl scope={projectScope ? "project" : "user"} project={project} onChange={setScope} />
						</div>
						{projectScope && project && settings.project && (
							<>
								<ProjectLine project={project} />
								{!settings.project.trusted && <p className="note warn">{t("permissions.projectUntrusted")}</p>}
								{settings.project.approvalMode === null && (
									<p className="xs muted">
										{t("permissions.projectUnset", { mode: t(MODE_KEYS[settings.approvalMode]) })}
									</p>
								)}
							</>
						)}
						<fieldset
							className="grid3"
							aria-label={t("permissions.defaultMode")}
							disabled={projectScope && settings.project?.trusted === false}
						>
							{APPROVAL_TIERS.map((tier) => (
								<label key={tier} className="opt">
									<input
										type="radio"
										className="radio"
										name="PermissionsDefaultMode"
										checked={current === tier}
										onChange={() => setDefault(tier)}
									/>
									<span className="col">
										<span className={tier === "yolo" ? "b err" : "b"}>{t(MODE_KEYS[tier])}</span>
										<span className="xs muted">
											{t(tier === "yolo" ? "permissions.fullHelp" : TIER_HELP_KEYS[tier])}
										</span>
									</span>
								</label>
							))}
						</fieldset>
						{current && current !== "default" && current !== "auto" && current !== "yolo" && (
							<p className="note warn">{t("permissions.otherMode", { mode: current })}</p>
						)}
						<p className="xs faint">
							{projectScope && settings.project
								? t("permissions.scopeProjectHelp", { file: settings.project.file })
								: t("permissions.defaultHelp")}
						</p>
					</section>

					<section className="col g12" aria-label={t("permissions.sites")} id="setting-sites">
						<h2 className="h2">{t("permissions.sites")}</h2>
						<p className="xs muted">{t("permissions.sitesHelp")}</p>
						<div className="box">
							{sites.length === 0 ? (
								<p className="faint list-empty">{t("permissions.noSites")}</p>
							) : (
								<ul className="list sm">
									{sites.flatMap((workspace) =>
										workspace.sites.map((site) => (
											<li key={`${workspace.workspaceId}/${site}`} className="li">
												<span className="mono grow">{site}</span>
												<span className="xs faint">{workspace.name}</span>
												<button
													type="button"
													className="btn ghost sm"
													aria-label={t("permissions.removeSiteLabel", {
														site,
														workspace: workspace.name,
													})}
													onClick={() =>
														request("settings.removeSite", { workspaceId: workspace.workspaceId, site })
															.then(reload)
															.catch(fail)
													}
												>
													{t("trust.remove")}
												</button>
											</li>
										)),
									)}
								</ul>
							)}
						</div>
					</section>

					<section className="col g12" aria-label={t("permissions.autoRules")} id="setting-auto-rules">
						<h2 className="h2">{t("permissions.autoRules")}</h2>
						<div className="box">
							<HintRow
								label={t("permissions.allow")}
								help={t("permissions.allowHelp")}
								hints={settings.autoMode.allow}
							/>
							<HintRow
								label={t("permissions.softDeny")}
								help={t("permissions.softDenyHelp")}
								hints={settings.autoMode.softDeny}
							/>
							<HintRow
								label={t("permissions.hardDeny")}
								help={t("permissions.hardDenyHelp")}
								hints={settings.autoMode.hardDeny}
								warn
							/>
							<HintRow
								label={t("permissions.environment")}
								help={t("permissions.environmentHelp")}
								hints={settings.autoMode.environment}
							/>
							<div className="set-row" id="setting-classify-all">
								<div className="grow">
									<div className="b">{t("permissions.classifyAll")}</div>
									<div className="help">{t("permissions.classifyAllHelp")}</div>
								</div>
								<button
									type="button"
									className="sw"
									role="switch"
									aria-checked={settings.autoMode.classifyAllShell}
									aria-label={t("permissions.classifyAll")}
									disabled
								/>
								<span className="mono xs">
									{t("permissions.timeout", { ms: String(settings.autoMode.timeoutMs) })}
								</span>
							</div>
						</div>
					</section>

					<section className="col g12" aria-label={t("permissions.sandbox")} id="setting-sandbox">
						<div className="row wrap">
							<h2 className="h2 grow">{t("permissions.sandbox")}</h2>
							<span className="badge">{t("permissions.userOnly")}</span>
						</div>
						<div className="box">
							<div className="set-row">
								<div className="grow">
									<div className="b">{t("permissions.sandboxMode")}</div>
									<div className="help">{t("permissions.sandboxModeHelp")}</div>
								</div>
								<fieldset className="seg" aria-label={t("permissions.sandboxMode")}>
									{SANDBOX_MODES.map((option) => (
										<button
											type="button"
											key={option.mode}
											aria-pressed={settings.sandbox.mode === option.mode}
											disabled
										>
											{t(option.label)}
										</button>
									))}
								</fieldset>
							</div>
							<div className="set-row" id="setting-network">
								<div className="grow">
									<div className="b">{t("permissions.network")}</div>
								</div>
								<button
									type="button"
									className="sw"
									role="switch"
									aria-checked={settings.sandbox.network}
									aria-label={t("permissions.network")}
									disabled
								/>
							</div>
							<div className="set-row top" id="setting-writable">
								<div className="grow">
									<div className="b">{t("permissions.writable")}</div>
									<div className="help">{t("permissions.writableHelp")}</div>
								</div>
								<div className="col g4">
									{settings.sandbox.writableRoots.length === 0 ? (
										<span className="xs faint">{t("permissions.none")}</span>
									) : (
										settings.sandbox.writableRoots.map((root) => (
											<span key={root} className="mono xs">
												{root}
											</span>
										))
									)}
								</div>
							</div>
							{window.diffra.platform === "win32" && (
								<div className="set-row">
									<div className="grow">
										<div className="b">{t("permissions.backend")}</div>
										<div className="help">{t("permissions.backendHelp")}</div>
									</div>
									<fieldset className="seg" aria-label={t("permissions.backend")}>
										{BACKENDS.map((option) => (
											<button
												type="button"
												key={option.backend}
												aria-pressed={settings.sandbox.windows === option.backend}
												disabled
											>
												{t(option.label)}
											</button>
										))}
									</fieldset>
								</div>
							)}
						</div>
						<p className="note">{t("permissions.readOnly", { file: settings.file })}</p>
						<p className="xs faint">{t("permissions.platforms")}</p>
					</section>
				</>
			)}
		</Page>
	);
}

function HintRow({ label, help, hints, warn }: { label: string; help: string; hints: string[]; warn?: boolean }) {
	const t = useT();
	return (
		<div className="set-row">
			<div className="grow">
				<div className="b">{label}</div>
				<div className="help">{help}</div>
			</div>
			<div className="chips">
				{hints.length === 0 ? (
					<span className="xs faint">{t("permissions.none")}</span>
				) : (
					hints.map((hint) => (
						<span key={hint} className={warn ? "chip warn" : "chip"}>
							{hint}
						</span>
					))
				)}
			</div>
		</div>
	);
}
