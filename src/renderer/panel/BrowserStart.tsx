// A new browser tab's start page: the session folder's dev servers from `.diffra/launch.json` (start, stop, open,
// their output and how they failed), and what the browser's own profile keeps, with Clear.
import { useCallback, useEffect, useState } from "react";
import type { DevServer } from "../../shared/browser.ts";
import type { BrowsingData } from "../../shared/ipc.ts";
import { useT } from "../i18n.tsx";
import { request } from "../request.ts";
import { Dialog } from "../ui/Dialog.tsx";
import type { PaneProps } from "./Panel.tsx";

const LAUNCH_EXAMPLE = `{
  "servers": [
    { "name": "web", "command": "npm run dev", "port": 5173 }
  ]
}`;

export function StartPage({ sessionId, snapshot, host }: PaneProps) {
	const t = useT();
	const { servers, launch } = snapshot.browser;

	// launch.json is read again each time the page shows, so an edit to it shows here.
	useEffect(() => {
		request("browser.servers", { sessionId }).catch(host.report);
	}, [sessionId, host]);

	return (
		<div className="bstart">
			<p className="muted sm">{t("browser.startNote")}</p>
			<section className="bcard" aria-label={t("browser.devServers")}>
				<div className="bcard-h">
					<span className="h3">{t("browser.devServers")}</span>
					<span className="sp" />
					<span className="xs faint mono">.diffra/launch.json</span>
				</div>
				{servers.length > 0 && (
					<div className="list sm">
						{servers.map((server) => (
							<ServerRow key={server.name} sessionId={sessionId} server={server} report={host.report} />
						))}
					</div>
				)}
				<div className="bcard-b">
					{launch.kind === "missing" && (
						<>
							<p className="xs muted">{t("browser.noLaunch")}</p>
							<pre className="pre">{LAUNCH_EXAMPLE}</pre>
						</>
					)}
					{launch.kind === "invalid" && (
						<p className="xs err">{t("browser.badLaunch", { error: launch.error })}</p>
					)}
					<p className="xs faint">{t("browser.serversNote")}</p>
				</div>
			</section>
			<BrowsingDataCard report={host.report} />
		</div>
	);
}

function ServerRow({
	sessionId,
	server,
	report,
}: {
	sessionId: string;
	server: DevServer;
	report: (error: unknown) => void;
}) {
	const t = useT();
	const ref = { sessionId, name: server.name };
	const status = server.status;
	const button = (
		label: string,
		name: "startServer" | "stopServer" | "openServer" | "serverOutput",
		ghost = false,
	) => (
		<button
			type="button"
			className={ghost ? "btn ghost sm" : "btn sm"}
			aria-label={`${label} ${server.name}`}
			onClick={() => request(`browser.${name}`, ref).catch(report)}
		>
			{label}
		</button>
	);
	return (
		<div className="li">
			{status.kind === "starting" ? (
				<span className="spin" aria-hidden="true" />
			) : (
				<span
					className={status.kind === "running" ? "dot ok" : status.kind === "exited" ? "dot err" : "dot hollow"}
					aria-hidden="true"
				/>
			)}
			<span className="grow ell">
				<span className="b">{server.name}</span>{" "}
				{status.kind === "exited" ? (
					<span className="xs err">
						{t("browser.serverExited", { code: String(status.code) })}
						{status.line && ` · ${status.line}`}
					</span>
				) : (
					<span className="mono xs muted">
						{server.command} · :{server.port}
						{status.kind === "starting" && ` · ${t("browser.serverStarting")}`}
					</span>
				)}
			</span>
			{status.kind === "running" && (
				<>
					{button(t("browser.open"), "openServer", true)}
					{button(t("browser.stop"), "stopServer")}
				</>
			)}
			{status.kind === "starting" && button(t("browser.stop"), "stopServer")}
			{status.kind === "stopped" && button(t("browser.start"), "startServer")}
			{status.kind === "exited" && (
				<>
					{button(t("browser.output"), "serverOutput", true)}
					{button(t("browser.retry"), "startServer")}
				</>
			)}
		</div>
	);
}

// What the browser's profile keeps, read when the card shows and after Clear.
function BrowsingDataCard({ report }: { report: (error: unknown) => void }) {
	const t = useT();
	const [data, setData] = useState<BrowsingData | null>(null);
	const [confirming, setConfirming] = useState(false);
	const read = useCallback(() => {
		request("browser.data", {}).then(setData).catch(report);
	}, [report]);
	useEffect(read, []);

	const clear = () => {
		setConfirming(false);
		request("browser.clearData", {}).then(read).catch(report);
	};
	return (
		<section className="rcard" aria-label={t("browser.data")}>
			<div className="rcard-h">{t("browser.data")}</div>
			<div className="rcard-b muted">
				<div className="row">
					<span className="grow">
						{data
							? t("browser.dataSummary", {
									sites: t(data.sites === 1 ? "browser.oneSite" : "browser.sites", {
										count: String(data.sites),
									}),
									cache: cacheSize(data.cacheBytes),
								})
							: t("browser.dataReading")}
					</span>
					<button type="button" className="btn ghost sm" onClick={() => setConfirming(true)}>
						{t("browser.clear")}
					</button>
				</div>
				<span>{t("browser.downloads")}</span>
			</div>
			{confirming && (
				<Dialog
					title={t("browser.clearTitle")}
					onClose={() => setConfirming(false)}
					footer={
						<>
							<button type="button" className="btn ghost" data-autofocus onClick={() => setConfirming(false)}>
								{t("common.cancel")}
							</button>
							<button type="button" className="btn danger" onClick={clear}>
								{t("browser.clearConfirm")}
							</button>
						</>
					}
				>
					<p className="muted">{t("browser.clearBody")}</p>
				</Dialog>
			)}
		</section>
	);
}

// A cache's size in KB below a megabyte, else in MB (one decimal below ten).
function cacheSize(bytes: number): string {
	if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
	const megabytes = bytes / (1024 * 1024);
	return `${megabytes >= 10 ? Math.round(megabytes) : megabytes.toFixed(1)} MB`;
}
