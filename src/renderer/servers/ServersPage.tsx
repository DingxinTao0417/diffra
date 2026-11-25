// The SSH view, which the sidebar's SSH row opens in the main area (it was Settings › SSH servers), after the user's
// reference screenshots of Qoder: a header with Refresh, Open SSH config file and Add server; the servers, each with
// its state, last error, Open a folder… (a workspace there), Test, Connect or Disconnect, Edit and Remove; "No servers
// yet" without any; and the WSL distros of this machine, or "WSL is not installed".
import { RefreshCw, Server } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import type { ServerView } from "../../shared/servers.ts";
import { useActions } from "../actions.tsx";
import { useT } from "../i18n.tsx";
import { request } from "../request.ts";
import { Page } from "../settings/controls.tsx";
import { useServers } from "../streams.ts";
import { ConfigDialog, openSshConfig } from "./ConfigDialog.tsx";
import { ServerDialog, type ServerDialogMode } from "./ServerDialog.tsx";
import { DistroRow, ServerRow } from "./ServerRows.tsx";

export function ServersPage() {
	const t = useT();
	const actions = useActions();
	const view = useServers();
	const [error, setError] = useState<string | null>(null);
	const [dialog, setDialog] = useState<ServerDialogMode | null>(null);
	const [missingConfig, setMissingConfig] = useState<string | null>(null);
	const [removing, setRemoving] = useState<ServerView | null>(null);
	const fail = useCallback(
		(failure: unknown) => setError(failure instanceof Error ? failure.message : String(failure)),
		[],
	);
	const refresh = useCallback(() => {
		setError(null);
		request("servers.refresh", {}).catch(fail);
	}, [fail]);
	// WSL's distros are looked for when the page opens, never at app start.
	useEffect(() => refresh(), [refresh]);
	const openConfig = () => openSshConfig().then(setMissingConfig).catch(fail);
	const servers = view?.servers ?? [];
	const wsl = view?.wsl;
	return (
		<Page error={error}>
			<div className="row wrap">
				<h1 className="h1 grow">{t("servers.heading")}</h1>
				<button
					type="button"
					className="btn sm ghost icon"
					aria-label={t("servers.refresh")}
					title={t("servers.refresh")}
					onClick={refresh}
				>
					<RefreshCw size={14} aria-hidden />
				</button>
				<button type="button" className="btn sm" onClick={openConfig}>
					{t("servers.openConfig")}
				</button>
				<button type="button" className="btn sm primary" onClick={() => setDialog({ kind: "add" })}>
					{t("servers.add")}
				</button>
			</div>
			<section className="col g12" aria-label={t("servers.section")}>
				<h2 className="h2">{t("servers.section")}</h2>
				{view && servers.length === 0 ? (
					<div className="srv-empty">
						<span className="srv-empty-icon" aria-hidden>
							<Server size={20} />
						</span>
						<div className="b">{t("servers.empty")}</div>
						<p className="xs muted">{t("servers.emptyHelp")}</p>
					</div>
				) : (
					<div className="box">
						{servers.map((server) => (
							<ServerRow
								key={server.id}
								server={server}
								onOpenFolder={() => actions.openRemoteFolder(server.id)}
								onEdit={() => setDialog({ kind: "edit", server })}
								onRemove={() => setRemoving(server)}
								fail={fail}
							/>
						))}
					</div>
				)}
				{removing && (
					<div className="note warn sm row wrap">
						<span className="grow">{t("servers.removeConfirm", { name: removing.name })}</span>
						<button
							type="button"
							className="btn sm danger"
							onClick={() => {
								setRemoving(null);
								request("servers.remove", { serverId: removing.id }).catch(fail);
							}}
						>
							{t("servers.remove")}
						</button>
						<button type="button" className="btn sm ghost" onClick={() => setRemoving(null)}>
							{t("servers.keep")}
						</button>
					</div>
				)}
			</section>
			{wsl && wsl.kind !== "absent" && (
				<section className="col g12" aria-label={t("servers.wsl")}>
					<h2 className="h2">{t("servers.wsl")}</h2>
					<div className="box">
						{wsl.kind === "unavailable" ? (
							<div className="li col srv-wsl-none">
								<span className="b">{t("servers.wslMissing")}</span>
								<span className="xs faint mono">{wsl.reason}</span>
							</div>
						) : wsl.distros.length === 0 ? (
							<p className="xs faint list-empty">{t("servers.wslNone")}</p>
						) : (
							wsl.distros.map((distro) => (
								<DistroRow
									key={distro.id}
									distro={distro}
									onOpenFolder={() => actions.openRemoteFolder(distro.id)}
									fail={fail}
								/>
							))
						)}
					</div>
				</section>
			)}
			{dialog && <ServerDialog mode={dialog} onClose={() => setDialog(null)} onOpenConfig={openConfig} />}
			{missingConfig && <ConfigDialog file={missingConfig} onClose={() => setMissingConfig(null)} fail={fail} />}
		</Page>
	);
}
