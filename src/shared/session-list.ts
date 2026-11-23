// The full session list's tabs: active sessions, pinned ones and archived ones, as the list page and
// Settings › Archived sessions show them.
import type { SessionSummary, WorkspacesSnapshot } from "./ipc.ts";

export const LIST_TABS = ["active", "pinned", "archived"] as const;
export type ListTab = (typeof LIST_TABS)[number];

/** A tab's sessions: archived ones by when they were archived, the others by their last change, newest first. */
export function listSessions(snapshot: WorkspacesSnapshot, tab: ListTab): SessionSummary[] {
	const archived = tab === "archived";
	return snapshot.sessions
		.filter(
			(session) =>
				(session.archivedAt !== null) === archived &&
				(tab !== "pinned" || session.pinned || session.pinnedInWorkspace),
		)
		.sort((a, b) => (archived ? (b.archivedAt ?? 0) - (a.archivedAt ?? 0) : b.modified - a.modified));
}
