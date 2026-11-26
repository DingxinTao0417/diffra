// The git side of the Changes pane (and of the Files pane's statuses), for the repository a session works in: the
// files and hunks of each scope
// (the last turn, uncommitted, unstaged, staged, the branch against the default branch, one commit), staging,
// unstaging and reverting a file or a hunk, committing (with the unstaged changes when asked), pushing, and the
// setup the error states offer (the author's name and email, a remote, a new repository). It runs git through
// the app's tool runner. Paths are relative to the repository's root; a hunk is named by its content, and every
// action reads the diff again and applies git's own hunk, never one a window sends. What git does not say about the
// files (a new file's text, removing one, the state of a merge) it reads through GitFiles: this machine's, or a
// remote session's machine (machine-tools.ts), with that machine's path rules.
import { existsSync, realpathSync } from "node:fs";
import { open, readFile, rm, stat } from "node:fs/promises";
import path, { type PlatformPath } from "node:path";
import type {
	ChangedFile,
	ChangeScope,
	ChangesRead,
	CommitMade,
	CommitSummary,
	FileDiff,
	FileStatus,
	GitFailure,
	GitOutcome,
	RepoSummary,
} from "../shared/changes.ts";
import type { ComparisonView } from "../shared/files.ts";
import {
	addedHunk,
	hunkId,
	hunkPatch,
	type LineCounts,
	parseNameStatus,
	parseNumstat,
	parsePatch,
	parseStatus,
	type RawHunk,
	type StatusEntry,
	showHunks,
} from "./git-output.ts";
import type { ToolResult, ToolRunner } from "./tool-runner.ts";

/** The repository a folder is in, or why there is none. */
type Found = { kind: "no-git" } | { kind: "not-repo" } | { kind: "repo"; root: string; gitDir: string };

/** What git says about the files under a folder, for the Files pane's tree; paths are relative to that folder. */
export interface TreeStatus {
	/** Changed files, with their status as Uncommitted shows it. */
	changed: Map<string, FileStatus>;
	/** Paths git ignores; folders end in `/`, and git does not list what is inside them. */
	ignored: Set<string>;
}

/** The files of the machine a repository is on, for what git does not say about them. */
export interface GitFiles {
	/** The machine's path rules: this machine's, or POSIX on a remote one. */
	path: PlatformPath;
	exists(path: string): Promise<boolean>;
	/** A file's size, or null when the path is no file. */
	size(path: string): Promise<number | null>;
	/** A file's first `bytes` bytes, or the whole file without them. */
	read(path: string, bytes?: number): Promise<Buffer>;
	/** Removes a file; one that is gone already is no error. */
	remove(path: string): Promise<void>;
	/** The path with links resolved, or the path itself when it cannot be resolved. */
	realPath(path: string): Promise<string>;
}

/** This machine's files. */
export const localGitFiles: GitFiles = {
	path,
	exists: async (file) => existsSync(file),
	size: async (file) => {
		const info = await stat(file).catch(() => undefined);
		return info?.isFile() ? info.size : null;
	},
	read: async (file, bytes) => {
		if (bytes === undefined) return readFile(file);
		const handle = await open(file, "r");
		try {
			const buffer = Buffer.alloc(bytes);
			const { bytesRead } = await handle.read(buffer, 0, bytes, 0);
			return buffer.subarray(0, bytesRead);
		} finally {
			await handle.close();
		}
	},
	remove: (file) => rm(file, { force: true }),
	// Native, as git resolves the root: on Windows the long name of an 8.3 temporary folder.
	realPath: async (file) => {
		try {
			return realpathSync.native(file);
		} catch {
			return file;
		}
	},
};

/** What a commit message is drafted from: the change's summary and diff, and the latest commit subjects. */
export interface ChangeForMessage {
	stat: string;
	diff: string;
	recent: string[];
}

// The pane lists this many files of a scope and says how many more there are.
const MAX_FILES = 1000;
// A file's diff shows this many lines in whole hunks; past this many changed lines it is not read at all.
const MAX_DIFF_LINES = 2000;
const MAX_CHANGED_LINES = 20_000;
// New files are read for their line counts and diff up to this size; bigger ones count as binary.
const MAX_NEW_FILE_BYTES = 1024 * 1024;
// git calls binary what has a NUL byte in its first 8000 bytes.
const BINARY_PROBE_BYTES = 8000;
// A commit message is drafted from at most this much of the diff.
const MAX_MESSAGE_DIFF_CHARS = 20_000;
// Pushing can take a while on a slow network, and a commit's hooks may run a project's checks.
const PUSH_TIMEOUT_MS = 180_000;
const COMMIT_TIMEOUT_MS = 600_000;
// Revert and stage commands take paths in batches, well under Windows' command-line limit.
const PATH_BATCH = 100;

const DIFF = [
	"diff",
	"--no-color",
	"--no-ext-diff",
	"--no-textconv",
	"--no-renames",
	"--src-prefix=a/",
	"--dst-prefix=b/",
];
const STATUS = ["status", "--porcelain=v2", "-z", "--branch", "--untracked-files=all", "--no-renames"];
// Ignored folders are listed once, not file by file ("matching"), so node_modules costs one line.
const TREE_STATUS = ["status", "--porcelain=v2", "-z", "--untracked-files=all", "--no-renames", "--ignored=matching"];
const STALE = "The file changed since the diff was shown; it is shown again now.";

/** git for the Changes pane. */
export class GitService {
	private readonly run: ToolRunner;
	private readonly files: GitFiles;
	// Changes to one repository go one at a time: each takes git's index lock.
	private readonly queues = new Map<string, Promise<unknown>>();

	constructor(run: ToolRunner, files: GitFiles = localGitFiles) {
		this.run = run;
		this.files = files;
	}

	/** A scope's files and where the repository stands; `lastTurn` are the absolute paths the last turn changed. */
	async read(cwd: string, scope: ChangeScope, lastTurn: string[]): Promise<ChangesRead> {
		const found = await this.find(cwd);
		if (found.kind !== "repo") return found;
		const { root, gitDir } = found;
		const [status, remotes] = await Promise.all([this.status(root), this.remotes(root)]);
		const { branch, entries } = status;
		const turn = await this.repoPaths(root, lastTurn);
		const defaultRef = await this.defaultBranch(root);
		const defaultName = defaultRef?.replace(/^origin\//, "") ?? null;
		const onDefault = defaultName !== null && branch.head === defaultName;
		const mergeBase = defaultRef && branch.oid && !onDefault ? await this.mergeBase(root, defaultRef) : null;
		const branchFiles = mergeBase
			? parseNameStatus(await this.git(root, [...DIFF, "--name-status", "-z", mergeBase, "HEAD"]))
			: null;
		const remote = remotes.includes("origin") ? "origin" : (remotes[0] ?? null);
		const repo: RepoSummary = {
			root,
			branch: branch.head,
			head: branch.oid?.slice(0, 7) ?? null,
			pushTo: branch.upstream ?? (remote && branch.head ? `${remote}/${branch.head}` : null),
			ahead: branch.ahead,
			defaultBranch: defaultName,
			operation: await this.operation(gitDir),
			counts: {
				lastTurn: entries.filter((entry) => turn.has(entry.path)).length,
				uncommitted: entries.length,
				unstaged: entries.filter((entry) => inScope(entry, { kind: "unstaged" }, turn)).length,
				staged: entries.filter((entry) => inScope(entry, { kind: "staged" }, turn)).length,
				branch: branchFiles?.length ?? null,
				conflicted: entries.filter((entry) => entry.kind === "conflicted").length,
			},
		};
		const files =
			scope.kind === "branch" || scope.kind === "commit"
				? await this.committedFiles(root, scope, mergeBase)
				: await this.workingFiles(root, scope, entries, turn, branch.oid !== null);
		return { kind: "repo", repo, files: files.slice(0, MAX_FILES), more: Math.max(0, files.length - MAX_FILES) };
	}

	/** One file's diff in a scope. */
	async diff(cwd: string, scope: ChangeScope, path: string): Promise<FileDiff> {
		const root = await this.root(cwd);
		if (scope.kind === "branch" || scope.kind === "commit") {
			const range = scope.kind === "branch" ? await this.branchRange(root) : await this.commitRange(root, scope.sha);
			return range ? this.textDiff(root, range, path) : { kind: "none" };
		}
		const entry = await this.entry(root, path);
		if (!entry || (scope.kind !== "uncommitted" && scope.kind !== "last-turn" && !inScope(entry, scope, new Set()))) {
			return { kind: "none" };
		}
		if (entry.kind === "conflicted") return { kind: "conflicted" };
		if (entry.kind === "untracked") return this.newFileDiff(root, path);
		if (scope.kind === "unstaged") return this.textDiff(root, [], path);
		const base = await this.base(root);
		return this.textDiff(root, scope.kind === "staged" ? ["--cached", base] : [base], path);
	}

	/** Maps a repository path to a session-folder path, even when the file was deleted. */
	async comparisonPath(cwd: string, path: string): Promise<string | null> {
		const root = await this.root(cwd);
		const { path: paths, realPath } = this.files;
		const full = this.inside(root, path);
		const relative = paths.relative(await realPath(cwd), full);
		return relative && relative !== ".." && !relative.startsWith(`..${paths.sep}`) && !paths.isAbsolute(relative)
			? relative.split(paths.sep).join("/")
			: null;
	}

	/** Maps a checked session-folder path back to the Git namespace. */
	async comparisonRepoPath(cwd: string, path: string): Promise<string> {
		const root = await this.root(cwd);
		const { path: paths, realPath } = this.files;
		const folder = await realPath(cwd);
		const full = this.inside(folder, path);
		return paths.relative(root, this.inside(root, full)).split(paths.sep).join("/");
	}

	/** The editor's comparison and the current Git status used to choose hunk actions. */
	async comparison(cwd: string, scope: ChangeScope, path: string): Promise<ComparisonView> {
		const root = await this.root(cwd);
		this.inside(root, path);
		const diff = await this.diff(cwd, scope, path);
		const working = scope.kind !== "commit" && scope.kind !== "branch";
		const entry = working ? await this.entry(root, path) : undefined;
		const defaultBranch =
			scope.kind === "branch" ? (await this.defaultBranch(root))?.replace(/^origin\//, "") : undefined;
		return {
			diff,
			defaultBranch,
			file: {
				path,
				status: entry ? fileStatus(entry, scope) : "modified",
				staged: !working
					? null
					: entry?.kind !== "tracked" || entry.index === "."
						? "none"
						: entry.worktree === "."
							? "all"
							: "partly",
				additions: 0,
				deletions: 0,
				binary: diff.kind === "binary",
			},
		};
	}

	/** Stages a file, or one hunk of its unstaged change. */
	stage(cwd: string, path: string, hunk: string | null): Promise<void> {
		return this.change(cwd, async (root) => {
			const entry = await this.requireEntry(root, path);
			if (hunk === null || entry.kind !== "tracked") {
				await this.git(root, ["add", "--", path]);
				return;
			}
			await this.apply(root, await this.findHunk(root, [], path, hunk), ["--cached"]);
		});
	}

	/** Unstages a file, or one hunk of its staged change. */
	unstage(cwd: string, path: string, hunk: string | null): Promise<void> {
		return this.change(cwd, async (root) => {
			await this.requireEntry(root, path);
			const base = await this.base(root);
			if (hunk !== null) {
				await this.apply(root, await this.findHunk(root, ["--cached", base], path, hunk), ["--cached", "-R"]);
			} else if (base === "HEAD") {
				await this.git(root, ["restore", "--staged", "--", path]);
			} else {
				await this.git(root, ["rm", "--cached", "-q", "--", path]);
			}
		});
	}

	/**
	 * Throws away a file's change, or one hunk of it: under Unstaged what is not staged, elsewhere the staged and
	 * unstaged change both. A new file the repository does not track is deleted.
	 */
	revert(cwd: string, scope: ChangeScope, path: string, hunk: string | null): Promise<void> {
		return this.change(cwd, async (root) => {
			const entry = await this.requireEntry(root, path);
			if (entry.kind === "conflicted") throw new Error(`${path} has conflicts; resolve them before reverting it.`);
			if (entry.kind === "untracked") {
				await this.files.remove(this.inside(root, path));
				return;
			}
			if (hunk === null) {
				await this.revertFiles(root, scope, [entry]);
				return;
			}
			if (scope.kind === "unstaged" || entry.index === ".") {
				await this.apply(root, await this.findHunk(root, [], path, hunk), ["-R"]);
			} else if (entry.worktree === ".") {
				const base = await this.base(root);
				await this.apply(root, await this.findHunk(root, ["--cached", base], path, hunk), ["-R", "--index"]);
			} else {
				throw new Error(`${path} is partly staged: revert its hunks under Unstaged, or the whole file.`);
			}
		});
	}

	/** Stages every change of a working-tree scope, new files included; `lastTurn` are the files of Last turn. */
	stageAll(cwd: string, scope: ChangeScope, lastTurn: string[]): Promise<void> {
		return this.change(cwd, async (root) => {
			if (scope.kind !== "last-turn") {
				await this.git(root, ["add", "-A"]);
				return;
			}
			const turn = await this.repoPaths(root, lastTurn);
			const entries = (await this.status(root)).entries.filter((entry) => turn.has(entry.path));
			await this.batched(
				root,
				["add", "--"],
				entries.map((entry) => entry.path),
			);
		});
	}

	/** Unstages everything. */
	unstageAll(cwd: string): Promise<void> {
		return this.change(cwd, async (root) => {
			if ((await this.base(root)) === "HEAD") await this.git(root, ["restore", "--staged", "--", "."]);
			else await this.git(root, ["rm", "-r", "--cached", "-q", "--", "."]);
		});
	}

	/** Throws away every change of a working-tree scope; `lastTurn` are the files of Last turn. */
	revertAll(cwd: string, scope: ChangeScope, lastTurn: string[]): Promise<void> {
		return this.change(cwd, async (root) => {
			const turn = await this.repoPaths(root, lastTurn);
			const entries = (await this.status(root)).entries.filter((entry) => inScope(entry, scope, turn));
			const tracked = entries.filter((entry) => entry.kind === "tracked");
			await this.revertFiles(root, scope, tracked);
			for (const entry of entries) {
				if (entry.kind === "untracked") await this.files.remove(this.inside(root, entry.path));
			}
		});
	}

	/** The latest commits of the branch, newest first, for "One commit…". */
	async commits(cwd: string): Promise<CommitSummary[]> {
		const root = await this.root(cwd);
		if ((await this.base(root)) !== "HEAD") return [];
		const output = await this.git(root, ["log", "-n", "50", "--format=%H%x1f%h%x1f%s%x1f%an%x1f%at%x1e"]);
		return output
			.split("\x1e")
			.map((record) => record.trim().split("\x1f"))
			.filter((fields) => fields.length === 5)
			.map(([sha = "", short = "", subject = "", author = "", at = "0"]) => ({
				sha,
				short,
				subject,
				author,
				at: Number(at) * 1000,
			}));
	}

	/** What a commit would contain, for drafting its message: the staged change, with the unstaged one when asked. */
	async changeForMessage(cwd: string, includeUnstaged: boolean): Promise<ChangeForMessage> {
		const root = await this.root(cwd);
		const base = await this.base(root);
		const against = includeUnstaged ? [base] : ["--cached", base];
		const [stat, diff, untracked, recent] = await Promise.all([
			this.git(root, [...DIFF, "--stat", ...against]),
			this.git(root, [...DIFF, ...against]),
			includeUnstaged ? this.untrackedDiff(root) : Promise.resolve(""),
			base === "HEAD" ? this.git(root, ["log", "-n", "10", "--format=%s"]) : Promise.resolve(""),
		]);
		const whole = `${diff}${untracked}`;
		return {
			stat: stat.trim(),
			diff: whole.length > MAX_MESSAGE_DIFF_CHARS ? `${whole.slice(0, MAX_MESSAGE_DIFF_CHARS)}\n[truncated]` : whole,
			recent: recent.split("\n").filter((line) => line.trim() !== ""),
		};
	}

	/** Commits what is staged, after staging every other change when `includeUnstaged`. */
	async commit(cwd: string, message: string, includeUnstaged: boolean): Promise<GitOutcome<CommitMade>> {
		const found = await this.find(cwd);
		if (found.kind !== "repo") return failed(found);
		const root = found.root;
		return this.queued(root, async (): Promise<GitOutcome<CommitMade>> => {
			const before = (await this.status(root)).entries;
			const conflicted = before.filter((entry) => entry.kind === "conflicted").length;
			if (conflicted > 0) return failed({ kind: "conflicts", count: conflicted });
			const ident = await this.exec(root, ["var", "GIT_COMMITTER_IDENT"]);
			if (ident.kind === "failed") return failed({ kind: "identity", output: printed(ident) });
			if (includeUnstaged) await this.git(root, ["add", "-A"]);
			const entries = includeUnstaged ? (await this.status(root)).entries : before;
			if (!entries.some((entry) => inScope(entry, { kind: "staged" }, new Set()))) {
				return failed({ kind: "nothing-to-commit" });
			}
			const result = await this.exec(root, ["commit", "-q", "-F", "-"], message, COMMIT_TIMEOUT_MS);
			if (result.kind === "missing") return failed({ kind: "no-git" });
			if (result.kind === "failed") {
				const output = printed(result);
				return failed((await this.hasCommitHooks(root)) ? { kind: "hook", output } : { kind: "failed", output });
			}
			const [short = "", subject = ""] = (await this.git(root, ["log", "-1", "--format=%h%x00%s"]))
				.trim()
				.split("\0");
			return { kind: "done", value: { short, subject } };
		});
	}

	/** Pushes the branch: to its upstream, or to `origin` (or the only remote) as its new upstream. */
	async push(cwd: string): Promise<GitOutcome<{ pushedTo: string }>> {
		const found = await this.find(cwd);
		if (found.kind !== "repo") return failed(found);
		const root = found.root;
		const { branch } = await this.status(root);
		if (!branch.head) return failed({ kind: "detached" });
		let args = ["push", "--porcelain"];
		let pushedTo = branch.upstream;
		if (!pushedTo) {
			const remotes = await this.remotes(root);
			const remote = remotes.includes("origin") ? "origin" : remotes[0];
			if (!remote) return failed({ kind: "no-remote" });
			args = ["push", "--porcelain", "--set-upstream", remote, branch.head];
			pushedTo = `${remote}/${branch.head}`;
		}
		const result = await this.exec(root, args, undefined, PUSH_TIMEOUT_MS);
		if (result.kind === "missing") return failed({ kind: "no-git" });
		if (result.kind === "failed") {
			// With --porcelain each ref git refused is a line starting with "!", whatever the language.
			const rejected = result.stdout.split("\n").some((line) => line.startsWith("!"));
			return failed({ kind: rejected ? "rejected" : "failed", output: printed(result) });
		}
		return { kind: "done", value: { pushedTo } };
	}

	/** The branch and default branch a pull request is opened from and into. */
	async pullRequestBranches(cwd: string): Promise<{ root: string; head: string | null; base: string | null }> {
		const root = await this.root(cwd);
		const { branch } = await this.status(root);
		const base = (await this.defaultBranch(root))?.replace(/^origin\//, "") ?? null;
		return { root, head: branch.head, base };
	}

	/** Sets the author name and email in the repository's own git config. */
	setIdentity(cwd: string, name: string, email: string): Promise<void> {
		return this.change(cwd, async (root) => {
			await this.git(root, ["config", "user.name", name]);
			await this.git(root, ["config", "user.email", email]);
		});
	}

	/** Adds a remote. */
	addRemote(cwd: string, name: string, url: string): Promise<void> {
		return this.change(cwd, async (root) => {
			await this.git(root, ["remote", "add", name, url]);
		});
	}

	/** Makes the session's folder a new repository. */
	async init(cwd: string): Promise<void> {
		await this.git(cwd, ["init"]);
	}

	/**
	 * The status of the files under a folder for the Files pane: a session's folder, which may be the repository's
	 * root or a folder inside it. Null outside a repository or without git.
	 */
	async treeStatus(cwd: string): Promise<TreeStatus | null> {
		const found = await this.find(cwd);
		if (found.kind !== "repo") return null;
		const { entries, ignored } = parseStatus(await this.git(found.root, TREE_STATUS));
		// git names paths from the root; both sides through links, as git resolves the root.
		const { path: paths, realPath } = this.files;
		const inside = paths
			.relative(await realPath(found.root), await realPath(cwd))
			.split(paths.sep)
			.join("/");
		const prefix = inside === "" ? "" : `${inside}/`;
		const under = (path: string) => (path.startsWith(prefix) ? path.slice(prefix.length) : null);
		const changed = new Map<string, FileStatus>();
		for (const entry of entries) {
			const path = under(entry.path);
			if (path) changed.set(path, fileStatus(entry, { kind: "uncommitted" }));
		}
		const hidden = ignored.map(under).filter((path): path is string => path !== null && path !== "");
		return { changed, ignored: new Set(hidden) };
	}

	/** The root of the repository a folder is in; null outside one or without git. */
	async repository(cwd: string): Promise<string | null> {
		const found = await this.find(cwd);
		return found.kind === "repo" ? found.root : null;
	}

	/** The branch a folder's repository is on; null outside one, without git or on a detached HEAD. */
	async branch(cwd: string): Promise<string | null> {
		const found = await this.find(cwd);
		return found.kind === "repo" ? (await this.status(found.root)).branch.head : null;
	}

	private async workingFiles(
		root: string,
		scope: ChangeScope,
		entries: StatusEntry[],
		turn: Set<string>,
		hasHead: boolean,
	): Promise<ChangedFile[]> {
		const shown = entries.filter((entry) => inScope(entry, scope, turn));
		if (shown.length === 0) return [];
		const base = hasHead ? "HEAD" : await this.emptyTree(root);
		const against = scope.kind === "unstaged" ? [] : scope.kind === "staged" ? ["--cached", base] : [base];
		const counts = parseNumstat(await this.git(root, [...DIFF, "--numstat", "-z", ...against]));
		return Promise.all(
			shown.map(async (entry): Promise<ChangedFile> => {
				const lines =
					entry.kind === "untracked"
						? await this.newFileCounts(this.inside(root, entry.path))
						: (counts.get(entry.path) ?? { additions: 0, deletions: 0, binary: false });
				return {
					path: entry.path,
					status: fileStatus(entry, scope),
					staged:
						entry.kind !== "tracked"
							? "none"
							: entry.index === "."
								? "none"
								: entry.worktree === "."
									? "all"
									: "partly",
					...lines,
				};
			}),
		);
	}

	private async committedFiles(root: string, scope: ChangeScope, mergeBase: string | null): Promise<ChangedFile[]> {
		const range =
			scope.kind === "commit" ? await this.commitRange(root, scope.sha) : mergeBase ? [mergeBase, "HEAD"] : null;
		if (!range) return [];
		const [names, numstat] = await Promise.all([
			this.git(root, [...DIFF, "--name-status", "-z", ...range]),
			this.git(root, [...DIFF, "--numstat", "-z", ...range]),
		]);
		const counts = parseNumstat(numstat);
		return parseNameStatus(names).map((file) => ({
			...file,
			staged: null,
			...(counts.get(file.path) ?? { additions: 0, deletions: 0, binary: false }),
		}));
	}

	private async textDiff(root: string, against: string[], path: string): Promise<FileDiff> {
		const counts = parseNumstat(await this.git(root, [...DIFF, "--numstat", "-z", ...against, "--", path])).get(path);
		if (!counts) return { kind: "none" };
		if (counts.binary) return { kind: "binary" };
		if (counts.additions + counts.deletions > MAX_CHANGED_LINES) return { kind: "large", ...counts };
		const patch = parsePatch(await this.git(root, [...DIFF, ...against, "--", path]));
		if (patch.binary) return { kind: "binary" };
		return { kind: "text", ...showHunks(patch.hunks, MAX_DIFF_LINES) };
	}

	private async newFileDiff(root: string, path: string): Promise<FileDiff> {
		const file = this.inside(root, path);
		const counts = await this.newFileCounts(file);
		if (counts.binary) return { kind: "binary" };
		return { kind: "text", hunks: [addedHunk((await this.files.read(file)).toString("utf8"))], hidden: 0 };
	}

	// What a commit message sees of new files: each as a patch of added lines.
	private async untrackedDiff(root: string): Promise<string> {
		const untracked = (await this.status(root)).entries.filter((entry) => entry.kind === "untracked");
		const parts: string[] = [];
		for (const entry of untracked) {
			const file = this.inside(root, entry.path);
			const counts = await this.newFileCounts(file);
			const body = counts.binary
				? "Binary file"
				: (await this.files.read(file)).toString("utf8").replace(/^/gm, "+");
			parts.push(`diff --git a/${entry.path} b/${entry.path}\nnew file\n${body}\n`);
		}
		return parts.join("");
	}

	private async findHunk(root: string, against: string[], path: string, id: string): Promise<RawHunk> {
		const { hunks } = parsePatch(await this.git(root, [...DIFF, ...against, "--", path]));
		const found = hunks.find((hunk) => hunkId(hunk) === id);
		if (!found) throw new Error(STALE);
		return found;
	}

	private async apply(root: string, hunk: RawHunk, options: string[]): Promise<void> {
		await this.git(root, ["apply", "--whitespace=nowarn", ...options, "-"], hunkPatch(hunk));
	}

	private async revertFiles(
		root: string,
		scope: ChangeScope,
		entries: Array<Extract<StatusEntry, { kind: "tracked" }>>,
	): Promise<void> {
		if (scope.kind === "staged") throw new Error("Unstage staged changes instead of reverting them.");
		if (scope.kind === "unstaged") {
			await this.batched(
				root,
				["restore", "--"],
				entries.map((entry) => entry.path),
			);
			return;
		}
		// A file the repository does not have yet goes; the others go back to HEAD, in the index and on disk.
		const hasHead = (await this.base(root)) === "HEAD";
		const added = entries.filter((entry) => entry.index === "A" || !hasHead);
		const known = entries.filter((entry) => !added.includes(entry));
		await this.batched(
			root,
			["rm", "-f", "-q", "--"],
			added.map((entry) => entry.path),
		);
		await this.batched(
			root,
			["restore", "--source=HEAD", "--staged", "--worktree", "--"],
			known.map((entry) => entry.path),
		);
	}

	private async batched(root: string, command: string[], paths: string[]): Promise<void> {
		for (let start = 0; start < paths.length; start += PATH_BATCH) {
			await this.git(root, [...command, ...paths.slice(start, start + PATH_BATCH)]);
		}
	}

	private async status(root: string): Promise<ReturnType<typeof parseStatus>> {
		return parseStatus(await this.git(root, STATUS));
	}

	private async entry(root: string, path: string): Promise<StatusEntry | undefined> {
		const { entries } = parseStatus(await this.git(root, [...STATUS, "--", path]));
		return entries.find((entry) => entry.path === path);
	}

	// Trust boundary: the path comes from a window; only a file git lists as changed is acted on.
	private async requireEntry(root: string, path: string): Promise<StatusEntry> {
		const entry = await this.entry(root, path);
		if (!entry) throw new Error(`${path} has no changes.`);
		return entry;
	}

	private async remotes(root: string): Promise<string[]> {
		return (await this.git(root, ["remote"])).split("\n").filter((name) => name.trim() !== "");
	}

	// The default branch: the one origin's HEAD names, else a local main or master.
	private async defaultBranch(root: string): Promise<string | null> {
		const output = await this.git(root, [
			"for-each-ref",
			"--format=%(refname)%00%(symref)",
			"refs/remotes/origin/HEAD",
			"refs/heads/main",
			"refs/heads/master",
		]);
		const refs = new Map(
			output
				.split("\n")
				.filter(Boolean)
				.map((line) => line.split("\0") as [string, string]),
		);
		const origin = refs.get("refs/remotes/origin/HEAD");
		if (origin) return origin.replace(/^refs\/remotes\//, "");
		if (refs.has("refs/heads/main")) return "main";
		if (refs.has("refs/heads/master")) return "master";
		return null;
	}

	private async mergeBase(root: string, ref: string): Promise<string | null> {
		const result = await this.exec(root, ["merge-base", ref, "HEAD"]);
		return result.kind === "ok" ? result.stdout.trim() : null;
	}

	private async branchRange(root: string): Promise<string[] | null> {
		const { branch } = await this.status(root);
		const ref = await this.defaultBranch(root);
		if (!ref || !branch.oid || branch.head === ref.replace(/^origin\//, "")) return null;
		const base = await this.mergeBase(root, ref);
		return base ? [base, "HEAD"] : null;
	}

	// A commit against its first parent, or a first commit against nothing.
	private async commitRange(root: string, sha: string): Promise<string[]> {
		const parent = await this.exec(root, ["rev-parse", "--verify", "-q", `${sha}^1`]);
		return [parent.kind === "ok" ? parent.stdout.trim() : await this.emptyTree(root), sha];
	}

	// HEAD, or before the first commit the empty tree, which every scope compares with.
	private async base(root: string): Promise<string> {
		const head = await this.exec(root, ["rev-parse", "--verify", "-q", "HEAD"]);
		return head.kind === "ok" ? "HEAD" : this.emptyTree(root);
	}

	// Hashed rather than written out, so it is right for SHA-1 and SHA-256 repositories.
	private async emptyTree(root: string): Promise<string> {
		return (await this.git(root, ["hash-object", "-t", "tree", "--stdin"], "")).trim();
	}

	private async hasCommitHooks(root: string): Promise<boolean> {
		const { path: paths, exists } = this.files;
		const configured = await this.exec(root, ["config", "--get", "core.hooksPath"]);
		const hooks =
			configured.kind === "ok"
				? paths.resolve(root, configured.stdout.trim())
				: paths.resolve(root, (await this.git(root, ["rev-parse", "--git-path", "hooks"])).trim());
		for (const name of ["pre-commit", "prepare-commit-msg", "commit-msg"]) {
			if (await exists(paths.join(hooks, name))) return true;
		}
		return false;
	}

	private async find(cwd: string): Promise<Found> {
		const result = await this.exec(cwd, ["rev-parse", "--show-toplevel", "--absolute-git-dir"]);
		if (result.kind === "missing") return { kind: "no-git" };
		if (result.kind === "failed") return { kind: "not-repo" };
		const [root = "", gitDir = ""] = result.stdout.trim().split("\n");
		const paths = this.files.path;
		return { kind: "repo", root: paths.resolve(root), gitDir: paths.resolve(gitDir) };
	}

	// The merge, rebase, cherry-pick or revert that waits for the user, from the files git keeps while it does.
	private async operation(gitDir: string): Promise<RepoSummary["operation"]> {
		const { path: paths, exists } = this.files;
		const has = (name: string) => exists(paths.join(gitDir, name));
		if ((await has("rebase-merge")) || (await has("rebase-apply"))) return "rebase";
		if (await has("MERGE_HEAD")) return "merge";
		if (await has("CHERRY_PICK_HEAD")) return "cherry-pick";
		if (await has("REVERT_HEAD")) return "revert";
		return null;
	}

	// Paths the SDK gives as absolute paths, relative to the repository's root; the ones outside it are left out.
	// Both sides are resolved through links, as git resolves the root (a temporary folder may sit behind one).
	private async repoPaths(root: string, files: string[]): Promise<Set<string>> {
		const { path: paths, realPath } = this.files;
		const base = await realPath(root);
		const inRepo = new Set<string>();
		for (const file of files) {
			const real = paths.join(await realPath(paths.dirname(file)), paths.basename(file));
			const relativePath = paths.relative(base, real);
			if (relativePath === "" || relativePath.startsWith("..") || paths.isAbsolute(relativePath)) continue;
			inRepo.add(relativePath.split(paths.sep).join("/"));
		}
		return inRepo;
	}

	// Trust boundary: a path from a window must name a file inside the repository.
	private inside(root: string, file: string): string {
		const paths = this.files.path;
		const full = paths.resolve(root, file);
		const relativePath = paths.relative(root, full);
		if (relativePath === "" || relativePath.startsWith("..") || paths.isAbsolute(relativePath)) {
			throw new Error(`${file} is outside the repository.`);
		}
		return full;
	}

	// Lines of a new file, or binary when it has a NUL byte near its start or is too large to read.
	private async newFileCounts(file: string): Promise<LineCounts> {
		const binary = { additions: 0, deletions: 0, binary: true };
		const size = await this.files.size(file);
		if (size === null || size > MAX_NEW_FILE_BYTES) return binary;
		if ((await this.files.read(file, Math.min(BINARY_PROBE_BYTES, size))).includes(0)) return binary;
		const text = (await this.files.read(file)).toString("utf8");
		const lines = text === "" ? 0 : text.split("\n").length - (text.endsWith("\n") ? 1 : 0);
		return { additions: lines, deletions: 0, binary: false };
	}

	private async root(cwd: string): Promise<string> {
		const found = await this.find(cwd);
		if (found.kind === "no-git") throw new Error("Git is not installed.");
		if (found.kind === "not-repo") throw new Error("This folder is not in a git repository.");
		return found.root;
	}

	private change(cwd: string, work: (root: string) => Promise<void>): Promise<void> {
		return this.root(cwd).then((root) => this.queued(root, () => work(root)));
	}

	private queued<T>(root: string, work: () => Promise<T>): Promise<T> {
		const previous = this.queues.get(root) ?? Promise.resolve();
		const next = previous.then(work, work);
		this.queues.set(
			root,
			next.catch(() => {}),
		);
		return next;
	}

	private exec(cwd: string, args: string[], input?: string, timeoutMs?: number): Promise<ToolResult> {
		return this.run("git", { cwd, args, input, timeoutMs });
	}

	private async git(cwd: string, args: string[], input?: string): Promise<string> {
		const result = await this.exec(cwd, args, input);
		if (result.kind === "missing") throw new Error("Git is not installed.");
		if (result.kind === "failed") throw new Error(printed(result) || `git ${args[0]} failed.`);
		return result.stdout;
	}
}

/** Whether a file `git status` lists belongs to a working-tree scope. */
function inScope(entry: StatusEntry, scope: ChangeScope, turn: Set<string>): boolean {
	switch (scope.kind) {
		case "uncommitted":
			return true;
		case "last-turn":
			return turn.has(entry.path);
		case "unstaged":
			return entry.kind !== "tracked" || entry.worktree !== ".";
		case "staged":
			return entry.kind === "tracked" && entry.index !== ".";
		case "branch":
		case "commit":
			return false;
	}
}

function fileStatus(entry: StatusEntry, scope: ChangeScope): ChangedFile["status"] {
	if (entry.kind !== "tracked") return entry.kind;
	const letters =
		scope.kind === "staged"
			? [entry.index]
			: scope.kind === "unstaged"
				? [entry.worktree]
				: [entry.index, entry.worktree];
	if (letters[0] === "A") return "added";
	return letters.includes("D") ? "deleted" : "modified";
}

function printed(result: Extract<ToolResult, { kind: "failed" }>): string {
	return [result.stderr.trim(), result.stdout.trim()].filter(Boolean).join("\n");
}

function failed<T>(failure: GitFailure): GitOutcome<T> {
	return { kind: "failed", failure };
}
