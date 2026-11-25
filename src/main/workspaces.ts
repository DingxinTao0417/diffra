// Workspaces in the desktop store: folders sessions run in, with the name, icon and color the sidebar
// shows, the worktrees their sessions ran in, and the sites Diffra's browser tools may open without asking. The
// projects are the user's; one more, the default workspace, holds the sessions started without a folder. A project
// on an SSH server or a WSL distro keeps its machine and the folder there; its `folder` is the local folder that
// stands for it (remote-paths.ts).
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { basename, resolve } from "node:path";
import type { Workspace, WorkspaceFlagChanges } from "../shared/ipc.ts";
import { machineId, type WorkspaceMachine } from "../shared/servers.ts";
import type { WorkspaceSites } from "../shared/settings.ts";
import { WORKSPACE_COLORS } from "../shared/workspace-look.ts";
import type { DesktopStore, StoredWorkspace } from "./store.ts";

/**
 * The workspace as the renderer sees it, with the defaults for what the user has not set; the default workspace
 * is called `defaultName`, in the interface language.
 */
export function toWorkspace(stored: StoredWorkspace, defaultName: string): Workspace {
	const name = stored.default ? defaultName : (stored.name ?? (basename(stored.folder) || stored.folder));
	return {
		id: stored.id,
		folder: stored.folder,
		name,
		icon: stored.icon ?? name.slice(0, 1).toUpperCase(),
		color: stored.color ?? defaultColor(stored.id),
		// The default folder is made with its first session; until then nothing is missing. A remote folder is on its
		// machine, which says when it is gone.
		missing: !stored.default && stored.remote === undefined && !existsSync(stored.folder),
		isDefault: stored.default === true,
		pinned: stored.pinned === true,
		archivedAt: stored.archivedAt ?? null,
		remote: stored.remote
			? { machineId: machineId(stored.remote.machine), kind: stored.remote.machine.kind, path: stored.remote.path }
			: null,
	};
}

/**
 * The default workspace, added after the projects when the store has none, with `folder()` as its folder. Nothing
 * is made on disk: the folder comes with the first session started there.
 */
export function ensureDefaultWorkspace(store: DesktopStore, folder: () => string): StoredWorkspace {
	const existing = store.state.workspaces.find((workspace) => workspace.default);
	if (existing) return existing;
	const workspace: StoredWorkspace = { id: randomUUID(), folder: resolve(folder()), default: true };
	store.update((state) => ({ ...state, workspaces: [...state.workspaces, workspace] }));
	return workspace;
}

/**
 * Makes `folder` the one sessions without a folder start in. The earlier folder stays one of the default
 * workspace's locations, as a worktree stays its project's, so the sessions that ran there stay listed.
 */
export function setDefaultFolder(store: DesktopStore, folder: string): void {
	const path = resolve(folder);
	const current = store.state.workspaces.find((workspace) => workspace.default);
	if (!current) throw new Error("No default workspace.");
	if (current.folder === path) return;
	if (isProjectLocation(store, path)) throw new Error(`${path} is a project's folder.`);
	const earlier = workspaceLocations(current).filter((location) => location !== path);
	store.update((state) => ({
		...state,
		workspaces: state.workspaces.map((workspace) =>
			workspace.default ? { ...workspace, folder: path, worktrees: earlier } : workspace,
		),
	}));
}

/**
 * Adds a workspace for the folder at the front, or moves the existing one there with the new look; an archived
 * project added again is no longer archived.
 */
export function saveWorkspace(
	store: DesktopStore,
	folder: string,
	look: Pick<Workspace, "name" | "icon" | "color">,
): StoredWorkspace {
	const path = resolve(folder);
	const fallback = store.state.workspaces.find((workspace) => workspace.default);
	if (fallback && workspaceLocations(fallback).some((location) => resolve(location) === path)) {
		throw new Error(`${path} is a default folder; its sessions are listed under Default.`);
	}
	const existing = store.state.workspaces.find((workspace) => workspace.folder === path);
	const workspace: StoredWorkspace = {
		...(existing ?? { id: randomUUID(), folder: path }),
		...look,
		archivedAt: undefined,
	};
	store.update((state) => ({
		...state,
		workspaces: [workspace, ...state.workspaces.filter(({ id }) => id !== workspace.id)],
	}));
	return workspace;
}

/**
 * Adds a workspace for a folder of an SSH server or a WSL distro at the front, with `folder` the local folder that
 * stands for it, or moves the one there is with the new look; an archived one added again is no longer archived.
 */
export function saveRemoteWorkspace(
	store: DesktopStore,
	machine: WorkspaceMachine,
	path: string,
	folder: string,
	look: Pick<Workspace, "name" | "icon" | "color">,
): StoredWorkspace {
	const id = machineId(machine);
	const existing = store.state.workspaces.find(
		(workspace) => workspace.remote && machineId(workspace.remote.machine) === id && workspace.remote.path === path,
	);
	const workspace: StoredWorkspace = {
		...(existing ?? { id: randomUUID(), folder }),
		...look,
		remote: { machine, path },
		archivedAt: undefined,
	};
	store.update((state) => ({
		...state,
		workspaces: [workspace, ...state.workspaces.filter(({ id: other }) => other !== workspace.id)],
	}));
	return workspace;
}

/** Changes a workspace's name, icon and color. */
export function updateWorkspace(
	store: DesktopStore,
	workspaceId: string,
	look: Pick<Workspace, "name" | "icon" | "color">,
): void {
	requireProject(store, workspaceId);
	store.update((state) => ({
		...state,
		workspaces: state.workspaces.map((workspace) =>
			workspace.id === workspaceId ? { ...workspace, ...look } : workspace,
		),
	}));
}

/** Takes a workspace off the list; its folder and session files stay. */
export function removeWorkspace(store: DesktopStore, workspaceId: string): void {
	if (store.state.workspaces.some((workspace) => workspace.id === workspaceId && workspace.default)) {
		throw new Error(DEFAULT_REFUSED);
	}
	store.update((state) => ({ ...state, workspaces: state.workspaces.filter(({ id }) => id !== workspaceId) }));
}

/** Pins or archives a project, or undoes it; nothing on disk changes. */
export function setWorkspaceFlags(store: DesktopStore, workspaceId: string, changes: WorkspaceFlagChanges): void {
	requireProject(store, workspaceId);
	const { archived, ...rest } = changes;
	store.update((state) => ({
		...state,
		workspaces: state.workspaces.map((workspace) =>
			workspace.id === workspaceId
				? {
						...workspace,
						...rest,
						...(archived === undefined ? {} : { archivedAt: archived ? Date.now() : undefined }),
					}
				: workspace,
		),
	}));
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
export function workspaceSites(store: DesktopStore, defaultName: string): WorkspaceSites[] {
	return store.state.workspaces
		.filter((workspace) => (workspace.sites?.length ?? 0) > 0)
		.map((workspace) => ({
			workspaceId: workspace.id,
			name: toWorkspace(workspace, defaultName).name,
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

const DEFAULT_REFUSED = "The default workspace cannot be removed, edited, pinned or archived.";

// The project with this id; the default workspace is none.
function requireProject(store: DesktopStore, workspaceId: string): StoredWorkspace {
	const workspace = requireWorkspace(store, workspaceId);
	if (workspace.default) throw new Error(DEFAULT_REFUSED);
	return workspace;
}

// Whether a path is a project's folder or worktree, so it cannot become the default folder as well.
function isProjectLocation(store: DesktopStore, path: string): boolean {
	return store.state.workspaces.some(
		(workspace) => !workspace.default && workspaceLocations(workspace).some((location) => resolve(location) === path),
	);
}

function defaultColor(id: string): string {
	let hash = 0;
	for (const char of id) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
	return WORKSPACE_COLORS[hash % WORKSPACE_COLORS.length] ?? "#7C3AED";
}
