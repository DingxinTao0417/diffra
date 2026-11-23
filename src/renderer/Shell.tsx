// The window frame: window bar on top, sidebar and the inset main card below it. It keeps the navigation
// history and the one menu or dialog that is open, and provides the actions the pages call.
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import type { AppInfo, ImportPreview, SessionSummary, TrustPrompt, WindowState, Workspace } from "../shared/ipc.ts";
import { type Actions, ActionsContext, useActions, type View } from "./actions.tsx";
import { DeleteDialog } from "./dialogs/DeleteDialog.tsx";
import { ExportDialog } from "./dialogs/ExportDialog.tsx";
import { ImportDialog } from "./dialogs/ImportDialog.tsx";
import { MissingFolderDialog } from "./dialogs/MissingFolderDialog.tsx";
import { RenameDialog } from "./dialogs/RenameDialog.tsx";
import { SessionInfoDialog } from "./dialogs/SessionInfoDialog.tsx";
import { TrustDialog } from "./dialogs/TrustDialog.tsx";
import { WorkspaceDialog } from "./dialogs/WorkspaceDialog.tsx";
import { useT } from "./i18n.tsx";
import { request } from "./request.ts";
import { Home } from "./session/Home.tsx";
import { SessionView } from "./session/SessionView.tsx";
import { SearchPalette } from "./sidebar/SearchPalette.tsx";
import { SessionList } from "./sidebar/SessionList.tsx";
import { Sidebar } from "./sidebar/Sidebar.tsx";
import { sessionMenuEntries } from "./sidebar/session-menu.ts";
import { useCommands, useWorkspaces } from "./streams.ts";
import { Menu } from "./ui/Menu.tsx";
import type { PopoverAnchor } from "./ui/Popover.tsx";
import { WindowBar } from "./WindowBar.tsx";

/** The one menu or dialog open over the window. */
type Overlay =
	| { kind: "none" }
	| { kind: "session-menu"; session: SessionSummary; anchor: PopoverAnchor; lastReply: string | undefined }
	| { kind: "workspace-menu"; workspace: Workspace; anchor: PopoverAnchor }
	| { kind: "workspace"; folder: string; workspace: Workspace | null }
	| { kind: "trust"; prompt: TrustPrompt; done: () => void }
	| { kind: "missing"; session: SessionSummary; folder: string }
	| { kind: "rename"; session: SessionSummary }
	| { kind: "info"; sessionId: string }
	| { kind: "export"; session: SessionSummary }
	| { kind: "delete"; session: SessionSummary }
	| { kind: "import"; preview: ImportPreview }
	| { kind: "search" };

type History = { entries: View[]; index: number };
type HistoryChange = { kind: "push"; view: View } | { kind: "back" } | { kind: "forward" };

function changeHistory(history: History, change: HistoryChange): History {
	switch (change.kind) {
		case "push":
			return { entries: [...history.entries.slice(0, history.index + 1), change.view], index: history.index + 1 };
		case "back":
			return { ...history, index: Math.max(0, history.index - 1) };
		case "forward":
			return { ...history, index: Math.min(history.entries.length - 1, history.index + 1) };
	}
}

/** `sessionOnly` makes a window that shows one session, without the sidebar ("Open in new window"). */
export function Shell({
	info,
	windowState,
	sessionOnly,
}: {
	info: AppInfo;
	windowState: WindowState;
	sessionOnly: string | null;
}) {
	const t = useT();
	const [sidebarOpen, setSidebarOpen] = useState(sessionOnly === null);
	const [history, dispatchHistory] = useReducer(changeHistory, {
		entries: [sessionOnly ? { kind: "session", sessionId: sessionOnly } : { kind: "home", workspaceId: null }],
		index: 0,
	});
	const [overlay, setOverlay] = useState<Overlay>({ kind: "none" });
	const [error, setError] = useState<string | null>(null);
	const workspaces = useWorkspaces();
	const view = history.entries[history.index] ?? { kind: "home", workspaceId: null };
	const close = useCallback(() => setOverlay({ kind: "none" }), []);

	const actions = useMemo<Actions>(() => {
		const report = (failure: unknown) => setError(failure instanceof Error ? failure.message : String(failure));
		const navigate = (next: View) => dispatchHistory({ kind: "push", view: next });
		return {
			navigate,
			report,
			openSession: (id) => {
				request("session.open", { sessionId: id })
					.then((result) => {
						if (result.kind === "opened") {
							navigate({ kind: "session", sessionId: id });
							return;
						}
						const session = workspaces?.sessions.find((summary) => summary.id === id);
						if (session) setOverlay({ kind: "missing", session, folder: result.folder });
					})
					.catch(report);
			},
			startSession: async (workspace, location, text) => {
				const prompt = await request("trust.check", { folder: workspace.folder });
				if (prompt) await new Promise<void>((done) => setOverlay({ kind: "trust", prompt, done }));
				const { sessionId } = await request("session.create", { workspaceId: workspace.id, location });
				await request("session.prompt", { sessionId, text });
				navigate({ kind: "session", sessionId });
			},
			sessionMenu: (session, anchor, lastReply) => setOverlay({ kind: "session-menu", session, anchor, lastReply }),
			rename: (session) => setOverlay({ kind: "rename", session }),
			workspaceMenu: (workspace, anchor) => setOverlay({ kind: "workspace-menu", workspace, anchor }),
			newWorkspace: () => {
				request("workspace.pickFolder", {})
					.then((folder) => {
						if (folder) setOverlay({ kind: "workspace", folder, workspace: null });
					})
					.catch(report);
			},
			search: () => setOverlay({ kind: "search" }),
			importSession: () => {
				request("session.importPick", {})
					.then((preview) => {
						if (preview) setOverlay({ kind: "import", preview });
					})
					.catch(report);
			},
		};
	}, [workspaces]);

	// A session window opens its session once; the actions change with every workspace update.
	const openedSession = useRef(false);
	useEffect(() => {
		if (!sessionOnly || openedSession.current) return;
		openedSession.current = true;
		actions.openSession(sessionOnly);
	}, [sessionOnly, actions]);

	// Ctrl K searches; Alt Left and Right (Cmd [ and ] on macOS) move through the history, as in a browser.
	useEffect(() => {
		const onKey = (event: KeyboardEvent) => {
			const mac = info.platform === "darwin";
			// The menu's accelerator opens search too; opening it twice is harmless.
			if ((mac ? event.metaKey : event.ctrlKey) && event.key.toLowerCase() === "k") {
				event.preventDefault();
				setOverlay({ kind: "search" });
			} else if (mac ? event.metaKey && event.key === "[" : event.altKey && event.key === "ArrowLeft") {
				dispatchHistory({ kind: "back" });
			} else if (mac ? event.metaKey && event.key === "]" : event.altKey && event.key === "ArrowRight") {
				dispatchHistory({ kind: "forward" });
			}
		};
		document.addEventListener("keydown", onKey);
		return () => document.removeEventListener("keydown", onKey);
	}, [info.platform]);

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
		}
	});

	const session = view.kind === "session" ? workspaces?.sessions.find(({ id }) => id === view.sessionId) : undefined;
	return (
		<ActionsContext.Provider value={actions}>
			<div className="app" lang={info.language}>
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
					{sidebarOpen && <Sidebar workspaces={workspaces} view={view} platform={info.platform} />}
					<main className="card">
						{session && workspaces ? (
							<SessionView
								key={session.id}
								summary={session}
								workspace={workspaces.workspaces.find(({ id }) => id === session.workspaceId)}
							/>
						) : view.kind === "list" && workspaces ? (
							<SessionList snapshot={workspaces} tab={view.tab} />
						) : (
							<Home
								key={view.kind === "home" ? (view.workspaceId ?? "") : ""}
								workspaces={workspaces?.workspaces ?? []}
								workspaceId={view.kind === "home" ? view.workspaceId : null}
							/>
						)}
					</main>
				</div>
				{error && (
					<div className="toast" role="alert">
						<span className="grow">{error}</span>
						<button type="button" className="btn ghost sm" onClick={() => setError(null)}>
							{t("common.dismiss")}
						</button>
					</div>
				)}
				<OverlayView
					overlay={overlay}
					workspaces={workspaces?.workspaces ?? []}
					close={close}
					setOverlay={setOverlay}
				/>
			</div>
		</ActionsContext.Provider>
	);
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
					entries={sessionMenuEntries(overlay.session, overlay.lastReply, t, {
						rename: () => setOverlay({ kind: "rename", session: overlay.session }),
						info: () => setOverlay({ kind: "info", sessionId: overlay.session.id }),
						exportIt: () => setOverlay({ kind: "export", session: overlay.session }),
						deleteIt: () => setOverlay({ kind: "delete", session: overlay.session }),
						openSession: actions.openSession,
						report: actions.report,
					})}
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
				/>
			);
		case "workspace":
			return <WorkspaceDialog folder={overlay.folder} workspace={overlay.workspace} onClose={close} />;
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
	}
}

function WorkspaceMenu({
	workspace,
	overlay,
	close,
	edit,
}: {
	workspace: Workspace;
	overlay: { anchor: PopoverAnchor };
	close: () => void;
	edit: () => void;
}) {
	const t = useT();
	const actions = useActions();
	return (
		<Menu
			anchor={overlay.anchor}
			label={t("menu.workspace")}
			onClose={close}
			entries={[
				{
					kind: "item",
					label: t("menu.workspace.newSession"),
					onSelect: () => actions.navigate({ kind: "home", workspaceId: workspace.id }),
				},
				{ kind: "item", label: t("menu.workspace.edit"), onSelect: edit },
				{ kind: "separator" },
				{
					kind: "item",
					label: t("menu.workspace.remove"),
					onSelect: () => request("workspace.remove", { workspaceId: workspace.id }).catch(actions.report),
				},
			]}
		/>
	);
}

/** The workspace a new session should start in: the one of the session on screen, or the default. */
function currentWorkspaceId(view: View, sessions: SessionSummary[]): string | null {
	if (view.kind === "home") return view.workspaceId;
	if (view.kind === "session") return sessions.find(({ id }) => id === view.sessionId)?.workspaceId ?? null;
	return null;
}
