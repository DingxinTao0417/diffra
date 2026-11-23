// Workspaces in the desktop store: folders sessions run in, with the name, icon and color the sidebar
// shows, the worktrees their sessions ran in, and the sites Diffra's browser tools may open without asking.
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { basename, resolve } from "node:path";
import type { Workspace } from "../shared/ipc.ts";
import type { WorkspaceSites } from "../shared/settings.ts";
import { WORKSPACE_COLORS } from "../shared/workspace-look.ts";
import type { DesktopStore, StoredWorkspace } from "./store.ts";

/** The workspace as the renderer sees it, with the defaults for what the user has not set. */
export function toWorkspace(stored: StoredWorkspace): Workspace {
	const name = stored.name ?? (basename(stored.folder) || stored.folder);
	return {
		id: stored.id,
		folder: stored.folder,
		name,
		icon: stored.icon ?? name.slice(0, 1).toUpperCase(),
		color: stored.color ?? defaultColor(stored.id),
		missing: !existsSync(stored.folder),
	};
}

/** Adds a workspace for the folder at the front, or moves the existing one there with the new look. */
export function saveWorkspace(
	store: DesktopStore,
	folder: string,
	look: Pick<Workspace, "name" | "icon" | "color">,
): StoredWorkspace {
	const path = resolve(folder);
	const existing = store.state.workspaces.find((workspace) => workspace.folder === path);
	const workspace: StoredWorkspace = { ...(existing ?? { id: randomUUID(), folder: path }), ...look };
	store.update((state) => ({
		...state,
		workspaces: [workspace, ...state.workspaces.filter(({ id }) => id !== workspace.id)],
	}));
	return workspace;
}

/** Changes a workspace's name, icon and color. */
export function updateWorkspace(
	store: DesktopStore,
	workspaceId: string,
	look: Pick<Workspace, "name" | "icon" | "color">,
): void {
	requireWorkspace(store, workspaceId);
	store.update((state) => ({
		...state,
		workspaces: state.workspaces.map((workspace) =>
			workspace.id === workspaceId ? { ...workspace, ...look } : workspace,
		),
	}));
}

/** Takes a workspace off the list; its folder and session files stay. */
export function removeWorkspace(store: DesktopStore, workspaceId: string): void {
	store.update((state) => ({ ...state, workspaces: state.workspaces.filter(({ id }) => id !== workspaceId) }));
}

/** Remembers a worktree a session of the workspace runs in, so its sessions are listed with the workspace. */
export function addWorktree(store: DesktopStore, workspaceId: string, path: string): void {
	const workspace = requireWorkspace(store, workspaceId);
	if (workspace.folder === path || workspace.worktrees?.includes(path)) return;
	store.update((state) => ({
		...state,
		workspaces: state.workspaces.map((entry) =>
			entry.id === workspaceId ? { ...entry, worktrees: [...(entry.worktrees ?? []), path] } : entry,
		),
	}));
}

/** The sites the user allowed Diffra's browser tools to open always in a workspace's sessions. */
export function allowedSites(store: DesktopStore, workspaceId: string): string[] {
	return store.state.workspaces.find(({ id }) => id === workspaceId)?.sites ?? [];
}

/** Allows Diffra's browser tools to open a site always in a workspace's sessions. */
export function allowSite(store: DesktopStore, workspaceId: string, site: string): void {
	const workspace = requireWorkspace(store, workspaceId);
	if (workspace.sites?.includes(site)) return;
	store.update((state) => ({
		...state,
		workspaces: state.workspaces.map((entry) =>
			entry.id === workspaceId ? { ...entry, sites: [...(entry.sites ?? []), site] } : entry,
		),
	}));
}

/** Stops letting Diffra's browser tools open a site without asking in a workspace's sessions. */
export function removeSite(store: DesktopStore, workspaceId: string, site: string): void {
	const workspace = requireWorkspace(store, workspaceId);
	if (!workspace.sites?.includes(site)) throw new Error(`${site} is not allowed in this workspace.`);
	store.update((state) => ({
		...state,
		workspaces: state.workspaces.map((entry) =>
			entry.id === workspaceId ? { ...entry, sites: entry.sites?.filter((allowed) => allowed !== site) } : entry,
		),
	}));
}

/** The workspaces that allow sites always, with their names, for Settings › Permissions & sandbox. */
export function workspaceSites(store: DesktopStore): WorkspaceSites[] {
	return store.state.workspaces
		.filter((workspace) => (workspace.sites?.length ?? 0) > 0)
		.map((workspace) => ({
			workspaceId: workspace.id,
			name: toWorkspace(workspace).name,
			sites: workspace.sites ?? [],
		}));
}

/** Whether a folder is a workspace's folder or one of its worktrees, so a settings page may change its settings. */
export function isWorkspaceLocation(store: DesktopStore, folder: string): boolean {
	const path = resolve(folder);
	return store.state.workspaces.some((workspace) =>
		workspaceLocations(workspace).some((location) => resolve(location) === path),
	);
}

/** The workspace with this id; throws when there is none. */
export function requireWorkspace(store: DesktopStore, workspaceId: string): StoredWorkspace {
	const workspace = store.state.workspaces.find(({ id }) => id === workspaceId);
	if (!workspace) throw new Error(`No workspace ${workspaceId}.`);
	return workspace;
}

/** The folders a workspace's sessions run in: its own folder and its worktrees. */
export function workspaceLocations(workspace: StoredWorkspace): string[] {
	return [workspace.folder, ...(workspace.worktrees ?? [])];
}

function defaultColor(id: string): string {
	let hash = 0;
	for (const char of id) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
	return WORKSPACE_COLORS[hash % WORKSPACE_COLORS.length] ?? "#7C3AED";
}
