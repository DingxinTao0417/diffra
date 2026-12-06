// Settings › Archived sessions: the projects the user archived, each with Restore, above the sessions the user
// archived, newest first, with Restore and Delete… as the board shows them.
import { listSessions } from "../../shared/session-list.ts";
import { useActions } from "../actions.tsx";
import { useT } from "../i18n.tsx";
import { request } from "../request.ts";
import { workspaceFolder } from "../servers/remote.ts";
import { RestoreButton, SessionRows } from "../sidebar/SessionList.tsx";
import { WorkspaceIcon } from "../sidebar/WorkspaceIcon.tsx";
import { useWorkspaces } from "../streams.ts";
import { Page, PageHeader, SettingsSection } from "./controls.tsx";

export function ArchivedPage() {
	const t = useT();
	const actions = useActions();
	const workspaces = useWorkspaces();
	const projects = (workspaces?.workspaces ?? [])
		.filter((workspace) => workspace.archivedAt !== null)
		.sort((a, b) => (b.archivedAt ?? 0) - (a.archivedAt ?? 0));
	return (
		<Page>
			<PageHeader title={t("settings.archived")} description={t("archived.intro")} />
			{projects.length > 0 && (
				<SettingsSection title={t("archived.projects")}>
					<div className="box">
						<ul className="list" aria-label={t("archived.projects")}>
							{projects.map((workspace) => (
								<li key={workspace.id} className="li">
									<WorkspaceIcon workspace={workspace} />
									<span className="grow">
										<span className="b ell">{workspace.name}</span>
										{workspace.missing && <span className="badge b-warn">{t("sidebar.folderMissing")}</span>}
										<br />
										<span className="xs faint mono">{workspaceFolder(workspace)}</span>
									</span>
									<button
										type="button"
										className="btn ghost sm"
										onClick={() =>
											request("workspace.flags", {
												workspaceId: workspace.id,
												flags: { archived: false },
											}).catch(actions.report)
										}
									>
										{t("menu.session.restore")}
									</button>
								</li>
							))}
						</ul>
					</div>
				</SettingsSection>
			)}
			<SettingsSection title={t("archived.sessions")}>
				{workspaces && (
					<div className="box">
						<SessionRows
							sessions={listSessions(workspaces)}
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
			</SettingsSection>
		</Page>
	);
}
