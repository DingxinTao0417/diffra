// Settings › About & updates: the app's and the agent core's versions, the update from the release feed (checking,
// downloading, ready with Restart to update, or why this build checks none), automatic checks, the packages and
// model catalogs to refresh, the agent core's releases (the desktop has none yet), the environment sessions run in,
// and links. Restart to update asks first while something runs, as quitting does.
import { type ReactNode, useCallback, useEffect, useState } from "react";
import type { CatalogRefresh } from "../../shared/models.ts";
import type { StringKey } from "../../shared/strings.ts";
import type { AboutInfo, UpdateState } from "../../shared/support.ts";
import { useActions } from "../actions.tsx";
import { useT } from "../i18n.tsx";
import { request } from "../request.ts";
import { Markdown } from "../session/Markdown.tsx";
import {
	Page,
	PageHeader,
	SettingRow,
	SettingsSection,
	Toggle,
	useFieldFocus,
	usePageData,
} from "../settings/controls.tsx";
import { useDesktopSettings, useUpdate } from "../streams.ts";
import { LogoSymbol } from "../ui/Logo.tsx";

type T = (key: StringKey, values?: Record<string, string>) => string;

export function AboutPage({ field }: { field: string | undefined }) {
	const t = useT();
	const actions = useActions();
	const desktop = useDesktopSettings();
	const update = useUpdate();
	const load = useCallback(() => request("about.info", {}), []);
	const { data: info, error, fail } = usePageData(load);
	const [packages, setPackages] = useState<number | null>(null);
	const [catalogs, setCatalogs] = useState<{ kind: "refreshing" } | CatalogRefresh | null>(null);
	useFieldFocus(field, info !== null);
	const offline = info?.offline ?? true;
	useEffect(() => {
		if (offline) return;
		request("extensions.checkUpdates", { folder: null })
			.then((found) => setPackages(found.length))
			.catch(fail);
	}, [offline, fail]);
	const refresh = () => {
		setCatalogs({ kind: "refreshing" });
		request("models.refresh", { sessionId: null })
			.then(setCatalogs)
			.catch((failure: unknown) => {
				setCatalogs(null);
				fail(failure);
			});
	};
	return (
		<Page wide error={error}>
			<PageHeader
				title={t("about.title")}
				description={
					info
						? t("about.versions", {
								version: info.version,
								agent: info.agentVersion,
								license: info.agentLicense,
							})
						: undefined
				}
				actions={<LogoSymbol size={40} />}
			/>
			<SettingsSection title={t("about.update")}>
				{update && <UpdateCard state={update} />}
				<div className="box">
					<SettingRow id="auto-update" label={t("about.autoCheck")} help={t("about.autoCheckHelp")}>
						<Toggle
							label={t("about.autoCheck")}
							checked={desktop?.autoUpdate ?? true}
							onChange={(value) =>
								request("settings.setDesktop", { change: { kind: "autoUpdate", value } }).catch(actions.report)
							}
						/>
						<button
							type="button"
							className="btn sm"
							disabled={!update || update.kind === "unavailable" || update.kind === "checking"}
							onClick={() => request("update.check", {}).catch(actions.report)}
						>
							{t("about.checkNow")}
						</button>
					</SettingRow>
					<SettingRow id="packages" label={t("about.packages")} help={packagesText(packages, offline, t)}>
						<button
							type="button"
							className="btn sm"
							onClick={() => actions.navigate({ kind: "extensions", tab: "packages", field: "packages" })}
						>
							{t("about.updatePackages")}
						</button>
					</SettingRow>
					<SettingRow id="catalogs" label={t("about.catalogs")} help={catalogsText(catalogs, t)}>
						<button type="button" className="btn sm" disabled={catalogs?.kind === "refreshing"} onClick={refresh}>
							{t("about.refresh")}
						</button>
					</SettingRow>
				</div>
			</SettingsSection>
			{info && <Releases info={info} />}
			{info && <Environment info={info} />}
			<Links />
		</Page>
	);
}

function UpdateCard({ state }: { state: UpdateState }) {
	const t = useT();
	const actions = useActions();
	const [notes, setNotes] = useState(false);
	let dot = "dot";
	let text: string;
	let action: ReactNode = null;
	switch (state.kind) {
		case "unavailable":
			text = t(
				state.reason === "unpackaged"
					? "about.unpackaged"
					: state.reason === "offline"
						? "about.offline"
						: "about.platform",
			);
			break;
		case "idle":
			text =
				state.checkedAt === null
					? t("about.notChecked")
					: t("about.upToDate", { time: new Date(state.checkedAt).toLocaleTimeString() });
			dot = "dot ok";
			break;
		case "checking":
			text = t("about.checking");
			dot = "dot run";
			break;
		case "downloading":
			text = t("about.downloading", { version: state.version, percent: String(state.percent) });
			dot = "dot run";
			break;
		case "ready":
			text = t("about.ready", { version: state.version });
			dot = "dot info";
			action = (
				<button
					type="button"
					className="btn sm primary"
					onClick={() => request("update.install", {}).catch(actions.report)}
				>
					{t("about.restart")}
				</button>
			);
			break;
		case "failed":
			text = t("about.failed", { message: state.message });
			dot = "dot err";
			break;
	}
	const releaseNotes = state.kind === "ready" || state.kind === "downloading" ? state.notes : null;
	return (
		<div className="box">
			<div className="box-b row wrap g12">
				<span className={dot} aria-hidden="true" />
				<span className="grow b">{text}</span>
				{releaseNotes && (
					<button type="button" className="btn sm ghost" aria-expanded={notes} onClick={() => setNotes(!notes)}>
						{t("about.notes")}
					</button>
				)}
				{action}
			</div>
			{notes && releaseNotes && (
				<div className="box-b about-notes md">
					<Markdown text={releaseNotes} />
				</div>
			)}
		</div>
	);
}

// The agent core's releases, newest open; the desktop app has none yet.
function Releases({ info }: { info: AboutInfo }) {
	const t = useT();
	return (
		<SettingsSection title={t("about.whatsNew")} description={t("about.whatsNewNote")}>
			<div className="box list sm">
				{info.releases.map((release, index) => (
					<details key={release.version} className="li release" open={index === 0}>
						<summary className={index === 0 ? "b" : undefined}>
							{release.date ? `${release.version} · ${release.date}` : release.version}
						</summary>
						<div className="md release-body">
							<Markdown text={release.body} />
						</div>
					</details>
				))}
			</div>
		</SettingsSection>
	);
}

function Environment({ info }: { info: AboutInfo }) {
	const t = useT();
	const actions = useActions();
	const tool = (name: AboutInfo["tools"][number]["tool"]) => info.tools.find((each) => each.tool === name);
	const shell = tool("shell");
	const found = (name: "ripgrep" | "fd") => {
		const state = tool(name)?.state;
		if (state?.kind !== "found") return t("about.missing");
		return state.managed ? t("tools.managed", { detail: state.detail }) : state.detail;
	};
	const open = (folder: "agent" | "sessions") => request("about.openFolder", { folder }).catch(actions.report);
	return (
		<SettingsSection title={t("about.environment")} id="setting-environment">
			<div className="box scrollx">
				<table className="tbl narrow-table">
					<tbody>
						<tr>
							<td className="muted">{t("about.agentDir")}</td>
							<td className="mono xs">{info.agentDir}</td>
							<td>
								<button type="button" className="btn ghost sm" onClick={() => open("agent")}>
									{t("common.open")}
								</button>
							</td>
						</tr>
						<tr>
							<td className="muted">{t("about.sessionsDir")}</td>
							<td className="mono xs">{info.sessionsDir}</td>
							<td>
								<button type="button" className="btn ghost sm" onClick={() => open("sessions")}>
									{t("common.open")}
								</button>
							</td>
						</tr>
						<tr>
							<td className="muted">{t("about.shell")}</td>
							<td className="mono xs">
								{shell?.state.kind === "found" ? shell.state.detail : t("about.missing")}
							</td>
							<td />
						</tr>
						<tr>
							<td className="muted">{t("about.searchTools")}</td>
							<td className="mono xs">{`${found("ripgrep")} · ${found("fd")}`}</td>
							<td />
						</tr>
						<tr>
							<td className="muted">{t("about.sandbox")}</td>
							<td className="xs">{sandboxText(info.sandbox, t)}</td>
							<td>
								<button
									type="button"
									className="btn ghost sm"
									onClick={() => actions.navigate({ kind: "settings", page: "permissions" })}
								>
									{t("settings.permissions")}
								</button>
							</td>
						</tr>
					</tbody>
				</table>
			</div>
		</SettingsSection>
	);
}

// The site's pages in the interface's language (Chinese at /, English under /en/), and the repository.
function Links() {
	const t = useT();
	const desktop = useDesktopSettings();
	const base = desktop?.language === "zh-CN" ? "https://diffra.dev/" : "https://diffra.dev/en/";
	const links: Array<[StringKey, string]> = [
		["about.website", base],
		["about.changelog", `${base}changelog.html`],
		["about.privacy", `${base}privacy.html`],
		["about.terms", `${base}terms.html`],
		["about.github", "https://github.com/DingxinTao0417/diffra"],
	];
	return (
		<SettingsSection title={t("about.links")}>
			<nav className="row wrap xs" aria-label={t("about.links")}>
				{links.map(([label, href], index) => (
					<span key={label} className="row g4">
						{index > 0 && <span className="faint">·</span>}
						<a className="accent" href={href}>
							{t(label)}
						</a>
					</span>
				))}
			</nav>
		</SettingsSection>
	);
}

function packagesText(count: number | null, offline: boolean, t: T): string {
	if (offline) return t("about.packagesOffline");
	if (count === null) return t("about.packagesChecking");
	if (count === 0) return t("about.packagesNone");
	return count === 1 ? t("about.packagesOne") : t("about.packagesMany", { count: String(count) });
}

function catalogsText(state: { kind: "refreshing" } | CatalogRefresh | null, t: T): string {
	switch (state?.kind) {
		case undefined:
			return t("about.catalogsHelp");
		case "refreshing":
			return t("models.refreshing");
		case "done":
			return t("about.refreshed");
		case "timed-out":
			return t("models.refreshTimedOut");
		case "failed":
			return state.providers.length === 1
				? t("models.refreshFailedOne", { provider: state.providers[0] ?? "" })
				: t("models.refreshFailedMany", {
						count: String(state.providers.length),
						providers: state.providers.join(", "),
					});
	}
}

function sandboxText(sandbox: AboutInfo["sandbox"], t: T): string {
	if (sandbox.mode === "off") return t("about.sandboxOff");
	const parts = [
		t(sandbox.mode === "read-only" ? "about.sandboxReadOnly" : "about.sandboxWrite"),
		t(sandbox.network ? "about.networkOn" : "about.networkOff"),
	];
	if (window.diffra.platform === "win32") {
		parts.push(t(sandbox.windows === "elevated" ? "about.windowsElevated" : "about.windowsUnelevated"));
	}
	return parts.join(" · ");
}
