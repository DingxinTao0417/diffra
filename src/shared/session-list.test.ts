import { describe, expect, it } from "vitest";
import type { SessionSummary, WorkspacesSnapshot } from "./ipc.ts";
import { listSessions, rowTime } from "./session-list.ts";

const session = (id: string, change: Partial<SessionSummary> = {}): SessionSummary => ({
	id,
	workspaceId: "w",
	title: id,
	state: "idle",
	cwd: "/p",
	modified: 0,
	messageCount: 1,
	pinned: false,
	pinnedInWorkspace: false,
	unread: false,
	archivedAt: null,
	...change,
});

const snapshot: WorkspacesSnapshot = {
	workspaces: [],
	sessions: [
		session("old-archive", { archivedAt: 100, modified: 900 }),
		session("active", { modified: 500 }),
		session("pinned", { modified: 300, pinned: true }),
		session("new-archive", { archivedAt: 200, modified: 50 }),
		session("pinned-archive", { archivedAt: 150, pinnedInWorkspace: true }),
	],
};

describe("listSessions", () => {
	it("lists archived sessions by when they were archived, newest first", () => {
		expect(listSessions(snapshot, "archived").map(({ id }) => id)).toEqual([
			"new-archive",
			"pinned-archive",
			"old-archive",
		]);
	});

	it("leaves archived sessions out of Active and Pinned", () => {
		expect(listSessions(snapshot, "active").map(({ id }) => id)).toEqual(["active", "pinned"]);
		expect(listSessions(snapshot, "pinned").map(({ id }) => id)).toEqual(["pinned"]);
	});
});

describe("rowTime", () => {
	const now = 10_000_000;
	it('says an archived session was archived just now under a minute, not "now ago"', () => {
		expect(rowTime(session("a", { archivedAt: now - 5_000 }), now)).toEqual({ kind: "archived-now" });
		expect(rowTime(session("a", { archivedAt: now - 120_000 }), now)).toEqual({
			kind: "archived",
			at: now - 120_000,
		});
	});

	it("names the last change of a session that is not archived", () => {
		expect(rowTime(session("a", { modified: now - 5_000 }), now)).toEqual({ kind: "modified", at: now - 5_000 });
	});
});
