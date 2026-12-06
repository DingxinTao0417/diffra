// What the sidebar, the palette and the pages can ask the window for: navigation, opening sessions, the
// session and workspace menus, the model menu, and the dialogs. The window frame provides it.
import { createContext, useContext } from "react";
import type { StartApproval } from "../shared/decisions.ts";
import type { RunLocation, SessionSummary, Workspace } from "../shared/ipc.ts";
import type { ModelRef, SignInMethod } from "../shared/models.ts";
import type { SettingsPage } from "../shared/settings.ts";
import type { ExtensionsTab } from "./extensions/ExtensionsPage.tsx";
import type { ModelMenuTarget } from "./models/ModelMenu.tsx";
import type { Outgoing } from "./session/attachments.ts";
import type { PopoverAnchor } from "./ui/Popover.tsx";

/** What the main card shows. A home page with a workspace id starts its session there. */
export type View =
	| { kind: "home"; workspaceId: string | null }
	| { kind: "session"; sessionId: string }
	/** A subagent of a session, by its `agent` call's id, with the session's panel next to it. */
	| { kind: "subagent"; sessionId: string; agentId: string }
	/** A session's tree, in its transcript's place. */
	| { kind: "tree"; sessionId: string }
	/** A settings page, scrolled to a field when a search result named one. */
	| { kind: "settings"; page: SettingsPage; field?: string }
	/** The Extensions view at a tab, and at an item (`field`) when a link named one. */
	| { kind: "extensions"; tab: ExtensionsTab; field?: string }
	/** The SSH view: the SSH servers, and the folders to open on them. */
	| { kind: "servers" }
	/** The Todos view, with a todo open when a card or a message's link named one. */
	| { kind: "todos"; todoId?: string };

/** A provider to sign in to right away, and how; a null method asks when the provider offers both. */
export interface SignInStart {
	providerId: string;
	method: SignInMethod | null;
}

export interface Actions {
	navigate(view: View): void;
	/** Opens a listed session, asking where to run it when its folder is gone. */
	openSession(id: string): void;
	/**
	 * Opens a workspace's file in the Files pane: of the session on screen when it is the workspace's, else of the
	 * workspace's latest session; a workspace without sessions shows it in the system's file manager.
	 */
	openFile(workspaceId: string, path: string): void;
	/**
	 * Opens a workspace's latest session with its Files pane shown; a workspace without sessions shows its folder in
	 * the system's file manager.
	 */
	openFiles(workspaceId: string): void;
	/** Starts a session with its first message, asking for trust first when the folder needs it; returns its id. */
	startSession(
		workspace: Workspace,
		location: RunLocation,
		model: ModelRef | null,
		approval: StartApproval,
		message: Outgoing,
	): Promise<string>;
	sessionMenu(session: SessionSummary, anchor: PopoverAnchor, lastReply?: string): void;
	/** Opens a session's tree in its transcript's place, opening the session first. */
	openTree(id: string): void;
	rename(session: SessionSummary): void;
	/** Opens the dialog that forks a session before one of its messages. */
	forkFrom(session: SessionSummary): void;
	exportSession(session: SessionSummary): void;
	/** Asks before moving a session's files to the system trash. */
	deleteSession(session: SessionSummary): void;
	sessionInfo(sessionId: string): void;
	workspaceMenu(workspace: Workspace, anchor: PopoverAnchor): void;
	/** Picks a folder and opens the new-workspace dialog for it. */
	newWorkspace(): void;
	/**
	 * Opens the folder picker of a server (its machine's id, or null to pick the machine there), then the
	 * new-workspace dialog for the folder picked.
	 */
	openRemoteFolder(machineId: string | null): void;
	search(): void;
	importSession(): void;
	/** Opens the model menu for a session, a new session or the default model. */
	modelMenu(anchor: PopoverAnchor, target: ModelMenuTarget): void;
	/** Opens the sign-in dialog at its provider list, or right away for one provider. */
	signIn(start?: SignInStart): void;
	/** Opens the dialog that sets the thinking level of each model. */
	modelThinking(): void;
	/** Shows a failed request in the window. */
	report(error: unknown): void;
}

export const ActionsContext = createContext<Actions | null>(null);

export function useActions(): Actions {
	const actions = useContext(ActionsContext);
	if (!actions) throw new Error("useActions needs the window frame around it.");
	return actions;
}
