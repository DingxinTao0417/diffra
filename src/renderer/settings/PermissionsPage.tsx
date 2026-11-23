// Settings › Permissions & sandbox: the approval mode new sessions start in, which the CLI shares, and what
// Auto-approve's classifier is told and the sandbox allows. Diffra can't change the last two yet (the SDK
// has no setters for them): the page shows them and names the settings file that holds them.
import { useCallback, useEffect, useState } from "react";
import { APPROVAL_TIERS, type ApprovalTier } from "../../shared/decisions.ts";
import type { PermissionSettings } from "../../shared/ipc.ts";
import type { StringKey } from "../../shared/strings.ts";
import { MODE_KEYS, TIER_HELP_KEYS } from "../decision/approval-text.ts";
import { useT } from "../i18n.tsx";
import { request } from "../request.ts";

const SANDBOX_MODES: ReadonlyArray<{ mode: PermissionSettings["sandbox"]["mode"]; label: StringKey }> = [
	{ mode: "off", label: "permissions.sandboxOff" },
	{ mode: "read-only", label: "permissions.sandboxReadOnly" },
	{ mode: "workspace-write", label: "permissions.sandboxWorkspace" },
];
const BACKENDS: ReadonlyArray<{ backend: PermissionSettings["sandbox"]["windows"]; label: StringKey }> = [
	{ backend: "unelevated", label: "permissions.unelevated" },
	{ backend: "elevated", label: "permissions.elevated" },
];

export function PermissionsPage() {
	const t = useT();
	const [settings, setSettings] = useState<PermissionSettings | null>(null);
	const [error, setError] = useState<string | null>(null);
	const fail = useCallback(
		(failure: unknown) => setError(failure instanceof Error ? failure.message : String(failure)),
		[],
	);
	// Opening the page reads the file again, so changes made in the CLI show.
	const load = useCallback(() => request("settings.permissions", {}).then(setSettings), []);
	useEffect(() => {
		load().catch(fail);
	}, [load, fail]);

	const setDefault = (mode: ApprovalTier) => {
		setError(null);
		request("settings.setApprovalMode", { mode }).then(load).catch(fail);
	};
	const current = settings?.approvalMode;
	return (
		<div className="page-scroll">
			<div className="page">
				<div className="col g4">
					<h1 className="h1">{t("settings.permissions")}</h1>
					<p className="muted sm">{t("permissions.intro")}</p>
				</div>
				{error && <p className="note err">{error}</p>}
				{settings && (
					<>
						<section className="col g12" aria-label={t("permissions.defaultMode")}>
							<h2 className="h2">{t("permissions.defaultMode")}</h2>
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
						</section>

						<section className="col g12" aria-label={t("permissions.autoRules")}>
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
								<div className="set-row">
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

						<section className="col g12" aria-label={t("permissions.sandbox")}>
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
								<div className="set-row">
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
								<div className="set-row top">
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
			</div>
		</div>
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
