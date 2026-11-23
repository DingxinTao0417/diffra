// The full session list in the main card: Active, Pinned and Archived, with Restore and Delete for
// archived sessions and Import JSONL; its rows also make Settings › Archived sessions.
import type { ReactNode } from "react";
import type { SessionSummary, Workspace, WorkspacesSnapshot } from "../../shared/ipc.ts";
import { LIST_TABS, type ListTab, listSessions, type RowTime, rowTime } from "../../shared/session-list.ts";
import { useActions } from "../actions.tsx";
import { useT } from "../i18n.tsx";
import { request } from "../request.ts";
import { ago } from "../time.ts";
import { WorkspaceIcon } from "./WorkspaceIcon.tsx";

export function SessionList({ snapshot, tab }: { snapshot: WorkspacesSnapshot; tab: ListTab }) {
	const t = useT();
	const actions = useActions();
	return (
		<div className="list-page">
			<header className="titlebar">
				<fieldset className="seg" aria-label={t("list.label")}>
					{LIST_TABS.map((value) => (
						<button
							type="button"
							key={value}
							aria-pressed={tab === value}
							onClick={() => actions.navigate({ kind: "list", tab: value })}
						>
							{t(`list.${value}`)} {listSessions(snapshot, value).length}
						</button>
					))}
				</fieldset>
				<span className="sp" />
				<button type="button" className="btn sm" onClick={actions.importSession}>
					{t("list.import")}
				</button>
			</header>
			<div className="list-scroll">
				<SessionRows
					sessions={listSessions(snapshot, tab)}
					workspaces={snapshot.workspaces}
					trailing={(session) => (
						<>
							{session.archivedAt !== null && <RestoreButton session={session} />}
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
						</>
					)}
				/>
			</div>
		</div>
	);
}

/** Sessions as list rows: the workspace's icon, the title, where and when, and `trailing`'s buttons. */
export function SessionRows({
	sessions,
	workspaces,
	trailing,
}: {
	sessions: SessionSummary[];
	workspaces: Workspace[];
	trailing: (session: SessionSummary) => ReactNode;
}) {
	const t = useT();
	const actions = useActions();
	const byId = new Map(workspaces.map((workspace) => [workspace.id, workspace]));
	const now = Date.now();
	if (sessions.length === 0) return <p className="faint list-empty">{t("list.empty")}</p>;
	return (
		<ul className="list">
			{sessions.map((session) => {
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
									when: rowTimeText(rowTime(session, now), now, t),
								})}
							</span>
						</button>
						{trailing(session)}
					</li>
				);
			})}
		</ul>
	);
}

/** Puts an archived session back in the sidebar. */
export function RestoreButton({ session }: { session: SessionSummary }) {
	const t = useT();
	const actions = useActions();
	return (
		<button
			type="button"
			className="btn ghost sm"
			onClick={() =>
				request("session.flags", { sessionId: session.id, flags: { archived: false } }).catch(actions.report)
			}
		>
			{t("menu.session.restore")}
		</button>
	);
}

function rowTimeText(time: RowTime, now: number, t: ReturnType<typeof useT>): string {
	switch (time.kind) {
		case "modified":
			return ago(time.at, now, t);
		case "archived":
			return t("list.archivedAgo", { when: ago(time.at, now, t) });
		case "archived-now":
			return t("list.archivedNow");
	}
}
