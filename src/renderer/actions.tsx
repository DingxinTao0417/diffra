// What the sidebar, the palette and the pages can ask the window for: navigation, opening sessions, the
// session and workspace menus, and the dialogs. The window frame provides it.
import { createContext, useContext } from "react";
import type { RunLocation, SessionSummary, Workspace } from "../shared/ipc.ts";
import type { PopoverAnchor } from "./ui/Popover.tsx";

/** What the main card shows. A home page with a workspace id starts its session there. */
export type View =
	| { kind: "home"; workspaceId: string | null }
	| { kind: "session"; sessionId: string }
	| { kind: "list"; tab: ListTab };

export type ListTab = "active" | "pinned" | "archived";

export interface Actions {
	navigate(view: View): void;
	/** Opens a listed session, asking where to run it when its folder is gone. */
	openSession(id: string): void;
	/** Starts a session with its first message, asking for trust first when the folder needs it. */
	startSession(workspace: Workspace, location: RunLocation, text: string): Promise<void>;
	sessionMenu(session: SessionSummary, anchor: PopoverAnchor, lastReply?: string): void;
	rename(session: SessionSummary): void;
	workspaceMenu(workspace: Workspace, anchor: PopoverAnchor): void;
	/** Picks a folder and opens the new-workspace dialog for it. */
	newWorkspace(): void;
	search(): void;
	importSession(): void;
	/** Shows a failed request in the window. */
	report(error: unknown): void;
}

export const ActionsContext = createContext<Actions | null>(null);

export function useActions(): Actions {
	const actions = useContext(ActionsContext);
	if (!actions) throw new Error("useActions needs the window frame around it.");
	return actions;
}
