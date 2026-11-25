import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fauxAssistantMessage, fauxProvider } from "@diffra-ai/ai";
import { SessionManager } from "@diffra-ai/cli";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { translate } from "../shared/strings.ts";
import { FileIndex } from "./file-index.ts";
import { SessionCatalog } from "./session-catalog.ts";
import { SessionHost } from "./session-host.ts";
import { previewImport, SessionDirectory } from "./sessions.ts";
import { DesktopStore } from "./store.ts";
import { makeFauxTheDefault } from "./test-support.ts";
import { ensureDefaultWorkspace, saveWorkspace, setDefaultFolder, setWorkspaceFlags } from "./workspaces.ts";

let root: string;
let folder: string;
let host: SessionHost | undefined;

beforeEach(() => {
	root = mkdtempSync(join(tmpdir(), "diffra-sessions-"));
	folder = join(root, "project");
	mkdirSync(folder);
	writeFileSync(join(folder, "notes.md"), "notes");
	// Sessions, settings and credentials go to a temporary agent folder, never the user's ~/.diffra.
	vi.stubEnv("DIFFRA_CODING_AGENT_DIR", join(root, "agent"));
	makeFauxTheDefault(join(root, "agent"));
});

afterEach(async () => {
	await host?.dispose();
	host = undefined;
	vi.unstubAllEnvs();
	rmSync(root, { recursive: true, force: true });
});

function setup() {
	const faux = fauxProvider();
	faux.setResponses(Array.from({ length: 10 }, () => fauxAssistantMessage("Done.")));
	const store = DesktopStore.open(join(root, "desktop-state.json"));
	const workspace = saveWorkspace(store, folder, { name: "project", icon: "P", color: "#7C3AED" });
	const trash = vi.fn(async (_path: string) => {});
	const changes = vi.fn();
	host = new SessionHost({
		t: (key, values) => translate("en", key, values),
		onChange: () => {},
		onUnseenRun: (id) => directory.markUnread(id),
		onDecision: () => {},
		trusted: () => true,
		extensionFactories: [],
		registerProviders: (modelRuntime) => modelRuntime.registerNativeProvider(faux.provider),
	});
	const directory = new SessionDirectory({
		store,
		host,
		catalog: new SessionCatalog(),
		files: new FileIndex(),
		trash,
		defaultName: () => "Default",
		sessionDir: () => undefined,
		standIn: () => {},
		onChange: changes,
	});
	return { store, workspace, host, directory, trash, changes };
}

/** Writes a session file with one exchange, as an earlier run or the CLI leaves it. */
function writeSession(cwd: string, prompt: string): { id: string; file: string } {
	const manager = SessionManager.create(cwd);
	manager.appendMessage({ role: "user", content: prompt, timestamp: Date.now() });
	manager.appendMessage(fauxAssistantMessage("Done."));
	const file = manager.getSessionFile();
	if (!file) throw new Error("The session was not saved.");
	return { id: manager.getSessionId(), file };
}

describe("SessionDirectory", () => {
	it("lists open sessions and session files of the workspaces, with the desktop's flags", async () => {
		const { directory, workspace, host } = setup();
		const old = writeSession(folder, "Earlier work");
		await directory.refresh();
		const id = await directory.create(workspace.id, { kind: "local" }, null, { tier: null, plan: false });
		host.prompt(id, "Current work");
		await vi.waitFor(() => expect(host.list()[0]?.title).toBe("Current work"), { timeout: 10_000 });
		directory.setFlags(old.id, { pinned: true, archived: true });
		const sessions = directory.snapshot().sessions;
		expect(sessions.find((session) => session.id === id)).toMatchObject({
			title: "Current work",
			workspaceId: workspace.id,
			cwd: folder,
			archivedAt: null,
		});
		expect(sessions.find((session) => session.id === old.id)).toMatchObject({
			title: "Earlier work",
			messageCount: 2,
			pinned: true,
			archivedAt: expect.any(Number),
		});
		directory.setFlags(old.id, { archived: false });
		expect(directory.snapshot().sessions.find((session) => session.id === old.id)?.archivedAt).toBeNull();
	});

	it("counts an open session's messages, not the catalog's count from before it opened", async () => {
		const { directory, workspace, host } = setup();
		const id = await directory.create(workspace.id, { kind: "local" }, null, { tier: null, plan: false });
		expect(directory.snapshot().sessions.find((session) => session.id === id)?.messageCount).toBe(0);
		host.prompt(id, "Current work");
		await vi.waitFor(() => expect(host.list()[0]?.title).toBe("Current work"), { timeout: 4_000 });
		await vi.waitFor(() => expect(host.list()[0]?.state).toBe("idle"), { timeout: 4_000 });
		// The system prompt, the message and the reply, as the SDK counts the file's messages.
		const listed = (await SessionManager.list(folder)).find((info) => info.id === id);
		expect(listed?.messageCount).toBe(3);
		expect(directory.snapshot().sessions.find((session) => session.id === id)?.messageCount).toBe(3);
	});

	it("marks a session unread when its run ends unseen, and read when a window shows it", async () => {
		const { directory, workspace, host } = setup();
		const id = await directory.create(workspace.id, { kind: "local" }, null, { tier: null, plan: false });
		host.prompt(id, "go");
		await vi.waitFor(() => expect(directory.snapshot().sessions[0]?.unread).toBe(true), { timeout: 10_000 });
		directory.markRead(id);
		expect(directory.snapshot().sessions[0]?.unread).toBe(false);
	});

	it("opens a listed session, and renames one that is not open in its file", async () => {
		const { directory, host } = setup();
		const listed = writeSession(folder, "Listed");
		const other = writeSession(folder, "Other");
		await directory.refresh();
		expect(await directory.open(listed.id)).toEqual({ kind: "opened" });
		expect(host.isOpen(listed.id)).toBe(true);
		directory.rename(other.id, "Renamed in the file");
		await vi.waitFor(() =>
			expect(directory.snapshot().sessions.find((session) => session.id === other.id)?.title).toBe(
				"Renamed in the file",
			),
		);
	});

	it("asks where to run a session whose folder is gone, then continues or forks it in a workspace", async () => {
		const { directory, workspace, host, store } = setup();
		const gone = join(folder, "gone");
		mkdirSync(gone);
		const session = writeSession(gone, "Old place");
		// The catalog lists the folder's sessions while it is a worktree of the workspace.
		store.update((state) => ({
			...state,
			workspaces: state.workspaces.map((entry) => ({ ...entry, worktrees: [gone] })),
		}));
		await directory.refresh();
		rmSync(gone, { recursive: true, force: true });
		expect(await directory.open(session.id)).toEqual({ kind: "missing-folder", folder: gone });
		expect(await directory.relocate(session.id, workspace.id, "continue")).toBe(session.id);
		expect(host.list().find((open) => open.id === session.id)?.cwd).toBe(folder);
		const forked = await directory.relocate(session.id, workspace.id, "fork");
		expect(forked).not.toBe(session.id);
		expect(host.list().find((open) => open.id === forked)?.cwd).toBe(folder);
	});

	it("forks a session before a message or at a reply into a new open session, and leaves the first as it was", async () => {
		const { directory, workspace, host } = setup();
		const id = await directory.create(workspace.id, { kind: "local" }, null, { tier: null, plan: false });
		const idle = () => vi.waitFor(() => expect(host.list()[0]?.state).toBe("idle"), { timeout: 10_000 });
		host.prompt(id, "one");
		await vi.waitFor(() => expect(host.list()[0]?.title).toBe("one"), { timeout: 10_000 });
		await idle();
		host.prompt(id, "two");
		await vi.waitFor(() => expect(directory.forkPoints(id)).toHaveLength(2), { timeout: 10_000 });
		await idle();
		const [one, two] = directory.forkPoints(id);
		if (!one || !two) throw new Error("No fork points.");
		expect([one.text, two.text]).toEqual(["one", "two"]);
		const target = { id: 1, send: () => {}, once: () => {} };
		const kinds = (sessionId: string) =>
			host
				.stream(sessionId)
				?.subscribe(target)
				.snapshot.items.map((item) => item.kind);

		const beforeTwo = await directory.fork(id, two.entryId, "before");
		expect(beforeTwo.text).toBe("two");
		expect(beforeTwo.sessionId).not.toBe(id);
		expect(kinds(beforeTwo.sessionId)).toEqual(["user", "text", "actions"]);

		const beforeOne = await directory.fork(id, one.entryId, "before");
		expect(beforeOne.text).toBe("one");
		expect(kinds(beforeOne.sessionId)).toEqual([]);

		const items = host.stream(id)?.subscribe(target).snapshot.items ?? [];
		const firstReply = items.find((item) => item.kind === "actions");
		if (firstReply?.kind !== "actions") throw new Error("No reply row.");
		const atReply = await directory.fork(id, firstReply.entryId, "at");
		expect(atReply.text).toBeNull();
		expect(kinds(atReply.sessionId)).toEqual(["user", "text", "actions"]);
		expect(kinds(id)).toEqual(["user", "text", "actions", "user", "text", "actions"]);

		// A session that is not open is forked from its file.
		await host.close(id);
		await directory.refresh();
		expect(directory.forkPoints(id).map((point) => point.text)).toEqual(["one", "two"]);
		await expect(directory.fork(id, "nope", "at")).rejects.toThrow("No entry nope to fork from.");
	}, 30_000);

	it("moves a deleted session's file and its file snapshots to the trash and forgets its flags", async () => {
		const { directory, trash, store } = setup();
		const session = writeSession(folder, "To delete");
		const snapshots = session.file.replace(/\.jsonl$/, ".snapshots");
		mkdirSync(snapshots);
		await directory.refresh();
		directory.setFlags(session.id, { pinned: true });
		await directory.delete(session.id);
		expect(trash.mock.calls.map(([path]) => path)).toEqual([session.file, snapshots]);
		expect(store.state.sessions[session.id]).toBeUndefined();
		expect(directory.snapshot().sessions.find(({ id }) => id === session.id)).toBeUndefined();
	});

	it("searches sessions by their messages and files by their path", async () => {
		const { directory, workspace } = setup();
		const session = writeSession(folder, "Write the release notes");
		await directory.refresh();
		const results = await directory.search("notes", null);
		expect(results.sessions).toEqual([expect.objectContaining({ id: session.id, archived: false })]);
		expect(results.files).toEqual([{ workspaceId: workspace.id, path: "notes.md" }]);
	});

	it("leaves an archived project's sessions and files out of the search until it is restored", async () => {
		const { directory, workspace, store } = setup();
		const session = writeSession(folder, "Write the release notes");
		await directory.refresh();
		expect((await directory.search("notes", null)).sessions.map(({ id }) => id)).toEqual([session.id]);
		setWorkspaceFlags(store, workspace.id, { archived: true });
		expect(await directory.search("notes", null)).toEqual({ sessions: [], files: [] });
		expect(await directory.search("notes", workspace.id)).toEqual({ sessions: [], files: [] });
		// The sidebar gets the project and its sessions still, marked, for Settings › Archived sessions.
		const snapshot = directory.snapshot();
		expect(snapshot.workspaces[0]?.archivedAt).toEqual(expect.any(Number));
		expect(snapshot.sessions.map(({ id }) => id)).toEqual([session.id]);
		setWorkspaceFlags(store, workspace.id, { archived: false });
		expect((await directory.search("notes", null)).files).toEqual([{ workspaceId: workspace.id, path: "notes.md" }]);
	});

	it("makes the default folder with the first session started there, and lists the session with it", async () => {
		const { directory, store, host } = setup();
		const target = join(root, "documents", "Diffra");
		const fallback = ensureDefaultWorkspace(store, () => target);
		expect(directory.snapshot().workspaces.find(({ id }) => id === fallback.id)).toMatchObject({
			folder: target,
			name: "Default",
			isDefault: true,
			missing: false,
		});
		// Listing and searching leave a folder alone that is not there yet.
		await directory.refresh();
		expect(await directory.search("notes", fallback.id)).toEqual({ sessions: [], files: [] });
		expect(existsSync(join(root, "documents"))).toBe(false);

		const id = await directory.create(fallback.id, { kind: "local" }, null, { tier: null, plan: false });
		expect(existsSync(target)).toBe(true);
		expect(host.list().find((open) => open.id === id)?.cwd).toBe(target);
		expect(directory.snapshot().sessions.find((session) => session.id === id)?.workspaceId).toBe(fallback.id);
	});

	it("keeps the sessions of an earlier default folder listed, and starts new ones in the new folder", async () => {
		const { directory, store, host } = setup();
		const [first, second] = [join(root, "first"), join(root, "second")];
		mkdirSync(first);
		const fallback = ensureDefaultWorkspace(store, () => first);
		const earlier = writeSession(first, "In the first folder");
		setDefaultFolder(store, second);
		await directory.refresh();
		expect(directory.snapshot().sessions.find((session) => session.id === earlier.id)).toMatchObject({
			workspaceId: fallback.id,
			cwd: first,
		});
		const id = await directory.create(fallback.id, { kind: "local" }, null, { tier: null, plan: false });
		expect(host.list().find((open) => open.id === id)?.cwd).toBe(second);
		expect(store.state.workspaces.find((workspace) => workspace.default)?.worktrees).toEqual([first]);
	});

	it("starts a session in a new worktree of a git workspace and lists the worktree's sessions with it", async () => {
		const { directory, workspace, store, host } = setup();
		const git = (...args: string[]) => execFileSync("git", args, { cwd: folder, stdio: "ignore" });
		git("init", "-b", "main");
		git("config", "user.email", "test@example.invalid");
		git("config", "user.name", "Test");
		git("add", "notes.md");
		git("commit", "-m", "first");
		const id = await directory.create(workspace.id, { kind: "new-worktree", name: "feature-x" }, null, {
			tier: null,
			plan: false,
		});
		const worktree = join(folder, ".diffra", "worktrees", "feature-x");
		expect(host.list().find((open) => open.id === id)?.cwd).toBe(worktree);
		expect(store.state.workspaces[0]?.worktrees).toEqual([worktree]);
	});

	it("previews an exported file: what the user and agent said, and the folder it came from", async () => {
		const file = join(root, "export.jsonl");
		const lines = [
			{ type: "session", id: "s1", cwd: "D:/old/project" },
			{ type: "message", message: { role: "system", content: "prompt" } },
			{ type: "message", message: { role: "user", content: "hi" } },
			{ type: "message", message: { role: "assistant", content: [] } },
			{ type: "model_change" },
		];
		writeFileSync(file, `${lines.map((line) => JSON.stringify(line)).join("\n")}\n`);
		expect(await previewImport(file)).toEqual({ file, messages: 2, cwd: "D:/old/project" });
		writeFileSync(file, "not json\n");
		await expect(previewImport(file)).rejects.toThrow("is not a session file");
	});
});
