// The tray menu's preview on Settings › General: the menu main shows in the tray now, drawn as the board's popover,
// read again whenever a session's state changes. A line sets off what waits from the rest, and Quit, as in the tray.
import { useEffect, useState } from "react";
import type { TrayEntry } from "../../shared/app-shell.ts";
import { useActions } from "../actions.tsx";
import { useT } from "../i18n.tsx";
import { request } from "../request.ts";
import { useWorkspaces } from "../streams.ts";

export function TrayPreview() {
	const t = useT();
	const actions = useActions();
	const workspaces = useWorkspaces();
	const [entries, setEntries] = useState<TrayEntry[] | null>(null);
	const states = JSON.stringify(workspaces?.sessions.map(({ id, state }) => [id, state]) ?? []);
	// biome-ignore lint/correctness/useExhaustiveDependencies: the menu is read again when a session's state changes.
	useEffect(() => {
		request("app.trayMenu", {}).then(setEntries).catch(actions.report);
	}, [states, actions]);
	return (
		<div className="row top wrap g16">
			<ul className="pop tray-preview" aria-label={t("tray.preview")}>
				{entries?.map((entry, index) => {
					const line =
						(entries[index - 1]?.kind === "waiting" && entry.kind !== "waiting") || entry.kind === "quit";
					return (
						<li
							key={`${entry.kind}-${index}`}
							className={[entry.kind === "waiting-header" ? "tray-head" : "pop-i", line && "tray-sep"]
								.filter(Boolean)
								.join(" ")}
						>
							<PreviewRow entry={entry} />
						</li>
					);
				})}
			</ul>
			<p className="xs faint tray-note">
				{t("tray.previewNote", {
					where: t(window.diffra.platform === "darwin" ? "tray.whereMac" : "tray.whereWindows"),
				})}
			</p>
		</div>
	);
}

function PreviewRow({ entry }: { entry: TrayEntry }) {
	const t = useT();
	switch (entry.kind) {
		case "waiting-header":
			return <span className="xs faint">{t("tray.waiting")}</span>;
		case "waiting":
			return (
				<>
					<span className={entry.what === "question" ? "dot info" : "dot warn"} />
					<span className="grow ell">
						{t(entry.what === "question" ? "tray.question" : "tray.approval", {
							title: entry.title ?? t("session.untitled"),
						})}
					</span>
				</>
			);
		case "running":
			return (
				<>
					<span className="spin" />
					<span className="grow">
						{entry.count === 1 ? t("tray.runningOne") : t("tray.runningMany", { count: String(entry.count) })}
					</span>
				</>
			);
		case "new-session":
			return (
				<>
					<span className="grow">{t("tray.newSession")}</span>
					<span className="kbd">{window.diffra.platform === "darwin" ? "⌘ N" : "Ctrl N"}</span>
				</>
			);
		case "open":
			return <span className="grow">{t("tray.open")}</span>;
		case "pause-goals":
			return <span className={entry.goals === 0 ? "grow faint" : "grow"}>{t("tray.pauseGoals")}</span>;
		case "loops-note":
			return <span className="grow xs faint">{t("tray.loopsNote")}</span>;
		case "quit":
			return (
				<span className="grow">
					{entry.stops === 0
						? t("tray.quit")
						: entry.stops === 1
							? t("tray.quitStopsOne")
							: t("tray.quitStopsMany", { count: String(entry.stops) })}
				</span>
			);
	}
}
