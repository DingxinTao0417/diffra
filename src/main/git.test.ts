import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
	addWorktree,
	checkoutPullRequest,
	createBranch,
	readWorkspaceGit,
	readWorktrees,
	removeWorktree,
	switchBranch,
} from "./git.ts";

let root: string;
let repo: string;

beforeEach(() => {
	root = mkdtempSync(join(tmpdir(), "diffra-git-"));
	repo = join(root, "repo");
	mkdirSync(repo);
	const git = (...args: string[]) => execFileSync("git", args, { cwd: repo, stdio: "ignore" });
	git("init", "-b", "main");
	git("config", "user.email", "test@example.invalid");
	git("config", "user.name", "Test");
	writeFileSync(join(repo, "a.txt"), "a");
	git("add", "a.txt");
	git("commit", "-m", "first");
});

afterEach(() => {
	rmSync(root, { recursive: true, force: true });
});

describe("git", () => {
	it("reads the branch, and nothing outside a repository", async () => {
		expect(await readWorkspaceGit(repo)).toEqual({ branch: "main", branches: ["main"], worktrees: [] });
		const plain = join(root, "plain");
		mkdirSync(plain);
		expect(await readWorkspaceGit(plain)).toEqual({ branch: null, branches: [], worktrees: [] });
	});

	it("makes a branch and switches between local branches", async () => {
		await createBranch(repo, "feature/y");
		expect(await readWorkspaceGit(repo)).toMatchObject({ branch: "feature/y", branches: ["feature/y", "main"] });
		await switchBranch(repo, "main");
		expect((await readWorkspaceGit(repo)).branch).toBe("main");
		await expect(switchBranch(repo, "missing")).rejects.toThrow();
		await expect(createBranch(repo, "main")).rejects.toThrow();
	});

	it("adds a worktree on a new branch under .diffra/worktrees and lists it", async () => {
		const path = await addWorktree(repo, "feature-x");
		expect(path).toBe(join(repo, ".diffra", "worktrees", "feature-x"));
		// git lists the real path; the temp folder may sit behind a link.
		expect((await readWorkspaceGit(repo)).worktrees).toEqual([
			{ path: realpathSync.native(path), branch: "feature-x" },
		]);
		await expect(addWorktree(repo, "feature-x")).rejects.toThrow("already exists");
	});

	it("refuses a pull request reference that is not a number or a pull request URL", async () => {
		await expect(checkoutPullRequest(repo, "main")).rejects.toThrow("not a pull request number or URL");
		// Without an origin remote the fetch fails, with git's message.
		await expect(checkoutPullRequest(repo, "https://github.com/o/r/pull/12")).rejects.toThrow(/origin/);
	});
});

describe("worktrees in Settings", () => {
	it("lists the repository's worktrees besides its own folder, from any of them, with their changed files", async () => {
		const path = await addWorktree(repo, "feature-x");
		writeFileSync(join(path, "a.txt"), "changed");
		writeFileSync(join(path, "new.txt"), "new");
		const list = await readWorktrees(repo);
		expect(realpathSync(list.root ?? "")).toBe(realpathSync(repo));
		expect(list.worktrees).toEqual([
			{ path: realpathSync(path), name: "feature-x", branch: "feature-x", changes: 2 },
		]);
		expect((await readWorktrees(path)).worktrees.map(({ name }) => name)).toEqual(["feature-x"]);
		const plain = join(root, "plain");
		mkdirSync(plain);
		expect(await readWorktrees(plain)).toEqual({ root: null, worktrees: [] });
	});

	it("removes a clean worktree and keeps its branch; git refuses one with changes", async () => {
		const clean = await addWorktree(repo, "clean");
		const dirty = await addWorktree(repo, "dirty");
		writeFileSync(join(dirty, "a.txt"), "changed");
		await expect(removeWorktree(repo, dirty)).rejects.toThrow();
		await removeWorktree(repo, clean);
		expect((await readWorktrees(repo)).worktrees.map(({ name }) => name)).toEqual(["dirty"]);
		expect(execFileSync("git", ["branch", "--list", "clean"], { cwd: repo, encoding: "utf8" })).toContain("clean");
		await expect(removeWorktree(repo, join(root, "elsewhere"))).rejects.toThrow("not a worktree");
	});
});
