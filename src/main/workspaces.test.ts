import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { needsApproval } from "./site-approval.ts";
import { DesktopStore } from "./store.ts";
import {
	addWorktree,
	allowedSites,
	allowSite,
	isWorkspaceLocation,
	removeSite,
	saveWorkspace,
	workspaceSites,
} from "./workspaces.ts";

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
		expect(workspaceSites(store)).toEqual([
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

describe("isWorkspaceLocation", () => {
	it("knows a workspace's folder and its worktrees, and nothing else", () => {
		const workspace = saveWorkspace(store, join(dir, "project"), { name: "Project", icon: "P", color: "#7C3AED" });
		addWorktree(store, workspace.id, join(dir, "project", ".diffra", "worktrees", "x"));
		expect(isWorkspaceLocation(store, join(dir, "project"))).toBe(true);
		expect(isWorkspaceLocation(store, join(dir, "project", ".diffra", "worktrees", "x"))).toBe(true);
		expect(isWorkspaceLocation(store, dir)).toBe(false);
	});
});
