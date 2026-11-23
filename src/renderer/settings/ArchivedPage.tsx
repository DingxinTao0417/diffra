// Settings › Archived sessions: the sessions the user archived, newest first, with Restore and Delete… as the board
// shows them; the same list as the sidebar's Archived tab.
import { listSessions } from "../../shared/session-list.ts";
import { useActions } from "../actions.tsx";
import { useT } from "../i18n.tsx";
import { RestoreButton, SessionRows } from "../sidebar/SessionList.tsx";
import { useWorkspaces } from "../streams.ts";
import { Page } from "./controls.tsx";

export function ArchivedPage() {
	const t = useT();
	const actions = useActions();
	const workspaces = useWorkspaces();
	return (
		<Page>
			<div className="col g4">
				<h1 className="h1">{t("settings.archived")}</h1>
				<p className="muted sm">{t("archived.intro")}</p>
			</div>
			{workspaces && (
				<div className="box">
					<SessionRows
						sessions={listSessions(workspaces, "archived")}
						workspaces={workspaces.workspaces}
						trailing={(session) => (
							<>
								<RestoreButton session={session} />
								<button
									type="button"
									className="btn ghost sm danger"
									onClick={() => actions.deleteSession(session)}
								>
									{t("menu.session.delete")}
								</button>
							</>
						)}
					/>
				</div>
			)}
		</Page>
	);
}
