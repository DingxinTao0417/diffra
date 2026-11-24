// Sessions as list rows, as Settings › Archived sessions shows them, and the button that restores one.
import type { ReactNode } from "react";
import type { SessionSummary, Workspace } from "../../shared/ipc.ts";
import { type RowTime, rowTime } from "../../shared/session-list.ts";
import { useActions } from "../actions.tsx";
import { useT } from "../i18n.tsx";
import { request } from "../request.ts";
import { ago } from "../time.ts";
import { WorkspaceIcon } from "./WorkspaceIcon.tsx";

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
