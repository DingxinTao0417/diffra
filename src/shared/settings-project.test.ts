import { describe, expect, it } from "vitest";
import type { WorkspacesSnapshot } from "./ipc.ts";
import { settingsProject } from "./settings-project.ts";

const workspace = (id: string, folder: string, missing = false) => ({
	id,
	folder,
	name: `ws-${id}`,
	icon: "W",
	color: "#7C3AED",
	missing,
});

const snapshot: WorkspacesSnapshot = {
	workspaces: [workspace("recent", "/recent"), workspace("other", "/other"), workspace("gone", "/gone", true)],
	sessions: [
		{
			id: "s1",
			workspaceId: "other",
			title: null,
			state: "idle",
			cwd: "/other/.diffra/worktrees/feature",
			modified: 0,
			messageCount: 0,
			pinned: false,
			pinnedInWorkspace: false,
			unread: false,
			archivedAt: null,
		},
	],
};

describe("settingsProject", () => {
	it("is the folder of the session the user came from, a worktree included, named after its workspace", () => {
		expect(settingsProject({ kind: "session", sessionId: "s1" }, snapshot)).toEqual({
			folder: "/other/.diffra/worktrees/feature",
			name: "ws-other",
			source: "session",
			sessionId: "s1",
		});
	});

	it("is the workspace the user came from, else the most recent one", () => {
		expect(settingsProject({ kind: "workspace", workspaceId: "other" }, snapshot)).toEqual({
			folder: "/other",
			name: "ws-other",
			source: "workspace",
			sessionId: null,
		});
		expect(settingsProject({ kind: "workspace", workspaceId: null }, snapshot)?.folder).toBe("/recent");
		expect(settingsProject({ kind: "session", sessionId: "unknown" }, snapshot)?.folder).toBe("/recent");
	});

	it("is none for a workspace whose folder is missing, or without workspaces", () => {
		expect(settingsProject({ kind: "workspace", workspaceId: "gone" }, snapshot)).toBeNull();
		expect(settingsProject({ kind: "workspace", workspaceId: null }, { workspaces: [], sessions: [] })).toBeNull();
	});
});
