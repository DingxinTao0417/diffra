import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { needsOnboarding, recentFolders } from "./onboarding.ts";

let root: string;

beforeEach(() => {
	root = mkdtempSync(join(tmpdir(), "diffra-onboarding-"));
});

afterEach(() => {
	rmSync(root, { recursive: true, force: true });
});

// A session file as the CLI writes it: its header first, naming the folder it ran in.
function session(folder: string, name: string, cwd: string, changed: number): void {
	mkdirSync(folder, { recursive: true });
	writeFileSync(
		join(folder, name),
		`${JSON.stringify({ type: "session", version: 3, id: name, timestamp: "2026-11-22T10:00:00Z", cwd })}\n{"type":"message"}\n`,
	);
	utimesSync(folder, changed, changed);
}

describe("needsOnboarding", () => {
	it("shows the setup without settings.json or without a provider, until it was finished once", () => {
		const agent = join(root, "agent");
		mkdirSync(agent);
		expect(needsOnboarding(agent, true, false)).toBe(true);
		writeFileSync(join(agent, "settings.json"), "{}");
		expect(needsOnboarding(agent, false, false)).toBe(true);
		expect(needsOnboarding(agent, true, false)).toBe(false);
		expect(needsOnboarding(agent, false, true)).toBe(false);
	});
});

describe("recentFolders", () => {
	it("lists the folders of the latest sessions, newest first, each once, only those that exist", () => {
		const sessions = join(root, "sessions");
		const app = join(root, "app");
		const notes = join(root, "notes");
		mkdirSync(app);
		mkdirSync(notes);
		session(join(sessions, "--app--"), "2026-11-20_a.jsonl", app, 1000);
		session(join(sessions, "--app--"), "2026-11-22_b.jsonl", app, 3000);
		session(join(sessions, "--notes--"), "2026-11-21_c.jsonl", notes, 2000);
		session(join(sessions, "--gone--"), "2026-11-23_d.jsonl", join(root, "gone"), 4000);
		// The same folder written another way (worktree sessions, a moved sessionDir) is listed once.
		session(join(sessions, "--app-again--"), "2026-11-19_e.jsonl", join(root, ".", "app"), 500);
		expect(recentFolders(sessions, 5)).toEqual([app, notes]);
		expect(recentFolders(sessions, 1)).toEqual([app]);
	});

	it("reads sessions kept in one folder (`sessionDir`), and skips files without a header", () => {
		const sessions = join(root, "moved");
		const project = join(root, "project");
		mkdirSync(project);
		session(sessions, "2026-11-22_a.jsonl", project, 1000);
		writeFileSync(join(sessions, "2026-11-23_broken.jsonl"), "not json\n");
		mkdirSync(join(sessions, "--empty--"));
		expect(recentFolders(sessions, 5)).toEqual([]);
		session(sessions, "2026-11-24_b.jsonl", project, 2000);
		expect(recentFolders(sessions, 5)).toEqual([project]);
	});

	it("finds nothing where there is no sessions folder", () => {
		expect(recentFolders(join(root, "missing"), 5)).toEqual([]);
	});
});
