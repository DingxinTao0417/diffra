// What the Changes pane shows of the repository a session works in: the scopes it compares, the changed files
// and their hunks, where the repository stands (branch, where a push goes, conflicts), what a commit, a push or
// a pull request did or why it failed, the branch's pull request with its checks, and the review comments the
// user leaves on lines (and on designs' elements) before sending them to Diffra as one message.
import type { Viewport } from "./design.ts";
import type { ImageRef } from "./session.ts";

/** What the pane compares; `commit` is one commit by its full hash. */
export type ChangeScope =
	| { kind: "last-turn" }
	| { kind: "uncommitted" }
	| { kind: "unstaged" }
	| { kind: "staged" }
	| { kind: "branch" }
	| { kind: "commit"; sha: string };

/** Whether a scope shows the working tree, whose files can be staged and reverted, rather than commits. */
export function inWorkingTree(scope: ChangeScope): boolean {
	return scope.kind !== "branch" && scope.kind !== "commit";
}

export type FileStatus = "modified" | "added" | "deleted" | "untracked" | "conflicted";

/** A changed file of a scope; paths are relative to the repository's root, with forward slashes. */
export interface ChangedFile {
	path: string;
	status: FileStatus;
	/** How much of the file's change is staged; null in the scopes that show commits. */
	staged: "none" | "partly" | "all" | null;
	additions: number;
	deletions: number;
	binary: boolean;
}

/** Where the repository stands, for the pane's header, the scope menu and the commit dialog. */
export interface RepoSummary {
	root: string;
	/** Null when HEAD is detached. */
	branch: string | null;
	/** The short hash of HEAD; null before the first commit. */
	head: string | null;
	/** Where a push goes (`origin/feature`): the upstream, or the remote a first push sets it to; null without one. */
	pushTo: string | null;
	/** Commits the upstream does not have yet; null without an upstream (none of them was pushed). */
	ahead: number | null;
	/** The branch "Branch vs main" compares with, such as `main` or `origin/main`; null when none is known. */
	defaultBranch: string | null;
	/** A merge, rebase, cherry-pick or revert that stopped, waiting for the user. */
	operation: "merge" | "rebase" | "cherry-pick" | "revert" | null;
	/** Files per scope; `branch` is null on the default branch itself or when no default branch is known. */
	counts: {
		lastTurn: number;
		uncommitted: number;
		unstaged: number;
		staged: number;
		branch: number | null;
		conflicted: number;
	};
}

/** A scope's files, or why there are none: git is not installed, or the folder is not in a repository. */
export type ChangesRead =
	| { kind: "no-git" }
	| { kind: "not-repo" }
	| { kind: "repo"; repo: RepoSummary; files: ChangedFile[]; more: number }
	/** No repository: the files the session's turns changed, from Diffra's own record of them (see turn-diff.ts). */
	| { kind: "turns"; files: ChangedFile[] };

/** A line of a hunk with its numbers in the old and the new file (null where it has none). */
export interface HunkLine {
	kind: "add" | "del" | "ctx";
	old: number | null;
	new: number | null;
	text: string;
}

/** One hunk of a file's diff; `id` names it by its content, so an action never hits a hunk that changed. */
export interface DiffHunk {
	id: string;
	/** The `@@ -16,7 +16,11 @@ function` line. */
	header: string;
	lines: HunkLine[];
}

/** A file's diff in a scope; `hidden` counts the lines left out of a long one. */
export type FileDiff =
	| { kind: "text"; hunks: DiffHunk[]; hidden: number }
	| { kind: "binary" }
	| { kind: "large"; additions: number; deletions: number }
	| { kind: "conflicted" }
	/** A recorded comparison whose snapshots cannot be read. */
	| { kind: "unavailable" }
	/** The file no longer differs in this scope. */
	| { kind: "none" };

/** A commit for "One commit…". `at` is in milliseconds since the epoch. */
export interface CommitSummary {
	sha: string;
	short: string;
	subject: string;
	author: string;
	at: number;
}

/**
 * Why a commit, a push or a pull request failed, as the pane explains it. `output` is what git or gh printed,
 * for "Copy the git error" and "Ask Diffra to fix".
 */
export type GitFailure =
	| { kind: "no-git" }
	| { kind: "not-repo" }
	| { kind: "identity"; output: string }
	| { kind: "nothing-to-commit" }
	| { kind: "conflicts"; count: number }
	| { kind: "hook"; output: string }
	| { kind: "detached" }
	| { kind: "no-remote" }
	| { kind: "rejected"; output: string }
	| { kind: "no-gh" }
	| { kind: "gh-signed-out"; output: string }
	| { kind: "failed"; output: string };

/** What a git or gh action did, or why it failed. */
export type GitOutcome<T> = { kind: "done"; value: T } | { kind: "failed"; failure: GitFailure };

/** A commit just made. */
export interface CommitMade {
	short: string;
	subject: string;
}

/** A check of a pull request, as GitHub reports it. */
export interface PullRequestCheck {
	name: string;
	state: "pending" | "passed" | "failed" | "skipped";
	/** What the check says about itself, when it says something (commit statuses do, check runs do not). */
	description: string | null;
	url: string | null;
}

/** The pull request of the session's branch. */
export interface PullRequest {
	number: number;
	title: string;
	url: string;
	state: "open" | "merged" | "closed";
	draft: boolean;
	approvals: number;
	checks: PullRequestCheck[];
}

/** How `gh pr merge` merges a pull request. */
export const MERGE_METHODS = ["squash", "merge", "rebase"] as const;
export type MergeMethod = (typeof MERGE_METHODS)[number];

/**
 * A comment the user left for Diffra: on lines of a diff, or on an element of a design (design §8, Designs).
 *
 * On a diff, `side` says whether the lines are numbered in the new file (added and unchanged lines) or the old one
 * (removed lines), and `code` is what the lines said. On a design, `board` is the artboard the element was picked
 * in, `selector` and `html` (cut to 2,000 characters) name the element, and `images` are the ImageStore ids of the
 * images the user added (at most 4).
 */
export type ReviewComment =
	| {
			kind: "diff";
			id: string;
			path: string;
			side: "old" | "new";
			start: number;
			end: number;
			text: string;
			code: string[];
			sent: boolean;
	  }
	| {
			kind: "design";
			id: string;
			design: string;
			board: { kind: "viewport"; viewport: Viewport } | { kind: "slide"; slide: number };
			selector: string;
			html: string;
			text: string;
			images: ImageRef[];
			sent: boolean;
	  };

/** A comment on lines of a diff. */
export type DiffComment = Extract<ReviewComment, { kind: "diff" }>;

/** The most images one design comment carries. */
export const COMMENT_IMAGE_LIMIT = 4;
