import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { addWorktree, checkoutPullRequest, readWorkspaceGit } from "./git.ts";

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
		expect(await readWorkspaceGit(repo)).toEqual({ branch: "main", worktrees: [] });
		const plain = join(root, "plain");
		mkdirSync(plain);
		expect(await readWorkspaceGit(plain)).toEqual({ branch: null, worktrees: [] });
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
