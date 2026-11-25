import { describe, expect, it } from "vitest";
import type { Workspace, WorkspacesSnapshot } from "./ipc.ts";
import { settingsProject } from "./settings-project.ts";

const workspace = (id: string, folder: string, missing = false): Workspace => ({
	id,
	folder,
	name: `ws-${id}`,
	icon: "W",
	color: "#7C3AED",
	missing,
	isDefault: false,
	pinned: false,
	archivedAt: null,
	remote: null,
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

	it("is none for the default workspace, which the most recent project never is, nor an archived one", () => {
		const fallback = { ...workspace("default", "/documents/Diffra"), isDefault: true };
		const archived = { ...workspace("archived", "/archived"), archivedAt: 1 };
		const only = { workspaces: [fallback], sessions: [] };
		expect(settingsProject({ kind: "workspace", workspaceId: "default" }, only)).toBeNull();
		expect(settingsProject({ kind: "workspace", workspaceId: null }, only)).toBeNull();
		const more = { workspaces: [archived, fallback, ...snapshot.workspaces], sessions: [] };
		expect(settingsProject({ kind: "workspace", workspaceId: "default" }, more)).toBeNull();
		expect(settingsProject({ kind: "workspace", workspaceId: null }, more)?.folder).toBe("/recent");
	});

	it("is none for a workspace whose folder is missing, or without workspaces", () => {
		expect(settingsProject({ kind: "workspace", workspaceId: "gone" }, snapshot)).toBeNull();
		expect(settingsProject({ kind: "workspace", workspaceId: null }, { workspaces: [], sessions: [] })).toBeNull();
	});

	it("names no project for a workspace on a server, whose project settings are on its machine", () => {
		const remote = {
			...workspace("r1", "/stand-in/r1"),
			remote: { machineId: "s1", kind: "ssh", path: "/srv" },
		} as const;
		const local = workspace("l1", "/local");
		const snapshot: WorkspacesSnapshot = {
			workspaces: [remote, local],
			sessions: [
				{
					id: "s",
					workspaceId: "r1",
					title: null,
					state: "idle",
					cwd: "/stand-in/r1",
					modified: 0,
					messageCount: 0,
					pinned: false,
					pinnedInWorkspace: false,
					unread: false,
					archivedAt: null,
				},
			],
		};
		expect(settingsProject({ kind: "session", sessionId: "s" }, snapshot)).toBeNull();
		expect(settingsProject({ kind: "workspace", workspaceId: "r1" }, snapshot)).toBeNull();
		// Without a workspace named, the most recent project on this machine.
		expect(settingsProject({ kind: "workspace", workspaceId: null }, snapshot)?.folder).toBe("/local");
	});
});
