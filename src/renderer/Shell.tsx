// The window frame: window bar on top, sidebar (or the settings navigation) and the inset main card below
// it, or the first-run setup in their place until it is finished. It keeps the navigation history and the one menu
// or dialog that is open, and provides the actions the pages call. The Extensions view is about the folder of the
// session or new-session page the user works in; the SSH view lists the servers and opens folders on them.
import {
	Activity,
	Archive,
	FolderMinus,
	ListTree,
	MessageCirclePlus,
	PencilLine,
	Pin,
	PinOff,
	Plug,
	ServerCog,
	SquareArrowUpRight,
	Unplug,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import { paletteSession } from "../shared/files.ts";
import type {
	AppInfo,
	ImportPreview,
	SessionSummary,
	TrustPrompt,
	WindowState,
	Workspace,
	WorkspaceFlagChanges,
	WorkspacesSnapshot,
} from "../shared/ipc.ts";
import type { SettingsPage } from "../shared/settings.ts";
import { type SettingsOrigin, type SettingsProject, settingsProject } from "../shared/settings-project.ts";
import { type Actions, ActionsContext, type SignInStart, useActions, type View } from "./actions.tsx";
import { DeleteDialog } from "./dialogs/DeleteDialog.tsx";
import { ExportDialog } from "./dialogs/ExportDialog.tsx";
import { ForkDialog } from "./dialogs/ForkDialog.tsx";
import { ImportDialog } from "./dialogs/ImportDialog.tsx";
import { MissingFolderDialog } from "./dialogs/MissingFolderDialog.tsx";
import { RenameDialog } from "./dialogs/RenameDialog.tsx";
import { SessionInfoDialog } from "./dialogs/SessionInfoDialog.tsx";
import { TrustDialog } from "./dialogs/TrustDialog.tsx";
import { WorkspaceDialog } from "./dialogs/WorkspaceDialog.tsx";
import { ExtensionsPage } from "./extensions/ExtensionsPage.tsx";
import { useT } from "./i18n.tsx";
import { ModelMenu, type ModelMenuTarget } from "./models/ModelMenu.tsx";
import { Onboarding } from "./onboarding/Onboarding.tsx";
import { request } from "./request.ts";
import { FolderPicker, type PickedFolder } from "./servers/FolderPicker.tsx";
import { remoteMachine } from "./servers/remote.ts";
import { ServerDialog } from "./servers/ServerDialog.tsx";
import { ServerPrompts } from "./servers/ServerPrompt.tsx";
import { ServersPage } from "./servers/ServersPage.tsx";
import { Home } from "./session/Home.tsx";
import { mention } from "./session/mentions.ts";
import { SessionView } from "./session/SessionView.tsx";
import { AppearancePage } from "./settings/AppearancePage.tsx";
import { ArchivedPage } from "./settings/ArchivedPage.tsx";
import { GeneralPage } from "./settings/GeneralPage.tsx";
import { HooksPage } from "./settings/HooksPage.tsx";
import { InstructionsPage } from "./settings/InstructionsPage.tsx";
import { MemoryPage } from "./settings/MemoryPage.tsx";
import { ModelsPage } from "./settings/ModelsPage.tsx";
import { ModelThinkingDialog } from "./settings/ModelThinkingDialog.tsx";
import { PermissionsPage } from "./settings/PermissionsPage.tsx";
import { SettingsNav } from "./settings/SettingsNav.tsx";
import { SubagentsPage } from "./settings/SubagentsPage.tsx";
import { TrustPage } from "./settings/TrustPage.tsx";
import { WorktreesPage } from "./settings/WorktreesPage.tsx";
import { SearchPalette } from "./sidebar/SearchPalette.tsx";
import { Sidebar } from "./sidebar/Sidebar.tsx";
import { sessionMenuEntries } from "./sidebar/session-menu.ts";
import { SignInDialog } from "./sign-in/SignInDialog.tsx";
import { useCommands, useServers, useWorkspaces } from "./streams.ts";
import { AboutPage } from "./support/AboutPage.tsx";
import { ReportPage } from "./support/ReportPage.tsx";
import { TodosPage } from "./todos/TodosPage.tsx";
import { Menu, type MenuEntry } from "./ui/Menu.tsx";
import type { PopoverAnchor } from "./ui/Popover.tsx";
import { WindowBar } from "./WindowBar.tsx";

/** The one menu or dialog open over the window. */
type Overlay =
	| { kind: "none" }
	| { kind: "session-menu"; session: SessionSummary; anchor: PopoverAnchor; lastReply: string | undefined }
	| { kind: "workspace-menu"; workspace: Workspace; anchor: PopoverAnchor }
	| { kind: "workspace"; folder: string; workspace: Workspace | null; remote?: PickedFolder }
	| { kind: "remote-folder"; machineId: string | null }
	| { kind: "edit-server"; serverId: string }
	| { kind: "trust"; prompt: TrustPrompt; done: () => void }
	| { kind: "missing"; session: SessionSummary; folder: string }
	| { kind: "rename"; session: SessionSummary }
	| { kind: "fork"; session: SessionSummary }
	| { kind: "info"; sessionId: string }
	| { kind: "export"; session: SessionSummary }
	| { kind: "delete"; session: SessionSummary }
	| { kind: "import"; preview: ImportPreview }
	| { kind: "search" }
	| { kind: "model-menu"; anchor: PopoverAnchor; target: ModelMenuTarget }
	| { kind: "sign-in"; start: SignInStart | null }
	| { kind: "model-thinking" };

type History = { entries: View[]; index: number };
type HistoryChange = { kind: "push"; view: View } | { kind: "back" } | { kind: "forward" };

function changeHistory(history: History, change: HistoryChange): History {
	switch (change.kind) {
		case "push":
			// Going to the page on screen adds no entry: the menu shortcut and the window's own key handler can
			// both open Settings.
			if (JSON.stringify(history.entries[history.index]) === JSON.stringify(change.view)) return history;
			return { entries: [...history.entries.slice(0, history.index + 1), change.view], index: history.index + 1 };
		case "back":
			return { ...history, index: Math.max(0, history.index - 1) };
		case "forward":
			return { ...history, index: Math.min(history.entries.length - 1, history.index + 1) };
	}
}

/**
 * `sessionOnly` makes a window that shows one session, without the sidebar (a clicked notification's session while
 * no app window is open); `start` opens a main window at a settings page (Help › About Diffra with no window open)
 * or the Extensions view.
 */
export function Shell({
	info,
	windowState,
	sessionOnly,
	start,
}: {
	info: AppInfo;
	windowState: WindowState;
	sessionOnly: string | null;
	start: View | null;
}) {
	const t = useT();
	const [sidebarOpen, setSidebarOpen] = useState(sessionOnly === null);
	const [onboarding, setOnboarding] = useState(info.onboarding && sessionOnly === null);
	const [history, dispatchHistory] = useReducer(changeHistory, {
		entries: [
			sessionOnly ? { kind: "session", sessionId: sessionOnly } : (start ?? { kind: "home", workspaceId: null }),
		],
		index: 0,
	});
	const [overlay, setOverlay] = useState<Overlay>({ kind: "none" });
	const [error, setError] = useState<string | null>(null);
	const workspaces = useWorkspaces();
	// What the new-session page and the pickers offer: an archived project is put away until it is restored.
	const listed = useMemo(
		() => workspaces?.workspaces.filter((workspace) => workspace.archivedAt === null) ?? [],
		[workspaces],
	);
	const view = history.entries[history.index] ?? { kind: "home", workspaceId: null };
	// The view the user works in: the one on screen, or under Settings, Extensions, SSH and Todos the last one before them.
	const work = AWAY.has(view.kind)
		? (history.entries.slice(0, history.index).findLast((entry) => !AWAY.has(entry.kind)) ?? {
				kind: "home",
				workspaceId: null,
			})
		: view;
	// The workspace the new-session page starts in, which its picker may have changed.
	const [homeWorkspace, setHomeWorkspace] = useState<string | null>(null);
	const close = useCallback(() => setOverlay({ kind: "none" }), []);
	// The view the actions see when they run, without making new actions for every page.
	const shownView = useRef(view);
	shownView.current = view;

	const actions = useMemo<Actions>(() => {
		const report = (failure: unknown) => setError(failure instanceof Error ? failure.message : String(failure));
		const navigate = (next: View) => dispatchHistory({ kind: "push", view: next });
		// Opens a session; resolves whether it opened, or asks where to run it when its folder is gone.
		const open = async (id: string): Promise<boolean> => {
			const result = await request("session.open", { sessionId: id });
			if (result.kind === "opened") {
				navigate({ kind: "session", sessionId: id });
				return true;
			}
			const session = workspaces?.sessions.find((summary) => summary.id === id);
			if (session) setOverlay({ kind: "missing", session, folder: result.folder });
			return false;
		};
		return {
			navigate,
			report,
			openSession: (id) => {
				open(id).catch(report);
			},
			openFile: (workspaceId, path) => {
				const shown = shownView.current;
				const sessionId = paletteSession(
					workspaces?.sessions ?? [],
					workspaceId,
					shown.kind === "session" || shown.kind === "subagent" || shown.kind === "tree" ? shown.sessionId : null,
				);
				if (sessionId === null) {
					request("file.reveal", { workspaceId, path }).catch(report);
					return;
				}
				open(sessionId)
					.then((opened) => (opened ? request("files.open", { sessionId, path, lines: null }) : null))
					.catch(report);
			},
			openFiles: (workspaceId) => {
				const sessionId = paletteSession(workspaces?.sessions ?? [], workspaceId, null);
				if (sessionId === null) {
					// A remote folder is on its machine: its Files pane comes with a session there.
					const remote = workspaces?.workspaces.find(({ id }) => id === workspaceId)?.remote;
					if (remote) report(t("remote.filesNeedSession"));
					else request("workspace.reveal", { workspaceId }).catch(report);
					return;
				}
				open(sessionId)
					.then((opened) => (opened ? request("panel.open", { sessionId, pane: "files" }) : null))
					.catch(report);
			},
			startSession: async (workspace, location, model, approval, message) => {
				// A remote workspace has no project resources here to trust: its sessions never load them.
				const prompt = workspace.remote ? null : await request("trust.check", { folder: workspace.folder });
				if (prompt) await new Promise<void>((done) => setOverlay({ kind: "trust", prompt, done }));
				const { sessionId } = await request("session.create", {
					workspaceId: workspace.id,
					location,
					model,
					approval,
				});
				await request("session.prompt", { sessionId, ...message });
				return sessionId;
			},
			sessionMenu: (session, anchor, lastReply) => setOverlay({ kind: "session-menu", session, anchor, lastReply }),
			openTree: (id) => {
				open(id)
					.then((opened) => {
						if (opened) navigate({ kind: "tree", sessionId: id });
					})
					.catch(report);
			},
			rename: (session) => setOverlay({ kind: "rename", session }),
			forkFrom: (session) => setOverlay({ kind: "fork", session }),
			exportSession: (session) => setOverlay({ kind: "export", session }),
			deleteSession: (session) => setOverlay({ kind: "delete", session }),
			sessionInfo: (sessionId) => setOverlay({ kind: "info", sessionId }),
			workspaceMenu: (workspace, anchor) => setOverlay({ kind: "workspace-menu", workspace, anchor }),
			newWorkspace: () => {
				request("workspace.pickFolder", {})
					.then((folder) => {
						if (folder) setOverlay({ kind: "workspace", folder, workspace: null });
					})
					.catch(report);
			},
			openRemoteFolder: (machineId) => setOverlay({ kind: "remote-folder", machineId }),
			search: () => setOverlay({ kind: "search" }),
			importSession: () => {
				request("session.importPick", {})
					.then((preview) => {
						if (preview) setOverlay({ kind: "import", preview });
					})
					.catch(report);
			},
			modelMenu: (anchor, target) => setOverlay({ kind: "model-menu", anchor, target }),
			signIn: (start) => setOverlay({ kind: "sign-in", start: start ?? null }),
			modelThinking: () => setOverlay({ kind: "model-thinking" }),
		};
	}, [workspaces, t]);

	// A session window opens its session once; the actions change with every workspace update.
	const openedSession = useRef(false);
	useEffect(() => {
		if (!sessionOnly || openedSession.current) return;
		openedSession.current = true;
		actions.openSession(sessionOnly);
	}, [sessionOnly, actions]);

	const openSettings = useCallback(
		(page: SettingsPage = "general") => dispatchHistory({ kind: "push", view: { kind: "settings", page } }),
		[],
	);

	// Ctrl K searches and Ctrl , opens Settings; Alt Left and Right (Cmd [ and ] on macOS) move through the
	// history, as in a browser.
	useEffect(() => {
		const onKey = (event: KeyboardEvent) => {
			const mac = info.platform === "darwin";
			const mod = mac ? event.metaKey : event.ctrlKey;
			// The menu's accelerators open search and settings too; doing it twice is harmless.
			if (mod && event.key.toLowerCase() === "k") {
				event.preventDefault();
				setOverlay({ kind: "search" });
			} else if (mod && event.key === "," && !sessionOnly) {
				event.preventDefault();
				openSettings();
			} else if (mac ? event.metaKey && event.key === "[" : event.altKey && event.key === "ArrowLeft") {
				dispatchHistory({ kind: "back" });
			} else if (mac ? event.metaKey && event.key === "]" : event.altKey && event.key === "ArrowRight") {
				dispatchHistory({ kind: "forward" });
			}
		};
		document.addEventListener("keydown", onKey);
		return () => document.removeEventListener("keydown", onKey);
	}, [info.platform, sessionOnly, openSettings]);

	useCommands((command) => {
		switch (command.kind) {
			case "new-session":
				actions.navigate({ kind: "home", workspaceId: currentWorkspaceId(view, workspaces?.sessions ?? []) });
				return;
			case "search":
				actions.search();
				return;
			case "import":
				actions.importSession();
				return;
			case "settings":
				if (!sessionOnly) openSettings(command.page);
				return;
			case "open-session":
				actions.openSession(command.sessionId);
				return;
			case "mention":
				mention(command.sessionId, command.text);
				return;
		}
	});

	// "Back to sessions" returns to the last page before Settings, or to the new-session page.
	const leaveSettings = () =>
		actions.navigate(
			history.entries.slice(0, history.index).findLast((entry) => entry.kind !== "settings") ?? {
				kind: "home",
				workspaceId: null,
			},
		);

	const shown = view.kind === "session" || view.kind === "subagent" || view.kind === "tree" ? view.sessionId : null;
	const session = workspaces?.sessions.find(({ id }) => id === shown);
	// The pages' Project scope is about where the user came from: a session's folder, else a workspace's.
	const project = workspaces && view.kind === "settings" ? settingsProject(originOf(work, null), workspaces) : null;
	// The Extensions view: the session's folder, else the folder the new-session page starts in.
	const extensionsProject = workspaces ? settingsProject(originOf(work, homeWorkspace), workspaces) : null;
	return (
		<ActionsContext.Provider value={actions}>
			<div
				className={`app platform-${info.platform}${windowState.fullscreen ? " fullscreen" : ""}`}
				data-side={onboarding || sidebarOpen ? "open" : "closed"}
				lang={info.language}
			>
				<WindowBar
					platform={info.platform}
					windowState={windowState}
					onToggleSidebar={sessionOnly ? undefined : () => setSidebarOpen((open) => !open)}
					onBack={history.index > 0 ? () => dispatchHistory({ kind: "back" }) : undefined}
					onForward={
						history.index < history.entries.length - 1 ? () => dispatchHistory({ kind: "forward" }) : undefined
					}
				/>
				<div className="shell">
					{onboarding ? (
						<Onboarding
							onFinish={(workspaceId) => {
								setOnboarding(false);
								actions.navigate({ kind: "home", workspaceId });
							}}
						/>
					) : (
						<>
							{sidebarOpen &&
								(view.kind === "settings" ? (
									<SettingsNav page={view.page} onBack={leaveSettings} />
								) : (
									<Sidebar workspaces={workspaces} view={view} onSettings={() => openSettings()} />
								))}
							<main className="card">
								{info.platform === "darwin" && <div className="card-drag" aria-hidden="true" />}
								{view.kind === "settings" ? (
									<SettingsPageView
										key={view.page}
										page={view.page}
										field={view.field}
										project={project}
										workspaces={workspaces}
									/>
								) : view.kind === "extensions" ? (
									workspaces && (
										<ExtensionsPage
											key={JSON.stringify(view)}
											project={extensionsProject}
											tab={view.tab}
											field={view.field}
										/>
									)
								) : view.kind === "servers" ? (
									<ServersPage />
								) : view.kind === "todos" ? (
									workspaces && (
										<TodosPage
											workspaces={listed}
											sessions={workspaces.sessions}
											selected={view.todoId ?? null}
											origin={work}
										/>
									)
								) : session && workspaces ? (
									<SessionView
										key={session.id}
										summary={session}
										workspace={workspaces.workspaces.find(({ id }) => id === session.workspaceId)}
										agentId={view.kind === "subagent" ? view.agentId : null}
										tree={view.kind === "tree"}
									/>
								) : (
									<Home
										key={view.kind === "home" ? (view.workspaceId ?? "") : ""}
										workspaces={listed}
										workspaceId={view.kind === "home" ? view.workspaceId : null}
										onWorkspace={setHomeWorkspace}
									/>
								)}
							</main>
						</>
					)}
				</div>
				{error && (
					<div className="toast" role="alert">
						<span className="grow">{error}</span>
						<button type="button" className="btn ghost sm" onClick={() => setError(null)}>
							{t("common.dismiss")}
						</button>
					</div>
				)}
				<OverlayView overlay={overlay} workspaces={listed} close={close} setOverlay={setOverlay} />
				<ServerPrompts />
			</div>
		</ActionsContext.Provider>
	);
}

/** The settings page on screen; pages that show a project wait for the workspaces, which name it. */
function SettingsPageView({
	page,
	field,
	project,
	workspaces,
}: {
	page: SettingsPage;
	field: string | undefined;
	project: SettingsProject | null;
	workspaces: WorkspacesSnapshot | null;
}) {
	const props = { project, field };
	switch (page) {
		case "general":
			return workspaces && <GeneralPage {...props} />;
		case "appearance":
			return <AppearancePage {...props} />;
		case "archived":
			return <ArchivedPage />;
		case "models":
			return <ModelsPage field={field} />;
		case "permissions":
			return workspaces && <PermissionsPage {...props} />;
		case "trust":
			return workspaces && <TrustPage {...props} />;
		case "subagents":
			return workspaces && <SubagentsPage {...props} />;
		case "memory":
			return <MemoryPage {...props} />;
		case "worktrees":
			return workspaces && <WorktreesPage {...props} />;
		case "instructions":
			return workspaces && <InstructionsPage {...props} />;
		case "hooks":
			return workspaces && <HooksPage {...props} />;
		case "about":
			return <AboutPage field={field} />;
		case "report":
			return <ReportPage field={field} />;
	}
}

// What the view the user works in says about the project there; `homeWorkspace` is where the new-session page starts.
function originOf(view: View, homeWorkspace: string | null): SettingsOrigin {
	if (view.kind === "session" || view.kind === "subagent" || view.kind === "tree") {
		return { kind: "session", sessionId: view.sessionId };
	}
	return { kind: "workspace", workspaceId: view.kind === "home" ? (homeWorkspace ?? view.workspaceId) : null };
}

function OverlayView({
	overlay,
	workspaces,
	close,
	setOverlay,
}: {
	overlay: Overlay;
	workspaces: Workspace[];
	close: () => void;
	setOverlay: (overlay: Overlay) => void;
}) {
	const t = useT();
	const actions = useActions();
	switch (overlay.kind) {
		case "none":
			return null;
		case "session-menu":
			return (
				<Menu
					anchor={overlay.anchor}
					label={t("menu.session")}
					onClose={close}
					entries={sessionMenuEntries(
						overlay.session,
						overlay.lastReply,
						t,
						window.diffra.platform,
						workspaces.some(({ id, remote }) => id === overlay.session.workspaceId && remote !== null),
						{
							rename: () => setOverlay({ kind: "rename", session: overlay.session }),
							fork: () => setOverlay({ kind: "fork", session: overlay.session }),
							info: () => setOverlay({ kind: "info", sessionId: overlay.session.id }),
							tree: () => actions.openTree(overlay.session.id),
							exportIt: () => setOverlay({ kind: "export", session: overlay.session }),
							deleteIt: () => setOverlay({ kind: "delete", session: overlay.session }),
							openSession: actions.openSession,
							report: actions.report,
						},
					)}
				/>
			);
		case "workspace-menu":
			return (
				<WorkspaceMenu
					workspace={overlay.workspace}
					overlay={overlay}
					close={close}
					edit={() =>
						setOverlay({ kind: "workspace", folder: overlay.workspace.folder, workspace: overlay.workspace })
					}
					editServer={(serverId) => setOverlay({ kind: "edit-server", serverId })}
				/>
			);
		case "workspace":
			return (
				<WorkspaceDialog
					folder={overlay.folder}
					workspace={overlay.workspace}
					remote={overlay.remote ?? null}
					onClose={close}
				/>
			);
		case "remote-folder":
			return (
				<FolderPicker
					machineId={overlay.machineId}
					onPick={(picked) =>
						setOverlay({ kind: "workspace", folder: picked.path, workspace: null, remote: picked })
					}
					onClose={close}
				/>
			);
		case "edit-server":
			return <EditServer serverId={overlay.serverId} onClose={close} />;
		case "trust":
			return (
				<TrustDialog
					prompt={overlay.prompt}
					onDone={() => {
						close();
						overlay.done();
					}}
				/>
			);
		case "missing":
			return (
				<MissingFolderDialog
					session={overlay.session}
					folder={overlay.folder}
					workspaces={workspaces}
					onClose={close}
				/>
			);
		case "rename":
			return <RenameDialog session={overlay.session} onClose={close} />;
		case "fork":
			return <ForkDialog session={overlay.session} onClose={close} />;
		case "info":
			return <SessionInfoDialog sessionId={overlay.sessionId} onClose={close} />;
		case "export":
			return <ExportDialog session={overlay.session} onClose={close} />;
		case "delete":
			return <DeleteDialog session={overlay.session} onClose={close} />;
		case "import":
			return <ImportDialog preview={overlay.preview} workspaces={workspaces} onClose={close} />;
		case "search":
			return <SearchPalette workspaces={workspaces} onClose={close} />;
		case "model-menu":
			return <ModelMenu anchor={overlay.anchor} target={overlay.target} onClose={close} />;
		case "sign-in":
			return <SignInDialog start={overlay.start} onClose={close} />;
		case "model-thinking":
			return <ModelThinkingDialog onClose={close} />;
	}
}

// The project menu; a project on a server has its machine's actions too, and no Files or Show in
// Explorer of a local folder without a session (its folder is there, not here).
function WorkspaceMenu({
	workspace,
	overlay,
	close,
	edit,
	editServer,
}: {
	workspace: Workspace;
	overlay: { anchor: PopoverAnchor };
	close: () => void;
	edit: () => void;
	editServer: (serverId: string) => void;
}) {
	const t = useT();
	const actions = useActions();
	const servers = useServers();
	const flags = (changes: WorkspaceFlagChanges) => () => {
		request("workspace.flags", { workspaceId: workspace.id, flags: changes }).catch(actions.report);
	};
	const remote = workspace.remote;
	const machine = remote && remoteMachine(servers, remote);
	const machineEntries: MenuEntry[] =
		remote && machine
			? [
					{ kind: "separator" },
					machine.state.kind === "connected"
						? {
								kind: "item",
								icon: Unplug,
								label: t("menu.workspace.disconnect", { name: machine.name }),
								onSelect: () =>
									request("servers.disconnect", { serverId: remote.machineId }).catch(actions.report),
							}
						: {
								kind: "item",
								icon: Plug,
								label: t("menu.workspace.connect", { name: machine.name }),
								// A failed connection shows on the project's dot, as the SSH view shows it on the row.
								onSelect: () => request("servers.connect", { serverId: remote.machineId }).catch(() => {}),
							},
					{
						kind: "item",
						icon: Activity,
						label: t("menu.workspace.test", { name: machine.name }),
						onSelect: () =>
							request("servers.test", { serverId: remote.machineId })
								.then((result) =>
									actions.report(t("servers.testedOn", { name: machine.name, uname: result.uname })),
								)
								.catch(actions.report),
					},
					{
						kind: "item",
						icon: ServerCog,
						label: t("menu.workspace.editServer"),
						onSelect: () => editServer(remote.machineId),
					},
				]
			: [];
	return (
		<Menu
			anchor={overlay.anchor}
			label={t("menu.workspace")}
			onClose={close}
			entries={[
				{
					kind: "item",
					icon: workspace.pinned ? PinOff : Pin,
					label: t(workspace.pinned ? "menu.workspace.unpin" : "menu.workspace.pin"),
					onSelect: flags({ pinned: !workspace.pinned }),
				},
				{
					kind: "item",
					icon: MessageCirclePlus,
					label: t("menu.workspace.newSession"),
					onSelect: () => actions.navigate({ kind: "home", workspaceId: workspace.id }),
				},
				{
					kind: "item",
					icon: ListTree,
					label: t("menu.workspace.files"),
					onSelect: () => actions.openFiles(workspace.id),
				},
				...(remote
					? []
					: [
							{
								kind: "item",
								icon: SquareArrowUpRight,
								label: t(
									window.diffra.platform === "darwin"
										? "menu.workspace.revealFinder"
										: "menu.workspace.revealExplorer",
								),
								disabled: workspace.missing,
								onSelect: () =>
									request("workspace.reveal", { workspaceId: workspace.id }).catch(actions.report),
							} satisfies MenuEntry,
						]),
				{ kind: "item", icon: PencilLine, label: t("menu.workspace.edit"), onSelect: edit },
				...machineEntries,
				{ kind: "separator" },
				{ kind: "item", icon: Archive, label: t("menu.workspace.archive"), onSelect: flags({ archived: true }) },
				{
					kind: "item",
					icon: FolderMinus,
					label: t("menu.workspace.remove"),
					danger: true,
					// The folder and the session files stay: the project only leaves the list.
					onSelect: () => request("workspace.remove", { workspaceId: workspace.id }).catch(actions.report),
				},
			]}
		/>
	);
}

// The edit dialog of a server a project's menu names, once the servers view has it.
function EditServer({ serverId, onClose }: { serverId: string; onClose: () => void }) {
	const server = useServers()?.servers.find(({ id }) => id === serverId);
	return server ? <ServerDialog mode={{ kind: "edit", server }} onClose={onClose} onOpenConfig={() => {}} /> : null;
}

// The views the user goes to away from their work: under them the Extensions view and Settings' Project scope are
// about the view before.
const AWAY = new Set<View["kind"]>(["settings", "extensions", "servers", "todos"]);

/** The workspace a new session should start in: the one of the session on screen, or the default. */
function currentWorkspaceId(view: View, sessions: SessionSummary[]): string | null {
	if (view.kind === "home") return view.workspaceId;
	if (view.kind === "session" || view.kind === "subagent" || view.kind === "tree") {
		return sessions.find(({ id }) => id === view.sessionId)?.workspaceId ?? null;
	}
	return null;
}
