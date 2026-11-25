// The sessions of all workspaces as the sidebar lists them: the open ones from the session host and the
// session files from the catalog, with the desktop's flags (pinned, unread, archived). It carries out what
// the session menu, the palette and the new-session page ask for.
import { existsSync } from "node:fs";
import { mkdir, readFile } from "node:fs/promises";
import type { ImageContent, TextContent } from "@diffra-ai/ai";
import { SessionManager } from "@diffra-ai/cli";
import type { StartApproval } from "../shared/decisions.ts";
import type {
	ForkPoint,
	ImportPreview,
	OpenResult,
	RunLocation,
	SearchResults,
	SessionDetails,
	SessionFlagChanges,
	SessionState,
	SessionSummary,
	WorkspacesSnapshot,
} from "../shared/ipc.ts";
import type { ModelRef } from "../shared/models.ts";
import type { FileIndex } from "./file-index.ts";
import { checkoutPullRequest, addWorktree as gitAddWorktree, readWorkspaceGit } from "./git.ts";
import type { CatalogEntry, SessionCatalog, SessionLocation } from "./session-catalog.ts";
import { measureEntries } from "./session-details.ts";
import type { SessionHost } from "./session-host.ts";
import type { DesktopStore, StoredSessionFlags, StoredWorkspace } from "./store.ts";
import { addWorktree, requireWorkspace, toWorkspace, workspaceLocations } from "./workspaces.ts";

export interface SessionDirectoryOptions {
	store: DesktopStore;
	host: SessionHost;
	catalog: SessionCatalog;
	files: FileIndex;
	/** Moves a file or folder to the system trash. */
	trash: (path: string) => Promise<void>;
	/** What the default workspace is called, in the interface language. */
	defaultName: () => string;
	/** Where a workspace's sessions are kept when not in the default folder of their folder: a remote workspace's. */
	sessionDir: (workspace: StoredWorkspace) => string | undefined;
	/** Makes the local folder that stands for a remote workspace's folder, when it is gone. */
	standIn: (workspace: StoredWorkspace) => void;
	/** Called when what the sidebar lists changed. */
	onChange: () => void;
}

// The palette shows this many sessions and files.
const SEARCH_LIMIT = 20;
// States of a session in a run: a session waiting for an approval or answers is in one too.
const BUSY = new Set<SessionState>(["running", "waiting", "question"]);

/** Lists and changes the sessions of all workspaces. */
export class SessionDirectory {
	private readonly options: SessionDirectoryOptions;

	constructor(options: SessionDirectoryOptions) {
		this.options = options;
	}

	/** The workspaces and every session in them, archived ones included. */
	snapshot(): WorkspacesSnapshot {
		const { store, host, catalog } = this.options;
		const defaultName = this.options.defaultName();
		const workspaces = store.state.workspaces.map((workspace) => toWorkspace(workspace, defaultName));
		const known = new Set(workspaces.map(({ id }) => id));
		const open = host.list();
		const openIds = new Set(open.map(({ id }) => id));
		const sessions: SessionSummary[] = [
			...open.map((session) => {
				const entry = catalog.get(session.id);
				return this.summary(session.id, {
					workspaceId: session.workspaceId,
					title: session.title,
					state: session.state,
					cwd: session.cwd,
					modified: Math.max(entry?.modified ?? 0, session.active),
					messageCount: session.messageCount,
				});
			}),
			...catalog
				.list()
				.filter((entry) => !openIds.has(entry.id))
				.map((entry) => this.summary(entry.id, { ...entry, state: "idle" })),
		];
		return { workspaces, sessions: sessions.filter((session) => known.has(session.workspaceId)) };
	}

	/** Re-reads the session files of every workspace, then announces the list. */
	async refresh(): Promise<void> {
		await this.options.catalog.refresh(this.locations());
		this.options.onChange();
	}

	/** Refreshes when the last refresh is older than `maxAgeMs`; a window gaining focus calls it. */
	refreshIfOlder(maxAgeMs: number): void {
		this.options.catalog
			.refreshIfOlder(this.locations(), maxAgeMs)
			?.then(() => this.options.onChange())
			.catch((error: unknown) => console.error("Failed to list the sessions", error));
	}

	/**
	 * Starts a session in a workspace, in its folder or a worktree, with `model` or the default and the approval the
	 * new-session page picked, and returns its id.
	 */
	async create(
		workspaceId: string,
		location: RunLocation,
		model: ModelRef | null,
		approval: StartApproval,
	): Promise<string> {
		const workspace = await this.workspace(workspaceId);
		// Worktrees and pull requests are made with this machine's git; a remote folder's sessions run in it.
		if (workspace.remote && location.kind !== "local") throw new Error("A remote workspace runs in its folder only.");
		const cwd = await locationFolder(workspace, location);
		if (cwd !== workspace.folder) addWorktree(this.options.store, workspaceId, cwd);
		return this.options.host.create(workspaceId, cwd, model, approval);
	}

	/** Opens a listed session so a window can show it; a session whose folder is gone asks where to run first. */
	async open(id: string): Promise<OpenResult> {
		const { host } = this.options;
		if (host.isOpen(id)) return { kind: "opened" };
		const entry = this.requireEntry(id);
		await this.workspace(entry.workspaceId);
		if (!existsSync(entry.cwd)) return { kind: "missing-folder", folder: entry.cwd };
		await host.open(entry.path, entry.workspaceId);
		return { kind: "opened" };
	}

	/**
	 * Opens a session whose folder is gone in a workspace's folder: this time only ("continue"), or as a
	 * new session forked into it. Returns the id of the session that opened.
	 */
	async relocate(id: string, workspaceId: string, how: "continue" | "fork"): Promise<string> {
		const entry = this.requireEntry(id);
		const { folder } = await this.workspace(workspaceId);
		if (how === "continue") return this.options.host.open(entry.path, workspaceId, folder);
		return this.options.host.adopt(workspaceId, SessionManager.forkFrom(entry.path, folder));
	}

	/** Names a session, open or not. */
	rename(id: string, name: string): void {
		const { host } = this.options;
		if (host.isOpen(id)) host.rename(id, name);
		else SessionManager.open(this.requireEntry(id).path).appendSessionInfo(name);
		void this.refresh().catch((error: unknown) => console.error("Failed to list the sessions", error));
	}

	/** Changes the desktop's flags of a session. */
	setFlags(id: string, changes: SessionFlagChanges): void {
		const { archived, ...rest } = changes;
		this.updateFlags(id, (flags) => ({
			...flags,
			...rest,
			...(archived === undefined ? {} : { archivedAt: archived ? Date.now() : undefined }),
		}));
	}

	/** A window shows the session now. */
	markRead(id: string): void {
		if (this.options.store.state.sessions[id]?.unread) this.updateFlags(id, (flags) => ({ ...flags, unread: false }));
	}

	/** A run of the session ended while no window showed it. */
	markUnread(id: string): void {
		this.updateFlags(id, (flags) => ({ ...flags, unread: true }));
	}

	/** Copies a session into a new one that continues from its latest message, and opens it. */
	async clone(id: string): Promise<string> {
		const { workspaceId, cwd, path } = this.locate(id);
		if (!path) return this.options.host.create(workspaceId, cwd);
		const sessionDir = this.options.sessionDir(requireWorkspace(this.options.store, workspaceId));
		return this.options.host.adopt(workspaceId, SessionManager.forkFrom(path, cwd, sessionDir));
	}

	/** The user messages a session can be forked before, oldest first; an open session's from its current branch. */
	forkPoints(id: string): ForkPoint[] {
		const { host } = this.options;
		if (host.isOpen(id)) return host.forkPoints(id);
		return SessionManager.open(this.requireEntry(id).path)
			.getBranch()
			.flatMap((entry) =>
				entry.type === "message" && entry.message.role === "user"
					? [{ entryId: entry.id, text: userText(entry.message.content) }]
					: [],
			);
	}

	/**
	 * Forks a session into a new one and opens it: before a user message (the fork ends where that message
	 * was, and its text comes back for the composer), or at a reply. The session forked from stays as it was,
	 * running or not, as with Clone.
	 */
	async fork(
		id: string,
		entryId: string,
		position: "before" | "at",
	): Promise<{ sessionId: string; text: string | null }> {
		const { workspaceId, cwd, path } = this.locate(id);
		if (!path || !existsSync(path))
			throw new Error("This session has not been saved yet. Send a message before forking it.");
		const source = SessionManager.open(path);
		const entry = source.getEntry(entryId);
		if (!entry) throw new Error(`No entry ${entryId} to fork from.`);
		if (position === "at") {
			source.createBranchedSession(entry.id);
			return { sessionId: await this.options.host.adopt(workspaceId, source), text: null };
		}
		if (entry.type !== "message" || entry.message.role !== "user")
			throw new Error("Only a user message can be forked before.");
		const text = userText(entry.message.content);
		if (entry.parentId) {
			source.createBranchedSession(entry.parentId);
			return { sessionId: await this.options.host.adopt(workspaceId, source), text };
		}
		// Before the first message there is nothing to keep: a new session that names this one as its parent.
		const fresh = SessionManager.create(cwd, source.getSessionDir());
		fresh.newSession({ parentSession: path });
		return { sessionId: await this.options.host.adopt(workspaceId, fresh), text };
	}

	/** Moves a session's file and its file snapshots to the system trash. A running session must stop first. */
	async delete(id: string): Promise<void> {
		const { host, catalog, store } = this.options;
		const running = host.list().find((session) => session.id === id && BUSY.has(session.state));
		if (running) throw new Error("Stop the run before deleting the session.");
		const { path } = this.locate(id);
		await host.close(id);
		if (path) {
			await this.options.trash(path);
			const snapshots = `${path.replace(/\.jsonl$/, "")}.snapshots`;
			if (existsSync(snapshots)) await this.options.trash(snapshots);
		}
		catalog.forget(id);
		store.update((state) => {
			const { [id]: _removed, ...sessions } = state.sessions;
			return { ...state, sessions };
		});
		this.options.onChange();
	}

	/** Writes a session to a file, opening it first when no runtime has it. */
	async export(id: string, format: "html" | "jsonl", file: string): Promise<void> {
		const { host } = this.options;
		if (!host.isOpen(id)) {
			const entry = this.requireEntry(id);
			const cwd = existsSync(entry.cwd) ? undefined : (await this.workspace(entry.workspaceId)).folder;
			await host.open(entry.path, entry.workspaceId, cwd);
		}
		await host.export(id, format, file);
	}

	/** Copies an exported session file into a workspace and opens it. */
	async importFile(file: string, workspaceId: string): Promise<string> {
		const workspace = await this.workspace(workspaceId);
		const id = await this.options.host.importFile(file, workspaceId, workspace.folder);
		await this.refresh();
		return id;
	}

	/** Counts, tokens and costs of a session, open or not; cache warming only for an open one. */
	details(id: string): SessionDetails {
		const { host } = this.options;
		if (host.isOpen(id)) return host.details(id);
		const entry = this.requireEntry(id);
		const entries = SessionManager.open(entry.path).getEntries();
		return {
			id,
			title: entry.title,
			// A remote session's folder is on its machine; the entry's is the local folder that stands for it.
			cwd: requireWorkspace(this.options.store, entry.workspaceId).remote?.path ?? entry.cwd,
			file: entry.path,
			...measureEntries(entries),
			cacheWarming: null,
		};
	}

	/** The folder a session runs in. */
	cwd(id: string): string {
		return this.locate(id).cwd;
	}

	/** The workspace a session belongs to. */
	workspaceOf(id: string): string {
		return this.locate(id).workspaceId;
	}

	/**
	 * Sessions whose title or messages match, and files whose path matches, in one workspace or all; archived
	 * projects are left out.
	 */
	async search(text: string, workspaceId: string | null): Promise<SearchResults> {
		const { catalog, files, store } = this.options;
		const workspaces = store.state.workspaces.filter(
			(workspace) => workspace.archivedAt === undefined && (!workspaceId || workspace.id === workspaceId),
		);
		const locations = this.locations().filter((location) => workspaces.some(({ id }) => id === location.workspaceId));
		const flags = store.state.sessions;
		const sessions = (await catalog.search(text, locations, SEARCH_LIMIT)).map(({ entry, excerpt }) => ({
			id: entry.id,
			workspaceId: entry.workspaceId,
			title: entry.title,
			excerpt,
			modified: entry.modified,
			archived: flags[entry.id]?.archivedAt !== undefined,
		}));
		const found: SearchResults["files"] = [];
		for (const workspace of workspaces) {
			if (found.length >= SEARCH_LIMIT || !existsSync(workspace.folder)) continue;
			for (const path of await files.search(workspace.folder, text, SEARCH_LIMIT - found.length)) {
				found.push({ workspaceId: workspace.id, path });
			}
		}
		return { sessions, files: found };
	}

	private summary(
		id: string,
		fields: Pick<SessionSummary, "workspaceId" | "title" | "state" | "cwd" | "modified" | "messageCount">,
	): SessionSummary {
		const flags = this.options.store.state.sessions[id];
		return {
			id,
			...fields,
			pinned: flags?.pinned ?? false,
			pinnedInWorkspace: flags?.pinnedInWorkspace ?? false,
			unread: flags?.unread ?? false,
			archivedAt: flags?.archivedAt ?? null,
		};
	}

	private locations(): SessionLocation[] {
		return this.options.store.state.workspaces.flatMap((workspace) =>
			workspaceLocations(workspace)
				.filter((cwd) => existsSync(cwd))
				.map((cwd) => ({ workspaceId: workspace.id, cwd, sessionDir: this.options.sessionDir(workspace) })),
		);
	}

	// A workspace sessions are about to run in. The default folder is made here, before anything runs in it: it
	// exists from its first session on, not from the app's first start. So is a remote workspace's local stand-in.
	private async workspace(workspaceId: string): Promise<StoredWorkspace> {
		const workspace = requireWorkspace(this.options.store, workspaceId);
		if (workspace.default) await mkdir(workspace.folder, { recursive: true });
		if (workspace.remote) this.options.standIn(workspace);
		return workspace;
	}

	private locate(id: string): { workspaceId: string; cwd: string; path: string | undefined } {
		const open = this.options.host.list().find((session) => session.id === id);
		if (open) return { workspaceId: open.workspaceId, cwd: open.cwd, path: open.file };
		const entry = this.requireEntry(id);
		return { workspaceId: entry.workspaceId, cwd: entry.cwd, path: entry.path };
	}

	private requireEntry(id: string): CatalogEntry {
		const entry = this.options.catalog.get(id);
		if (!entry) throw new Error(`No session ${id}.`);
		return entry;
	}

	private updateFlags(id: string, change: (flags: StoredSessionFlags) => StoredSessionFlags): void {
		this.options.store.update((state) => ({
			...state,
			sessions: { ...state.sessions, [id]: change(state.sessions[id] ?? {}) },
		}));
		this.options.onChange();
	}
}

/** Reads what an exported session file says about itself (trust boundary: any file the user picks). */
export async function previewImport(file: string): Promise<ImportPreview> {
	let messages = 0;
	let cwd: string | null = null;
	for (const line of (await readFile(file, "utf8")).split("\n")) {
		if (line.trim() === "") continue;
		let entry: unknown;
		try {
			entry = JSON.parse(line);
		} catch {
			throw new Error(`${file} is not a session file: a line is not JSON.`);
		}
		if (typeof entry !== "object" || entry === null || !("type" in entry)) continue;
		// The system prompt is stored as a message too; the dialog counts what the user and the agent said.
		const role =
			"message" in entry && typeof entry.message === "object" && entry.message !== null && "role" in entry.message
				? entry.message.role
				: undefined;
		if (entry.type === "message" && role !== "system") messages += 1;
		if (entry.type === "session" && "cwd" in entry && typeof entry.cwd === "string") cwd = entry.cwd;
	}
	return { file, messages, cwd };
}

// The text of a user message, without its images.
function userText(content: string | ReadonlyArray<TextContent | ImageContent>): string {
	return typeof content === "string"
		? content
		: content.map((part) => (part.type === "text" ? part.text : "")).join("");
}

async function locationFolder(workspace: StoredWorkspace, location: RunLocation): Promise<string> {
	switch (location.kind) {
		case "local":
			return workspace.folder;
		case "new-worktree":
			return gitAddWorktree(workspace.folder, location.name);
		case "worktree": {
			// Trust boundary: the path comes from the renderer; it must be one of the folder's worktrees.
			const { worktrees } = await readWorkspaceGit(workspace.folder);
			const worktree = worktrees.find(({ path }) => path === location.path);
			if (!worktree) throw new Error(`${location.path} is not a worktree of ${workspace.folder}.`);
			return worktree.path;
		}
		case "pull-request":
			return checkoutPullRequest(workspace.folder, location.ref);
	}
}
