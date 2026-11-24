// The sessions Settings › Archived sessions lists, and the time each row names.
import type { SessionSummary, WorkspacesSnapshot } from "./ipc.ts";

/** The archived sessions, by when they were archived, newest first. */
export function listSessions(snapshot: WorkspacesSnapshot): SessionSummary[] {
	return snapshot.sessions
		.filter((session) => session.archivedAt !== null)
		.sort((a, b) => (b.archivedAt ?? 0) - (a.archivedAt ?? 0));
}

/** The time a row names: the session's last change, or when it was archived ("just now" under a minute ago). */
export type RowTime = { kind: "modified"; at: number } | { kind: "archived"; at: number } | { kind: "archived-now" };

/** When a row says its session changed or was archived; "archived now ago" read wrong under a minute. */
export function rowTime(session: SessionSummary, now: number): RowTime {
	if (session.archivedAt === null) return { kind: "modified", at: session.modified };
	return now - session.archivedAt < 60_000 ? { kind: "archived-now" } : { kind: "archived", at: session.archivedAt };
}
