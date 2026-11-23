// The full session list in the main card: Active, Pinned and Archived, with Restore and Delete for
// archived sessions and Import JSONL.
import type { SessionSummary, WorkspacesSnapshot } from "../../shared/ipc.ts";
import { type ListTab, useActions } from "../actions.tsx";
import { useT } from "../i18n.tsx";
import { request } from "../request.ts";
import { ago } from "../time.ts";
import { WorkspaceIcon } from "./WorkspaceIcon.tsx";

export function SessionList({ snapshot, tab }: { snapshot: WorkspacesSnapshot; tab: ListTab }) {
	const t = useT();
	const actions = useActions();
	const active = snapshot.sessions.filter((session) => session.archivedAt === null);
	const lists: Record<ListTab, SessionSummary[]> = {
		active,
		pinned: active.filter((session) => session.pinned || session.pinnedInWorkspace),
		archived: snapshot.sessions.filter((session) => session.archivedAt !== null),
	};
	const shown = [...lists[tab]].sort((a, b) =>
		tab === "archived" ? (b.archivedAt ?? 0) - (a.archivedAt ?? 0) : b.modified - a.modified,
	);
	const byId = new Map(snapshot.workspaces.map((workspace) => [workspace.id, workspace]));
	const now = Date.now();

	return (
		<div className="list-page">
			<header className="titlebar">
				<fieldset className="seg" aria-label={t("list.label")}>
					{(["active", "pinned", "archived"] as const).map((value) => (
						<button
							type="button"
							key={value}
							aria-pressed={tab === value}
							onClick={() => actions.navigate({ kind: "list", tab: value })}
						>
							{t(`list.${value}`)} {lists[value].length}
						</button>
					))}
				</fieldset>
				<span className="sp" />
				<button type="button" className="btn sm" onClick={actions.importSession}>
					{t("list.import")}
				</button>
			</header>
			<div className="list-scroll">
				{shown.length === 0 && <p className="faint list-empty">{t("list.empty")}</p>}
				<ul className="list">
					{shown.map((session) => {
						const workspace = byId.get(session.workspaceId);
						return (
							<li key={session.id} className="li">
								{workspace && <WorkspaceIcon workspace={workspace} />}
								<button
									type="button"
									className="grow li-main"
									onClick={() => actions.openSession(session.id)}
									onContextMenu={(event) => {
										event.preventDefault();
										actions.sessionMenu(session, { kind: "point", x: event.clientX, y: event.clientY });
									}}
								>
									<span className="b ell">{session.title ?? t("session.untitled")}</span>
									{workspace?.missing && <span className="badge b-warn">{t("sidebar.folderMissing")}</span>}
									<br />
									<span className="xs faint">
										{t("list.row", {
											workspace: workspace?.name ?? "",
											count: String(session.messageCount),
											when:
												session.archivedAt === null
													? ago(session.modified, now, t)
													: t("list.archivedAgo", { when: ago(session.archivedAt, now, t) }),
										})}
									</span>
								</button>
								{session.archivedAt !== null && (
									<button
										type="button"
										className="btn ghost sm"
										onClick={() =>
											request("session.flags", { sessionId: session.id, flags: { archived: false } }).catch(
												actions.report,
											)
										}
									>
										{t("menu.session.restore")}
									</button>
								)}
								<button
									type="button"
									className="btn ghost sm"
									aria-label={t("list.menu", { title: session.title ?? t("session.untitled") })}
									onClick={(event) =>
										actions.sessionMenu(session, {
											kind: "below",
											rect: event.currentTarget.getBoundingClientRect(),
										})
									}
								>
									⋯
								</button>
							</li>
						);
					})}
				</ul>
			</div>
		</div>
	);
}
