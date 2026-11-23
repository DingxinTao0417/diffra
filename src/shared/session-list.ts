// The full session list's tabs: active sessions, pinned ones and archived ones, as the list page and
// Settings › Archived sessions show them, and the time each row names.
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

/** The time a row names: the session's last change, or when it was archived ("just now" under a minute ago). */
export type RowTime = { kind: "modified"; at: number } | { kind: "archived"; at: number } | { kind: "archived-now" };

/** When a row says its session changed or was archived; "archived now ago" read wrong under a minute. */
export function rowTime(session: SessionSummary, now: number): RowTime {
	if (session.archivedAt === null) return { kind: "modified", at: session.modified };
	return now - session.archivedAt < 60_000 ? { kind: "archived-now" } : { kind: "archived", at: session.archivedAt };
}
