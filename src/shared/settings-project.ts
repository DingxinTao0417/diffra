// The folder the settings pages' Project scope is about: the folder of the session the user came from, else the
// project the user came from (or the most recent one), so the pages can say which project they show. The default
// workspace is no project: its folder may not exist yet, and sessions there have a folder of their own to name. Nor
// is a workspace on a server or WSL distro: its project settings are on its machine, which sessions there never read.
import type { WorkspacesSnapshot } from "./ipc.ts";

/** Where the user was before opening Settings. */
export type SettingsOrigin = { kind: "session"; sessionId: string } | { kind: "workspace"; workspaceId: string | null };

/** The project the pages show, and what it comes from: the session's id when it is a session's folder. */
export interface SettingsProject {
	folder: string;
	name: string;
	source: "session" | "workspace";
	sessionId: string | null;
}

/** The session's folder, else the project's (the most recent when none is named); null without one. */
export function settingsProject(origin: SettingsOrigin, snapshot: WorkspacesSnapshot): SettingsProject | null {
	if (origin.kind === "session") {
		const session = snapshot.sessions.find(({ id }) => id === origin.sessionId);
		if (session) {
			const workspace = snapshot.workspaces.find(({ id }) => id === session.workspaceId);
			if (workspace?.remote) return null;
			return {
				folder: session.cwd,
				name: workspace?.name ?? lastSegment(session.cwd),
				source: "session",
				sessionId: session.id,
			};
		}
	}
	const named = origin.kind === "workspace" ? origin.workspaceId : null;
	const workspace =
		snapshot.workspaces.find(({ id }) => id === named) ??
		snapshot.workspaces.find(({ isDefault, archivedAt, remote }) => !isDefault && archivedAt === null && !remote);
	if (!workspace || workspace.missing || workspace.isDefault || workspace.remote) return null;
	return { folder: workspace.folder, name: workspace.name, source: "workspace", sessionId: null };
}

function lastSegment(folder: string): string {
	return folder.replace(/[/]+$/, "").split(/[/]/).pop() || folder;
}
