import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { needsApproval } from "./site-approval.ts";
import { DesktopStore } from "./store.ts";
import {
	addWorktree,
	allowedSites,
	allowSite,
	ensureDefaultWorkspace,
	isWorkspaceLocation,
	removeSite,
	removeWorkspace,
	saveRemoteWorkspace,
	saveWorkspace,
	setDefaultFolder,
	setWorkspaceFlags,
	toWorkspace,
	updateWorkspace,
	workspaceSites,
} from "./workspaces.ts";

const look = { name: "Project", icon: "P", color: "#7C3AED" };

let dir: string;
let store: DesktopStore;

beforeEach(() => {
	dir = mkdtempSync(join(tmpdir(), "diffra-workspaces-"));
	mkdirSync(join(dir, "project"));
	store = DesktopStore.open(join(dir, "desktop-state.json"));
});

afterEach(() => {
	rmSync(dir, { recursive: true, force: true });
});

describe("always-allowed sites", () => {
	it("lists the workspaces that allow sites, and removing one makes the browser ask again", () => {
		const workspace = saveWorkspace(store, join(dir, "project"), { name: "Project", icon: "P", color: "#7C3AED" });
		saveWorkspace(store, join(dir, "other"), { name: "Other", icon: "O", color: "#0E7490" });
		allowSite(store, workspace.id, "github.com");
		allowSite(store, workspace.id, "docs.test");
		expect(workspaceSites(store, "Default")).toEqual([
			{ workspaceId: workspace.id, name: "Project", sites: ["github.com", "docs.test"] },
		]);
		expect(needsApproval(new URL("https://api.github.com/"), allowedSites(store, workspace.id))).toBe(false);

		removeSite(store, workspace.id, "github.com");
		expect(allowedSites(store, workspace.id)).toEqual(["docs.test"]);
		expect(needsApproval(new URL("https://api.github.com/"), allowedSites(store, workspace.id))).toBe(true);
		expect(DesktopStore.open(store.file).state.workspaces.find(({ id }) => id === workspace.id)?.sites).toEqual([
			"docs.test",
		]);
		expect(() => removeSite(store, workspace.id, "github.com")).toThrow("not allowed");
	});
});

describe("the default workspace", () => {
	it("is added once, after the projects, without making its folder", () => {
		saveWorkspace(store, join(dir, "project"), look);
		const folder = vi.fn(() => join(dir, "documents", "Diffra"));
		const added = ensureDefaultWorkspace(store, folder);
		expect(added).toMatchObject({ folder: join(dir, "documents", "Diffra"), default: true });
		expect(store.state.workspaces.at(-1)).toEqual(added);
		expect(existsSync(join(dir, "documents"))).toBe(false);
		// The next start finds it in the file and does not ask where the documents are.
		expect(ensureDefaultWorkspace(DesktopStore.open(store.file), folder).id).toBe(added.id);
		expect(folder).toHaveBeenCalledTimes(1);
	});

	it("has the name the caller gives it and is never missing, though its folder does not exist yet", () => {
		const added = ensureDefaultWorkspace(store, () => join(dir, "nowhere"));
		expect(toWorkspace(added, "默认")).toMatchObject({
			name: "默认",
			icon: "默",
			isDefault: true,
			missing: false,
			pinned: false,
			archivedAt: null,
		});
		const project = saveWorkspace(store, join(dir, "gone"), look);
		expect(toWorkspace(project, "默认")).toMatchObject({ name: "Project", isDefault: false, missing: true });
	});

	it("cannot be removed, edited, pinned or archived, and its folder cannot be added as a project", () => {
		const added = ensureDefaultWorkspace(store, () => join(dir, "default"));
		expect(() => removeWorkspace(store, added.id)).toThrow("cannot be removed");
		expect(() => updateWorkspace(store, added.id, look)).toThrow("cannot be removed, edited");
		expect(() => setWorkspaceFlags(store, added.id, { pinned: true })).toThrow("pinned or archived");
		expect(() => setWorkspaceFlags(store, added.id, { archived: true })).toThrow("pinned or archived");
		expect(() => saveWorkspace(store, join(dir, "default"), look)).toThrow("is a default folder");
		expect(DesktopStore.open(store.file).state.workspaces).toEqual([added]);
	});

	it("moves to another folder and keeps the earlier one as a location, each folder once", () => {
		const [first, second] = [join(dir, "first"), join(dir, "second")];
		const added = ensureDefaultWorkspace(store, () => first);
		setDefaultFolder(store, second);
		setDefaultFolder(store, second);
		expect(store.state.workspaces).toEqual([{ ...added, folder: second, worktrees: [first] }]);
		expect(isWorkspaceLocation(store, first)).toBe(true);
		// A folder it had before cannot become a project either: its sessions are the default workspace's.
		expect(() => saveWorkspace(store, first, look)).toThrow("is a default folder");
		setDefaultFolder(store, first);
		expect(DesktopStore.open(store.file).state.workspaces).toEqual([
			{ ...added, folder: first, worktrees: [second] },
		]);
		saveWorkspace(store, join(dir, "project"), look);
		expect(() => setDefaultFolder(store, join(dir, "project"))).toThrow("is a project's folder");
	});
});

describe("project flags", () => {
	it("pins a project, archives it with the time and restores it; adding its folder again restores it too", () => {
		const workspace = saveWorkspace(store, join(dir, "project"), look);
		const stored = () => DesktopStore.open(store.file).state.workspaces.find(({ id }) => id === workspace.id);
		setWorkspaceFlags(store, workspace.id, { pinned: true });
		expect(stored()).toMatchObject({ pinned: true });
		const before = Date.now();
		setWorkspaceFlags(store, workspace.id, { archived: true });
		expect(stored()?.archivedAt).toBeGreaterThanOrEqual(before);
		expect(toWorkspace(stored() ?? workspace, "Default")).toMatchObject({
			pinned: true,
			archivedAt: expect.any(Number),
		});
		setWorkspaceFlags(store, workspace.id, { archived: false });
		expect(stored()?.archivedAt).toBeUndefined();
		expect(stored()?.pinned).toBe(true);

		setWorkspaceFlags(store, workspace.id, { archived: true, pinned: false });
		expect(saveWorkspace(store, join(dir, "project"), look).id).toBe(workspace.id);
		expect(stored()).toMatchObject({ pinned: false });
		expect(stored()?.archivedAt).toBeUndefined();
		expect(() => setWorkspaceFlags(store, "nope", { pinned: true })).toThrow("No workspace nope.");
	});
});

describe("isWorkspaceLocation", () => {
	it("knows a workspace's folder and its worktrees, and nothing else", () => {
		const workspace = saveWorkspace(store, join(dir, "project"), { name: "Project", icon: "P", color: "#7C3AED" });
		addWorktree(store, workspace.id, join(dir, "project", ".diffra", "worktrees", "x"));
		expect(isWorkspaceLocation(store, join(dir, "project"))).toBe(true);
		expect(isWorkspaceLocation(store, join(dir, "project", ".diffra", "worktrees", "x"))).toBe(true);
		expect(isWorkspaceLocation(store, dir)).toBe(false);
	});
});

describe("remote workspaces", () => {
	it("keep their machine and folder there, with a local stand-in that is never missing", () => {
		const standIn = join(dir, "remote", "s1", "srv", "app");
		const workspace = saveRemoteWorkspace(store, { kind: "ssh", serverId: "s1" }, "/srv/app", standIn, look);
		expect(toWorkspace(workspace, "Default")).toEqual({
			id: workspace.id,
			folder: standIn,
			name: "Project",
			icon: "P",
			color: "#7C3AED",
			// The stand-in folder is made when a session starts; the remote folder's machine says when it is gone.
			missing: false,
			isDefault: false,
			pinned: false,
			archivedAt: null,
			remote: { machineId: "s1", kind: "ssh", path: "/srv/app" },
		});
		const distro = saveRemoteWorkspace(store, { kind: "wsl", distro: "Ubuntu" }, "/home/u", join(dir, "w"), look);
		expect(toWorkspace(distro, "Default").remote).toEqual({ machineId: "wsl:Ubuntu", kind: "wsl", path: "/home/u" });
		// A workspace on this machine has none.
		expect(toWorkspace(saveWorkspace(store, join(dir, "project"), look), "Default").remote).toBeNull();
	});

	it("are added once per machine and folder, the one there moving to the front with the new look", () => {
		const machine = { kind: "ssh", serverId: "s1" } as const;
		const first = saveRemoteWorkspace(store, machine, "/srv/app", join(dir, "a"), look);
		saveWorkspace(store, join(dir, "project"), look);
		setWorkspaceFlags(store, first.id, { archived: true });
		const again = saveRemoteWorkspace(store, machine, "/srv/app", join(dir, "a"), { ...look, name: "App" });
		expect(again.id).toBe(first.id);
		expect(store.state.workspaces.map(({ id, name, archivedAt }) => [id, name, archivedAt])).toEqual([
			[first.id, "App", undefined],
			[expect.any(String), "Project", undefined],
		]);
		// Another server's folder of the same path is another workspace.
		expect(saveRemoteWorkspace(store, { kind: "ssh", serverId: "s2" }, "/srv/app", join(dir, "b"), look).id).not.toBe(
			first.id,
		);
	});
});
