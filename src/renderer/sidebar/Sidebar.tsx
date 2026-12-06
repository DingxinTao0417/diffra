// The sidebar: the logo, Search, New session, Extensions, SSH and Todos (with how many are due) on top; pinned sessions; the projects, each with
// its sessions (pinned in the project first, then the newest) and, on hover, its menu, New session and a chevron; a
// project on a server marks its icon and shows its machine's state; the Default section with the
// sessions started without a folder; Settings at the bottom. How the lists are sorted and what is collapsed is the
// window's view state (view-state.ts).
import {
	Blocks,
	ChevronDown,
	ChevronRight,
	EllipsisVertical,
	FolderPlus,
	ListFilter,
	ListTodo,
	Maximize2,
	MessageCirclePlus,
	Minimize2,
	Pin,
	Search,
	Server,
	Settings,
	SquarePen,
} from "lucide-react";
import { type MouseEvent, type ReactNode, useState } from "react";
import type { SessionSummary, Workspace, WorkspacesSnapshot } from "../../shared/ipc.ts";
import type { StringKey } from "../../shared/strings.ts";
import { localDate, dueCount as todosDue } from "../../shared/todos.ts";
import { useActions, type View } from "../actions.tsx";
import { useT } from "../i18n.tsx";
import { remoteLabel, remoteMachine } from "../servers/remote.ts";
import { ConnectionMark } from "../servers/ServerRows.tsx";
import { useServers, useTodos } from "../streams.ts";
import { ago } from "../time.ts";
import { LogoLockup } from "../ui/Logo.tsx";
import { Menu } from "../ui/Menu.tsx";
import type { PopoverAnchor } from "../ui/Popover.tsx";
import {
	DEFAULT_SECTION,
	PROJECT_SORTS,
	PROJECTS_SECTION,
	type ProjectSort,
	SESSION_SORTS,
	type SessionSort,
	useSidebarView,
} from "./view-state.ts";
import { WorkspaceIcon } from "./WorkspaceIcon.tsx";

// A project and the Default section show this many sessions until "Show more".
const SHOWN = 8;

const PROJECT_SORT_LABELS: Record<ProjectSort, StringKey> = {
	activity: "sidebar.sortActivity",
	name: "sidebar.sortName",
	added: "sidebar.sortAdded",
};
const SESSION_SORT_LABELS: Record<SessionSort, StringKey> = {
	updated: "sidebar.sortUpdated",
	name: "sidebar.sortName",
};

export function Sidebar({
	workspaces,
	view,
	onSettings,
}: {
	workspaces: WorkspacesSnapshot | null;
	view: View;
	onSettings: () => void;
}) {
	const t = useT();
	const actions = useActions();
	const [shown, changeShown] = useSidebarView();
	const todos = useTodos();
	const due = todos ? todosDue(todos.todos, localDate(new Date())) : 0;
	const [sortMenu, setSortMenu] = useState<{ list: "projects" | "default"; anchor: PopoverAnchor } | null>(null);
	const current = view.kind === "session" || view.kind === "subagent" || view.kind === "tree" ? view.sessionId : null;
	// An archived project is put away with its sessions; Settings › Archived sessions lists it.
	const listed = workspaces?.workspaces.filter((workspace) => workspace.archivedAt === null) ?? [];
	const byId = new Map(listed.map((workspace) => [workspace.id, workspace]));
	const active =
		workspaces?.sessions.filter((session) => session.archivedAt === null && byId.has(session.workspaceId)) ?? [];
	const pinned = active.filter((session) => session.pinned).sort(newestFirst);
	const grouped = active.filter((session) => !session.pinned);
	const projects = sortProjects(
		listed.filter((workspace) => !workspace.isDefault),
		active,
		shown.projectSort,
	);
	const fallback = listed.find((workspace) => workspace.isDefault);
	const collapsed = new Set(shown.collapsed);
	const allCollapsed = projects.length > 0 && projects.every(({ id }) => collapsed.has(id));
	const toggle = (id: string) =>
		changeShown((state) => ({
			...state,
			collapsed: state.collapsed.includes(id)
				? state.collapsed.filter((each) => each !== id)
				: [...state.collapsed, id],
		}));
	const toggleAll = () => {
		const ids = projects.map(({ id }) => id);
		changeShown((state) => ({
			...state,
			collapsed: [...state.collapsed.filter((id) => !ids.includes(id)), ...(allCollapsed ? [] : ids)],
		}));
	};
	const openSort = (list: "projects" | "default") => (event: MouseEvent<HTMLButtonElement>) =>
		setSortMenu({ list, anchor: { kind: "below", rect: event.currentTarget.getBoundingClientRect(), align: "end" } });
	return (
		<nav className="side" aria-label={t("sidebar.label")}>
			<div className="side-top">
				<LogoLockup height={22} />
				<button type="button" className="side-search" onClick={actions.search}>
					<Search size={15} strokeWidth={1.7} aria-hidden="true" />
					{t("sidebar.search")}
				</button>
				<div className="grp">
					<button
						type="button"
						className={view.kind === "home" ? "sess side-new on" : "sess side-new"}
						aria-current={view.kind === "home" ? "page" : undefined}
						onClick={() => actions.navigate({ kind: "home", workspaceId: null })}
					>
						<SquarePen size={16} strokeWidth={1.7} aria-hidden="true" />
						{t("sidebar.newSession")}
					</button>
					<button
						type="button"
						className={view.kind === "extensions" ? "sess side-new on" : "sess side-new"}
						aria-current={view.kind === "extensions" ? "page" : undefined}
						onClick={() => actions.navigate({ kind: "extensions", tab: "packages" })}
					>
						<Blocks size={16} strokeWidth={1.7} aria-hidden="true" />
						{t("sidebar.extensions")}
					</button>
					<button
						type="button"
						className={view.kind === "servers" ? "sess side-new on" : "sess side-new"}
						aria-current={view.kind === "servers" ? "page" : undefined}
						onClick={() => actions.navigate({ kind: "servers" })}
					>
						<Server size={16} strokeWidth={1.7} aria-hidden="true" />
						{t("sidebar.ssh")}
					</button>
					<button
						type="button"
						className={view.kind === "todos" ? "sess side-new on" : "sess side-new"}
						aria-current={view.kind === "todos" ? "page" : undefined}
						onClick={() => actions.navigate({ kind: "todos" })}
					>
						<ListTodo size={16} strokeWidth={1.7} aria-hidden="true" />
						<span className="grow">{t("sidebar.todos")}</span>
						{due > 0 && (
							<span className="todo-due-count" title={t("todos.dueCount", { count: String(due) })}>
								{due}
							</span>
						)}
					</button>
				</div>
			</div>
			<div className="side-scroll">
				{pinned.length > 0 && (
					<section className="grp" aria-label={t("sidebar.pinned")}>
						<div className="sec-h">{t("sidebar.pinned")}</div>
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
				<div className="grp">
					<SectionHeader
						title={t("sidebar.projects")}
						collapsed={collapsed.has(PROJECTS_SECTION)}
						onToggle={() => toggle(PROJECTS_SECTION)}
					>
						<button
							type="button"
							className="side-ibtn"
							aria-label={t(allCollapsed ? "sidebar.expandAll" : "sidebar.collapseAll")}
							disabled={projects.length === 0}
							onClick={toggleAll}
						>
							{allCollapsed ? (
								<Maximize2 size={14} strokeWidth={1.7} aria-hidden="true" />
							) : (
								<Minimize2 size={14} strokeWidth={1.7} aria-hidden="true" />
							)}
						</button>
						<button
							type="button"
							className="side-ibtn"
							aria-label={t("sidebar.sortProjects")}
							aria-haspopup="menu"
							onClick={openSort("projects")}
						>
							<ListFilter size={15} strokeWidth={1.7} aria-hidden="true" />
						</button>
						<button
							type="button"
							className="side-ibtn"
							aria-label={t("sidebar.addProject")}
							onClick={actions.newWorkspace}
						>
							<FolderPlus size={15} strokeWidth={1.7} aria-hidden="true" />
						</button>
					</SectionHeader>
					{!collapsed.has(PROJECTS_SECTION) &&
						(workspaces && projects.length === 0 ? (
							<p className="side-empty">{t("sidebar.empty")}</p>
						) : (
							projects.map((workspace) => (
								<ProjectGroup
									key={workspace.id}
									workspace={workspace}
									sessions={grouped.filter((session) => session.workspaceId === workspace.id)}
									current={current}
									collapsed={collapsed.has(workspace.id)}
									onToggle={() => toggle(workspace.id)}
								/>
							))
						))}
				</div>
				{fallback && (
					<section className="grp" aria-label={fallback.name}>
						<SectionHeader
							title={fallback.name}
							collapsed={collapsed.has(DEFAULT_SECTION)}
							onToggle={() => toggle(DEFAULT_SECTION)}
						>
							<button
								type="button"
								className="side-ibtn"
								aria-label={t("sidebar.sortDefault")}
								aria-haspopup="menu"
								onClick={openSort("default")}
							>
								<ListFilter size={15} strokeWidth={1.7} aria-hidden="true" />
							</button>
							<button
								type="button"
								className="side-ibtn"
								aria-label={t("sidebar.newSessionIn", { name: fallback.name })}
								onClick={() => actions.navigate({ kind: "home", workspaceId: fallback.id })}
							>
								<MessageCirclePlus size={15} strokeWidth={1.7} aria-hidden="true" />
							</button>
						</SectionHeader>
						{!collapsed.has(DEFAULT_SECTION) && (
							<GroupSessions
								sessions={grouped.filter((session) => session.workspaceId === fallback.id)}
								current={current}
								order={shown.defaultSort === "name" ? byTitle : newestFirst}
								empty={t("sidebar.noSessions")}
							/>
						)}
					</section>
				)}
			</div>
			<div className="side-foot">
				<button type="button" className="sess" onClick={onSettings}>
					<Settings size={16} strokeWidth={1.7} aria-hidden="true" />
					{t("sidebar.settings")}
				</button>
			</div>
			{sortMenu && (
				<Menu
					anchor={sortMenu.anchor}
					label={t(sortMenu.list === "projects" ? "sidebar.sortProjects" : "sidebar.sortDefault")}
					onClose={() => setSortMenu(null)}
					entries={
						sortMenu.list === "projects"
							? PROJECT_SORTS.map((sort) => ({
									kind: "item",
									label: t(PROJECT_SORT_LABELS[sort]),
									selected: shown.projectSort === sort,
									onSelect: () => changeShown((state) => ({ ...state, projectSort: sort })),
								}))
							: SESSION_SORTS.map((sort) => ({
									kind: "item",
									label: t(SESSION_SORT_LABELS[sort]),
									selected: shown.defaultSort === sort,
									onSelect: () => changeShown((state) => ({ ...state, defaultSort: sort })),
								}))
					}
				/>
			)}
		</nav>
	);
}

/** A section's title, which collapses the section, and its buttons on the right. */
function SectionHeader({
	title,
	collapsed,
	onToggle,
	children,
}: {
	title: string;
	collapsed: boolean;
	onToggle: () => void;
	children: ReactNode;
}) {
	return (
		<div className="sec-h">
			<button type="button" className="sec-title" aria-expanded={!collapsed} onClick={onToggle}>
				{title}
				{collapsed ? (
					<ChevronRight size={13} strokeWidth={1.8} aria-hidden="true" />
				) : (
					<ChevronDown size={13} strokeWidth={1.8} aria-hidden="true" />
				)}
			</button>
			<span className="sp" />
			{children}
		</div>
	);
}

function ProjectGroup({
	workspace,
	sessions,
	current,
	collapsed,
	onToggle,
}: {
	workspace: Workspace;
	sessions: SessionSummary[];
	current: string | null;
	collapsed: boolean;
	onToggle: () => void;
}) {
	const t = useT();
	const actions = useActions();
	const servers = useServers();
	const remote = workspace.remote;
	const machine = remote && remoteMachine(servers, remote);
	return (
		<section className="grp proj-grp" aria-label={workspace.name}>
			<div className="proj">
				<button
					type="button"
					className="proj-main"
					title={remote ? remoteLabel(remote, machine) : workspace.folder}
					aria-expanded={!collapsed}
					onClick={onToggle}
					onContextMenu={(event) => {
						event.preventDefault();
						actions.workspaceMenu(workspace, { kind: "point", x: event.clientX, y: event.clientY });
					}}
				>
					<span className="ws-wrap">
						<WorkspaceIcon workspace={workspace} />
						{remote && (
							<span className="ws-remote" role="img" aria-label={t("sidebar.onServer")}>
								<Server size={8} strokeWidth={2.4} aria-hidden="true" />
							</span>
						)}
					</span>
					<span className="grow ell">{workspace.name}</span>
					{remote &&
						(machine ? (
							<ConnectionMark state={machine.state} />
						) : (
							<span className="badge b-warn">{t("sidebar.serverGone")}</span>
						))}
					{workspace.pinned && (
						<Pin className="proj-pin" size={13} strokeWidth={1.8} role="img" aria-label={t("sidebar.pinned")} />
					)}
					{workspace.missing && <span className="badge b-warn">{t("sidebar.folderMissing")}</span>}
				</button>
				<button
					type="button"
					className="side-ibtn"
					aria-label={t("sidebar.workspaceMenu", { name: workspace.name })}
					aria-haspopup="menu"
					onClick={(event) =>
						actions.workspaceMenu(workspace, { kind: "below", rect: event.currentTarget.getBoundingClientRect() })
					}
				>
					<EllipsisVertical size={15} strokeWidth={1.7} aria-hidden="true" />
				</button>
				<button
					type="button"
					className="side-ibtn"
					aria-label={t("sidebar.newSessionIn", { name: workspace.name })}
					onClick={() => actions.navigate({ kind: "home", workspaceId: workspace.id })}
				>
					<MessageCirclePlus size={15} strokeWidth={1.7} aria-hidden="true" />
				</button>
				<button
					type="button"
					className="side-ibtn"
					aria-label={t(collapsed ? "sidebar.expand" : "sidebar.collapse", { name: workspace.name })}
					onClick={onToggle}
				>
					{collapsed ? (
						<ChevronRight size={15} strokeWidth={1.7} aria-hidden="true" />
					) : (
						<ChevronDown size={15} strokeWidth={1.7} aria-hidden="true" />
					)}
				</button>
			</div>
			{!collapsed && <GroupSessions sessions={sessions} current={current} order={newestFirst} empty={null} />}
		</section>
	);
}

/** A group's sessions: those pinned in the workspace first, then in `order`; "Show more" after the first ones. */
function GroupSessions({
	sessions,
	current,
	order,
	empty,
}: {
	sessions: SessionSummary[];
	current: string | null;
	order: (a: SessionSummary, b: SessionSummary) => number;
	/** What the group says without sessions; null says nothing. */
	empty: string | null;
}) {
	const t = useT();
	const [expanded, setExpanded] = useState(false);
	const ordered = [...sessions].sort(
		(a, b) => Number(b.pinnedInWorkspace) - Number(a.pinnedInWorkspace) || order(a, b),
	);
	const shown = expanded ? ordered : ordered.slice(0, SHOWN);
	return (
		<>
			{empty !== null && ordered.length === 0 && <p className="side-empty">{empty}</p>}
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
		</>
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

// Pinned projects first, then by the sort; "added" keeps the store's order, which a stable sort leaves alone.
function sortProjects(projects: Workspace[], sessions: SessionSummary[], sort: ProjectSort): Workspace[] {
	const latest = new Map<string, number>();
	for (const session of sessions) {
		latest.set(session.workspaceId, Math.max(latest.get(session.workspaceId) ?? 0, session.modified));
	}
	const order = (a: Workspace, b: Workspace): number => {
		switch (sort) {
			case "activity":
				return (latest.get(b.id) ?? 0) - (latest.get(a.id) ?? 0);
			case "name":
				return a.name.localeCompare(b.name);
			case "added":
				return 0;
		}
	};
	return [...projects].sort((a, b) => Number(b.pinned) - Number(a.pinned) || order(a, b));
}

function newestFirst(a: SessionSummary, b: SessionSummary): number {
	return b.modified - a.modified;
}

function byTitle(a: SessionSummary, b: SessionSummary): number {
	return (a.title ?? "").localeCompare(b.title ?? "") || newestFirst(a, b);
}
