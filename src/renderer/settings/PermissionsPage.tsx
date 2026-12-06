// Settings › Permissions & sandbox: the approval mode new sessions start in, what Auto-approve's classifier is
// told and the sandbox allows, and the sites each workspace lets Diffra's browser open without asking. Diffra
// can't change the classifier's rules and the sandbox yet (the SDK has no setters for them): the page shows them
// and names the settings file that holds them.
import { useCallback } from "react";
import { APPROVAL_TIERS, type ApprovalTier } from "../../shared/decisions.ts";
import type { PermissionSettings } from "../../shared/ipc.ts";
import type { StringKey } from "../../shared/strings.ts";
import { MODE_KEYS, TIER_HELP_KEYS } from "../decision/approval-text.ts";
import { useT } from "../i18n.tsx";
import { request } from "../request.ts";
import {
	Page,
	PageHeader,
	type PageProps,
	SettingRow,
	SettingsSection,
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

export function PermissionsPage({ field }: PageProps) {
	const t = useT();
	const load = useCallback(
		() => Promise.all([request("settings.permissions", { folder: null }), request("settings.sites", {})]),
		[],
	);
	const { data, error, reload, fail } = usePageData(load);
	useFieldFocus(field, data !== null);
	const [settings, sites] = data ?? [null, null];
	const setDefault = (mode: ApprovalTier) =>
		request("settings.setApprovalMode", { mode, folder: null }).then(reload).catch(fail);
	const current = settings?.approvalMode;
	return (
		<Page error={error}>
			<PageHeader title={t("settings.permissions")} description={t("permissions.intro")} />
			{settings && sites && (
				<>
					<SettingsSection title={t("permissions.defaultMode")} id="setting-approval-mode">
						<fieldset className="grid3" aria-label={t("permissions.defaultMode")}>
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
						<p className="xs faint">{t("permissions.defaultHelp")}</p>
					</SettingsSection>

					<SettingsSection
						title={t("permissions.sites")}
						description={t("permissions.sitesHelp")}
						id="setting-sites"
					>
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
					</SettingsSection>

					<SettingsSection title={t("permissions.autoRules")} id="setting-auto-rules">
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
							<SettingRow
								id="classify-all"
								label={t("permissions.classifyAll")}
								help={t("permissions.classifyAllHelp")}
								readOnly
							>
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
							</SettingRow>
						</div>
					</SettingsSection>

					<SettingsSection title={t("permissions.sandbox")} id="setting-sandbox">
						<div className="box">
							<SettingRow label={t("permissions.sandboxMode")} help={t("permissions.sandboxModeHelp")} readOnly>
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
							</SettingRow>
							<SettingRow id="network" label={t("permissions.network")} readOnly>
								<button
									type="button"
									className="sw"
									role="switch"
									aria-checked={settings.sandbox.network}
									aria-label={t("permissions.network")}
									disabled
								/>
							</SettingRow>
							<SettingRow
								id="writable"
								label={t("permissions.writable")}
								help={t("permissions.writableHelp")}
								readOnly
								top
							>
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
							</SettingRow>
							{window.diffra.platform === "win32" && (
								<SettingRow label={t("permissions.backend")} help={t("permissions.backendHelp")} readOnly>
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
								</SettingRow>
							)}
						</div>
						<p className="note">{t("permissions.readOnly", { file: settings.file })}</p>
						<p className="xs faint">{t("permissions.platforms")}</p>
					</SettingsSection>
				</>
			)}
		</Page>
	);
}

function HintRow({ label, help, hints, warn }: { label: string; help: string; hints: string[]; warn?: boolean }) {
	const t = useT();
	return (
		<SettingRow label={label} help={help} readOnly>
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
		</SettingRow>
	);
}
