// Runs git in a workspace folder: the branch under the message box, its worktrees, and new worktrees
// for a session, including one on a pull request's branch. Every call has a time limit.
import { execFile } from "node:child_process";
import { existsSync, realpathSync } from "node:fs";
import { join, resolve } from "node:path";
import type { WorkspaceGit } from "../shared/ipc.ts";

const TIMEOUT_MS = 60_000;

/** The folder's branch (the short commit when detached) and its other worktrees; no branch outside a repository. */
export async function readWorkspaceGit(folder: string): Promise<WorkspaceGit> {
	let branch: string;
	try {
		branch = await git(folder, ["rev-parse", "--abbrev-ref", "HEAD"]);
	} catch {
		return { branch: null, worktrees: [] };
	}
	if (branch === "HEAD") branch = await git(folder, ["rev-parse", "--short", "HEAD"]);
	const own = samePath(folder);
	const worktrees = parseWorktrees(await git(folder, ["worktree", "list", "--porcelain"])).filter(
		(worktree) => !own(worktree.path),
	);
	return { branch, worktrees };
}

/** Creates `.diffra/worktrees/<name>` on a new branch `<name>` from the folder's HEAD and returns its path. */
export async function addWorktree(folder: string, name: string): Promise<string> {
	const path = join(folder, ".diffra", "worktrees", name);
	if (existsSync(path)) throw new Error(`${path} already exists.`);
	await git(folder, ["worktree", "add", "-b", name, path]);
	return path;
}

/**
 * Fetches a pull request's head from `origin` into a worktree on branch `pr-<number>` and returns its path;
 * a worktree made for the same pull request before is reused.
 */
export async function checkoutPullRequest(folder: string, ref: string): Promise<string> {
	const number = pullRequestNumber(ref);
	const path = join(folder, ".diffra", "worktrees", `pr-${number}`);
	if (existsSync(path)) return path;
	await git(folder, ["fetch", "origin", `pull/${number}/head`]);
	await git(folder, ["worktree", "add", "-B", `pr-${number}`, path, "FETCH_HEAD"]);
	return path;
}

// Trust boundary: the reference is typed by the user.
function pullRequestNumber(ref: string): number {
	const match = /^#?(\d+)$/.exec(ref.trim()) ?? /\/pull\/(\d+)(?:[/?#]|$)/.exec(ref.trim());
	if (!match?.[1]) throw new Error(`"${ref}" is not a pull request number or URL.`);
	return Number(match[1]);
}

function parseWorktrees(porcelain: string): WorkspaceGit["worktrees"] {
	const worktrees: WorkspaceGit["worktrees"] = [];
	for (const block of porcelain.split(/\r?\n\r?\n/)) {
		const lines = block.split(/\r?\n/);
		const path = lines.find((line) => line.startsWith("worktree "))?.slice("worktree ".length);
		if (!path) continue;
		const branch = lines.find((line) => line.startsWith("branch "))?.slice("branch refs/heads/".length) ?? null;
		worktrees.push({ path: resolve(path), branch });
	}
	return worktrees;
}

// git prints real paths (links resolved) with forward slashes on Windows, where paths compare without case.
function samePath(folder: string): (path: string) => boolean {
	const normalize = (path: string) => {
		const real = realPath(resolve(path));
		return process.platform === "win32" ? real.toLowerCase() : real;
	};
	const own = normalize(folder);
	return (path) => normalize(path) === own;
}

function realPath(path: string): string {
	try {
		return realpathSync.native(path);
	} catch {
		return path;
	}
}

function git(cwd: string, args: string[]): Promise<string> {
	return new Promise((done, fail) => {
		execFile("git", args, { cwd, timeout: TIMEOUT_MS, windowsHide: true }, (error, stdout, stderr) => {
			if (error) fail(new Error(stderr.trim() || error.message));
			else done(stdout.trim());
		});
	});
}
