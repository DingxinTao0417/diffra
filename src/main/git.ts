// Runs git in a workspace folder: the branch under the message box, its worktrees, and new worktrees
// for a session, including one on a pull request's branch; for Settings › Worktrees, the repository's worktrees with
// their changes, and removing one. Every call has a time limit.
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import type { WorkspaceGit } from "../shared/ipc.ts";
import type { WorktreeInfo } from "../shared/settings.ts";
import { samePath } from "./paths.ts";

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

/** A repository's root (null outside one) and its other worktrees, with their changed files. */
export interface Worktrees {
	root: string | null;
	worktrees: Array<Omit<WorktreeInfo, "sessionId">>;
}

/** The worktrees of the repository `folder` is in, besides the repository's own folder, with their changed files. */
export async function readWorktrees(folder: string): Promise<Worktrees> {
	let porcelain: string;
	try {
		porcelain = await git(folder, ["worktree", "list", "--porcelain"]);
	} catch {
		return { root: null, worktrees: [] };
	}
	// git lists the repository's own folder first; a worktree whose folder is gone waits for `git worktree prune`.
	const [main, ...others] = parseWorktrees(porcelain);
	const worktrees = await Promise.all(
		others
			.filter((worktree) => existsSync(worktree.path))
			.map(async ({ path, branch }) => ({ path, name: basename(path), branch, changes: await changedFiles(path) })),
	);
	return { root: main?.path ?? null, worktrees };
}

/** Removes a worktree of the repository `folder` is in; git refuses one with changes, and its branch stays. */
export async function removeWorktree(folder: string, path: string): Promise<void> {
	const same = samePath(path);
	const worktree = (await readWorktrees(folder)).worktrees.find((listed) => same(listed.path));
	if (!worktree) throw new Error(`${path} is not a worktree of this repository.`);
	await git(folder, ["worktree", "remove", worktree.path]);
}

async function changedFiles(path: string): Promise<number> {
	const status = await git(path, ["status", "--porcelain"]);
	return status === "" ? 0 : status.split("\n").length;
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

function git(cwd: string, args: string[]): Promise<string> {
	return new Promise((done, fail) => {
		execFile("git", args, { cwd, timeout: TIMEOUT_MS, windowsHide: true }, (error, stdout, stderr) => {
			if (error) fail(new Error(stderr.trim() || error.message));
			else done(stdout.trim());
		});
	});
}
