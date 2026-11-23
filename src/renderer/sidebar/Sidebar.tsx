// The sidebar: Search and New session, pinned sessions, then each workspace with its sessions (pinned in
// the workspace first, then the newest), their state and unread marks, and Archived and Settings at the bottom.
import { type MouseEvent, useState } from "react";
import type { Platform, SessionSummary, Workspace, WorkspacesSnapshot } from "../../shared/ipc.ts";
import { useActions, type View } from "../actions.tsx";
import { useT } from "../i18n.tsx";
import { ago } from "../time.ts";
import { WorkspaceIcon } from "./WorkspaceIcon.tsx";

// A workspace shows this many sessions until "Show more".
const SHOWN = 8;

export function Sidebar({
	workspaces,
	view,
	platform,
	onSettings,
}: {
	workspaces: WorkspacesSnapshot | null;
	view: View;
	platform: Platform;
	onSettings: () => void;
}) {
	const t = useT();
	const actions = useActions();
	const current = view.kind === "session" || view.kind === "subagent" || view.kind === "tree" ? view.sessionId : null;
	const mod = platform === "darwin" ? "⌘" : "Ctrl";
	const active = workspaces?.sessions.filter((session) => session.archivedAt === null) ?? [];
	const pinned = active.filter((session) => session.pinned).sort(newestFirst);
	const archived = (workspaces?.sessions.length ?? 0) - active.length;
	const byId = new Map(workspaces?.workspaces.map((workspace) => [workspace.id, workspace]));
	return (
		<nav className="side" aria-label={t("sidebar.label")}>
			<div className="side-top">
				<div className="side-h">
					<span className="logo" aria-hidden="true" />
					<span className="b">Diffra</span>
					<span className="sp" />
					<button type="button" className="btn ghost sm" onClick={actions.search}>
						{t("sidebar.search")} <span className="kbd">{mod} K</span>
					</button>
				</div>
				<button
					type="button"
					className="btn primary block"
					onClick={() => actions.navigate({ kind: "home", workspaceId: null })}
				>
					{t("sidebar.newSession")} <span className="kbd">{mod} N</span>
				</button>
			</div>
			<div className="side-scroll">
				{workspaces?.workspaces.length === 0 && (
					<div className="side-empty">
						<p>{t("sidebar.empty")}</p>
						<button type="button" className="btn sm" onClick={actions.newWorkspace}>
							{t("sidebar.addWorkspace")}
						</button>
					</div>
				)}
				{pinned.length > 0 && (
					<section className="grp" aria-label={t("sidebar.pinned")}>
						<div className="grp-h eyebrow">{t("sidebar.pinned")}</div>
						{pinned.map((session) => (
							<SessionRow
								key={session.id}
								session={session}
								current={session.id === current}
								workspace={byId.get(session.workspaceId)}
							/>
						))}
					</section>
				)}
				{workspaces?.workspaces.map((workspace) => (
					<WorkspaceGroup
						key={workspace.id}
						workspace={workspace}
						sessions={active.filter((session) => session.workspaceId === workspace.id && !session.pinned)}
						current={current}
					/>
				))}
				{(workspaces?.workspaces.length ?? 0) > 0 && (
					<button type="button" className="btn ghost sm add-ws" onClick={actions.newWorkspace}>
						{t("sidebar.addWorkspace")}
					</button>
				)}
			</div>
			<div className="side-foot">
				<button
					type="button"
					className={view.kind === "list" ? "sess on" : "sess"}
					onClick={() => actions.navigate({ kind: "list", tab: "archived" })}
				>
					<span className="grow">{t("sidebar.archived")}</span>
					<span className="faint xs">{archived}</span>
				</button>
				<button type="button" className="sess" onClick={onSettings}>
					<span className="grow">{t("sidebar.settings")}</span>
					<span className="kbd">{mod} ,</span>
				</button>
			</div>
		</nav>
	);
}

function WorkspaceGroup({
	workspace,
	sessions,
	current,
}: {
	workspace: Workspace;
	sessions: SessionSummary[];
	current: string | null;
}) {
	const t = useT();
	const actions = useActions();
	const [expanded, setExpanded] = useState(false);
	const ordered = [...sessions].sort(
		(a, b) => Number(b.pinnedInWorkspace) - Number(a.pinnedInWorkspace) || newestFirst(a, b),
	);
	const shown = expanded ? ordered : ordered.slice(0, SHOWN);
	const openMenu = (event: MouseEvent<HTMLButtonElement>) => {
		event.preventDefault();
		actions.workspaceMenu(workspace, { kind: "point", x: event.clientX, y: event.clientY });
	};
	return (
		<section className="grp" aria-label={workspace.name}>
			<div className="grp-h">
				<WorkspaceIcon workspace={workspace} />
				<button
					type="button"
					className="grp-name ell"
					title={workspace.folder}
					aria-label={t("sidebar.workspaceMenu", { name: workspace.name })}
					aria-haspopup="menu"
					onClick={(event) =>
						actions.workspaceMenu(workspace, { kind: "below", rect: event.currentTarget.getBoundingClientRect() })
					}
					onContextMenu={openMenu}
				>
					{workspace.name}
				</button>
				{workspace.missing && <span className="badge b-warn">{t("sidebar.folderMissing")}</span>}
				<button
					type="button"
					className="btn ghost sm icon"
					aria-label={t("sidebar.newSessionIn", { name: workspace.name })}
					onClick={() => actions.navigate({ kind: "home", workspaceId: workspace.id })}
				>
					＋
				</button>
			</div>
			{shown.map((session) => (
				<SessionRow key={session.id} session={session} current={session.id === current} workspace={undefined} />
			))}
			{ordered.length > SHOWN && (
				<button type="button" className="sess more" onClick={() => setExpanded((value) => !value)}>
					<span className="grow faint">
						{expanded ? t("sidebar.showLess") : t("sidebar.showMore", { count: String(ordered.length - SHOWN) })}
					</span>
				</button>
			)}
		</section>
	);
}

/** One session row; `workspace` adds the workspace's icon, in lists that mix workspaces. */
function SessionRow({
	session,
	current,
	workspace,
}: {
	session: SessionSummary;
	current: boolean;
	workspace: Workspace | undefined;
}) {
	const t = useT();
	const actions = useActions();
	const draft = session.title === null && session.messageCount === 0;
	return (
		<button
			type="button"
			className={current ? "sess on" : "sess"}
			aria-current={current ? "page" : undefined}
			onClick={() => actions.openSession(session.id)}
			onContextMenu={(event) => {
				event.preventDefault();
				actions.sessionMenu(session, { kind: "point", x: event.clientX, y: event.clientY });
			}}
			onKeyDown={(event) => {
				if (event.key === "F2") {
					event.preventDefault();
					actions.rename(session);
				} else if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) {
					event.preventDefault();
					actions.sessionMenu(session, { kind: "below", rect: event.currentTarget.getBoundingClientRect() });
				}
			}}
		>
			{workspace && <WorkspaceIcon workspace={workspace} />}
			<StateMark session={session} />
			<span className={session.unread ? "grow ell b" : "grow ell"}>{session.title ?? t("session.untitled")}</span>
			{session.state === "waiting" || session.state === "question" ? (
				<span className="xs warn">{t(session.state === "waiting" ? "sidebar.waiting" : "sidebar.question")}</span>
			) : (
				<span className="faint xs">{draft ? t("sidebar.draft") : ago(session.modified, Date.now(), t)}</span>
			)}
		</button>
	);
}

function StateMark({ session }: { session: SessionSummary }) {
	const t = useT();
	switch (session.state) {
		case "running":
			return <span className="spin" role="img" aria-label={t("sidebar.running")} />;
		case "waiting":
		case "question":
			return <span className="dot warn" role="img" aria-label={t("sidebar.waiting")} />;
		case "failed":
			return <span className="dot err" role="img" aria-label={t("sidebar.failed")} />;
		case "idle":
			return session.unread ? (
				<span className="dot info" role="img" aria-label={t("sidebar.unread")} />
			) : (
				<span className="dot hollow" aria-hidden="true" />
			);
	}
}

function newestFirst(a: SessionSummary, b: SessionSummary): number {
	return b.modified - a.modified;
}
