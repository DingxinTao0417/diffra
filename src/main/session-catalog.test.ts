import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fauxAssistantMessage } from "@diffra-ai/ai";
import { SessionManager } from "@diffra-ai/cli";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SessionCatalog } from "./session-catalog.ts";

let root: string;
let folder: string;

beforeEach(() => {
	root = mkdtempSync(join(tmpdir(), "diffra-catalog-"));
	folder = join(root, "project");
	mkdirSync(folder);
	// Session files go to a temporary agent folder, never the user's ~/.diffra.
	vi.stubEnv("DIFFRA_CODING_AGENT_DIR", join(root, "agent"));
});

afterEach(() => {
	vi.unstubAllEnvs();
	rmSync(root, { recursive: true, force: true });
});

/** Writes a session file with one exchange, the way a CLI or desktop run leaves it. */
function writeSession(cwd: string, prompt: string, reply: string, name?: string): string {
	const manager = SessionManager.create(cwd);
	manager.appendMessage({ role: "user", content: prompt, timestamp: Date.now() });
	manager.appendMessage(fauxAssistantMessage(reply));
	if (name) manager.appendSessionInfo(name);
	return manager.getSessionId();
}

describe("SessionCatalog", () => {
	it("lists the session files of each location with their workspace, title and message count", async () => {
		const first = writeSession(folder, "Fix the build\nmore detail", "Done.");
		const named = writeSession(folder, "anything", "ok", "Release notes");
		const catalog = new SessionCatalog();
		await catalog.refresh([{ workspaceId: "w1", cwd: folder }]);
		expect(catalog.get(first)).toMatchObject({
			workspaceId: "w1",
			cwd: folder,
			title: "Fix the build",
			messageCount: 2,
		});
		expect(catalog.get(named)?.title).toBe("Release notes");
		expect(catalog.list()).toHaveLength(2);
	});

	it("finds sessions by title, then by message text with the words around the match", async () => {
		const byTitle = writeSession(folder, "sandbox helper hash", "pinned");
		const byText = writeSession(folder, "Fix Git Bash detection", "The sandbox helper path was wrong.");
		writeSession(folder, "unrelated", "nothing here");
		const catalog = new SessionCatalog();
		const matches = await catalog.search("SANDBOX helper", [{ workspaceId: "w1", cwd: folder }], 10);
		expect(matches.map(({ entry }) => entry.id).sort()).toEqual([byTitle, byText].sort());
		expect(matches.find(({ entry }) => entry.id === byTitle)?.excerpt).toBeNull();
		expect(matches.find(({ entry }) => entry.id === byText)?.excerpt).toContain("sandbox helper path");
	});

	it("searches the locations asked for, also right after a search of others", async () => {
		const other = join(root, "other");
		mkdirSync(other);
		const here = writeSession(folder, "sandbox helper hash", "pinned");
		const there = writeSession(other, "sandbox helper path", "fixed");
		const catalog = new SessionCatalog();
		const both = [
			{ workspaceId: "w1", cwd: folder },
			{ workspaceId: "w2", cwd: other },
		];
		const ids = async (locations: typeof both) =>
			(await catalog.search("sandbox", locations, 10)).map(({ entry }) => entry.id).sort();
		expect(await ids(both)).toEqual([here, there].sort());
		expect(await ids(both.slice(0, 1))).toEqual([here]);
		expect(await ids(both.slice(1))).toEqual([there]);
	});

	it("forgets a deleted session and skips refreshes that are recent enough", async () => {
		const id = writeSession(folder, "one", "two");
		const catalog = new SessionCatalog();
		const locations = [{ workspaceId: "w1", cwd: folder }];
		await catalog.refresh(locations);
		catalog.forget(id);
		expect(catalog.get(id)).toBeUndefined();
		expect(catalog.refreshIfOlder(locations, 60_000)).toBeUndefined();
		await catalog.refreshIfOlder(locations, 0);
		expect(catalog.get(id)).toBeDefined();
	});
});
