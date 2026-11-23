import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ChangedFile, ChangesRead, FileDiff } from "../shared/changes.ts";
import { GitService } from "./git-service.ts";
import { runTool, type ToolRunner } from "./tool-runner.ts";

let root: string;
let repo: string;
// git for real; gh never: no test reaches GitHub.
const run: ToolRunner = (tool, options) => {
	if (tool === "gh") throw new Error("The git service never runs gh.");
	return runTool(tool, options);
};
let service: GitService;

function git(cwd: string, ...args: string[]): string {
	return execFileSync("git", args, { cwd, encoding: "utf8" });
}

function write(path: string, text: string): void {
	writeFileSync(join(repo, path), text);
}

function read(path: string): string {
	return readFileSync(join(repo, path), "utf8");
}

const LINES = Array.from({ length: 30 }, (_, index) => `line ${index + 1}`);

beforeEach(() => {
	root = mkdtempSync(join(tmpdir(), "diffra-changes-"));
	repo = join(root, "repo");
	mkdirSync(repo);
	// git reads only this config: the machine's own identity, hooks and settings stay out of the tests.
	writeFileSync(join(root, "gitconfig"), "[user]\n\tname = Test\n\temail = test@example.invalid\n");
	vi.stubEnv("GIT_CONFIG_GLOBAL", join(root, "gitconfig"));
	vi.stubEnv("GIT_CONFIG_NOSYSTEM", "1");
	git(repo, "init", "-q", "-b", "main");
	write("a.txt", `${LINES.join("\n")}\n`);
	write("b.txt", "b\n");
	write("d.txt", "d\n");
	git(repo, "add", ".");
	git(repo, "commit", "-q", "-m", "first");
	service = new GitService(run);
});

afterEach(() => {
	vi.unstubAllEnvs();
	rmSync(root, { recursive: true, force: true });
});

function files(found: ChangesRead): ChangedFile[] {
	if (found.kind !== "repo") throw new Error(`Not a repository: ${found.kind}`);
	return found.files;
}

function summary(found: ChangesRead) {
	if (found.kind !== "repo") throw new Error(`Not a repository: ${found.kind}`);
	return found.repo;
}

function hunks(diff: FileDiff) {
	if (diff.kind !== "text") throw new Error(`No text diff: ${diff.kind}`);
	return diff.hunks;
}

// Two hunks in a.txt (lines 2 and 28), a staged change in b.txt, a new file c.txt, and d.txt partly staged.
function change(): void {
	write(
		"a.txt",
		`${LINES.map((line, index) => (index === 1 || index === 27 ? `${line} changed` : line)).join("\n")}\n`,
	);
	write("b.txt", "b staged\n");
	git(repo, "add", "b.txt");
	write("c.txt", "new\nfile\n");
	write("d.txt", "d staged\n");
	git(repo, "add", "d.txt");
	write("d.txt", "d staged\nand more\n");
}

describe("GitService scopes", () => {
	it("lists uncommitted, unstaged and staged files with their status, staging and lines", async () => {
		change();
		const uncommitted = await service.read(repo, { kind: "uncommitted" }, []);
		expect(files(uncommitted)).toEqual([
			{ path: "a.txt", status: "modified", staged: "none", additions: 2, deletions: 2, binary: false },
			{ path: "b.txt", status: "modified", staged: "all", additions: 1, deletions: 1, binary: false },
			{ path: "d.txt", status: "modified", staged: "partly", additions: 2, deletions: 1, binary: false },
			{ path: "c.txt", status: "untracked", staged: "none", additions: 2, deletions: 0, binary: false },
		]);
		expect(summary(uncommitted)).toMatchObject({
			branch: "main",
			pushTo: null,
			defaultBranch: "main",
			operation: null,
			counts: { lastTurn: 0, uncommitted: 4, unstaged: 3, staged: 2, branch: null, conflicted: 0 },
		});
		expect(files(await service.read(repo, { kind: "unstaged" }, [])).map((file) => file.path)).toEqual([
			"a.txt",
			"d.txt",
			"c.txt",
		]);
		const staged = files(await service.read(repo, { kind: "staged" }, []));
		expect(staged.map((file) => [file.path, file.additions, file.deletions])).toEqual([
			["b.txt", 1, 1],
			["d.txt", 1, 1],
		]);
	});

	it("limits Last turn to the files the turn changed", async () => {
		change();
		const lastTurn = await service.read(repo, { kind: "last-turn" }, [join(repo, "c.txt"), join(repo, "a.txt")]);
		expect(files(lastTurn).map((file) => file.path)).toEqual(["a.txt", "c.txt"]);
		expect(summary(lastTurn).counts.lastTurn).toBe(2);
		// A file outside the repository is left out.
		expect(files(await service.read(repo, { kind: "last-turn" }, [join(root, "elsewhere.txt")]))).toEqual([]);
	});

	it("compares the branch with the default branch, and shows one commit", async () => {
		git(repo, "checkout", "-q", "-b", "feature");
		write("e.txt", "e\n");
		git(repo, "add", "e.txt");
		git(repo, "commit", "-q", "-m", "add e");
		const branch = await service.read(repo, { kind: "branch" }, []);
		expect(files(branch)).toEqual([
			{ path: "e.txt", status: "added", staged: null, additions: 1, deletions: 0, binary: false },
		]);
		expect(summary(branch).counts.branch).toBe(1);
		expect(hunks(await service.diff(repo, { kind: "branch" }, "e.txt"))[0]?.lines).toEqual([
			{ kind: "add", old: null, new: 1, text: "e" },
		]);

		const commits = await service.commits(repo);
		expect(commits.map((commit) => commit.subject)).toEqual(["add e", "first"]);
		const first = commits[1]?.sha ?? "";
		const root = files(await service.read(repo, { kind: "commit", sha: first }, []));
		expect(root.map((file) => [file.path, file.status])).toEqual([
			["a.txt", "added"],
			["b.txt", "added"],
			["d.txt", "added"],
		]);
		const latest = files(await service.read(repo, { kind: "commit", sha: commits[0]?.sha ?? "" }, []));
		expect(latest.map((file) => file.path)).toEqual(["e.txt"]);
	});

	it("reads a file's hunks with their line numbers, and a new file as one hunk", async () => {
		change();
		const [first, second] = hunks(await service.diff(repo, { kind: "uncommitted" }, "a.txt"));
		expect(first?.header).toMatch(/^@@ -1,5 \+1,5 @@/);
		expect(first?.lines.filter((line) => line.kind !== "ctx")).toEqual([
			{ kind: "del", old: 2, new: null, text: "line 2" },
			{ kind: "add", old: null, new: 2, text: "line 2 changed" },
		]);
		expect(second?.lines.find((line) => line.kind === "add")).toEqual({
			kind: "add",
			old: null,
			new: 28,
			text: "line 28 changed",
		});
		expect(hunks(await service.diff(repo, { kind: "uncommitted" }, "c.txt"))[0]?.lines).toEqual([
			{ kind: "add", old: null, new: 1, text: "new" },
			{ kind: "add", old: null, new: 2, text: "file" },
		]);
		expect(await service.diff(repo, { kind: "staged" }, "a.txt")).toEqual({ kind: "none" });
		writeFileSync(join(repo, "bin.dat"), Buffer.from([0, 1, 2, 3]));
		expect(await service.diff(repo, { kind: "uncommitted" }, "bin.dat")).toEqual({ kind: "binary" });
	});
});

describe("GitService staging and reverting", () => {
	it("stages and unstages one hunk, and reverts another after asking nothing of git", async () => {
		change();
		const [first, second] = hunks(await service.diff(repo, { kind: "uncommitted" }, "a.txt"));
		await service.stage(repo, "a.txt", first?.id ?? "");
		expect(hunks(await service.diff(repo, { kind: "staged" }, "a.txt")).map((hunk) => hunk.id)).toEqual([first?.id]);
		expect(hunks(await service.diff(repo, { kind: "unstaged" }, "a.txt")).map((hunk) => hunk.id)).toEqual([
			second?.id,
		]);
		expect(files(await service.read(repo, { kind: "uncommitted" }, []))[0]?.staged).toBe("partly");

		await service.unstage(repo, "a.txt", first?.id ?? "");
		expect(await service.diff(repo, { kind: "staged" }, "a.txt")).toEqual({ kind: "none" });

		await service.revert(repo, { kind: "uncommitted" }, "a.txt", second?.id ?? "");
		expect(read("a.txt")).toContain("line 2 changed");
		expect(read("a.txt")).not.toContain("line 28 changed");
		// A hunk that is no longer there is refused, never guessed.
		await expect(service.stage(repo, "a.txt", second?.id ?? "")).rejects.toThrow("changed since the diff was shown");
	});

	it("reverts a hunk of a staged file in the index and on disk", async () => {
		change();
		const [hunk] = hunks(await service.diff(repo, { kind: "uncommitted" }, "b.txt"));
		await service.revert(repo, { kind: "uncommitted" }, "b.txt", hunk?.id ?? "");
		expect(read("b.txt")).toBe("b\n");
		expect(files(await service.read(repo, { kind: "staged" }, [])).map((file) => file.path)).toEqual(["d.txt"]);
		// A partly staged file's hunks are reverted under Unstaged, or the file as a whole.
		const [part] = hunks(await service.diff(repo, { kind: "uncommitted" }, "d.txt"));
		await expect(service.revert(repo, { kind: "uncommitted" }, "d.txt", part?.id ?? "")).rejects.toThrow(
			"partly staged",
		);
		const [unstaged] = hunks(await service.diff(repo, { kind: "unstaged" }, "d.txt"));
		await service.revert(repo, { kind: "unstaged" }, "d.txt", unstaged?.id ?? "");
		expect(read("d.txt")).toBe("d staged\n");
	});

	it("stages, unstages and reverts whole files, deleting a new file git does not track", async () => {
		change();
		await service.stage(repo, "c.txt", null);
		expect(files(await service.read(repo, { kind: "staged" }, [])).map((file) => [file.path, file.status])).toEqual([
			["b.txt", "modified"],
			["c.txt", "added"],
			["d.txt", "modified"],
		]);
		await service.unstage(repo, "c.txt", null);
		await service.unstage(repo, "b.txt", null);
		expect(read("b.txt")).toBe("b staged\n");
		await service.revert(repo, { kind: "uncommitted" }, "b.txt", null);
		expect(read("b.txt")).toBe("b\n");
		await service.revert(repo, { kind: "uncommitted" }, "c.txt", null);
		expect(existsSync(join(repo, "c.txt"))).toBe(false);
		// Under Unstaged a revert keeps what is staged.
		await service.revert(repo, { kind: "unstaged" }, "d.txt", null);
		expect(read("d.txt")).toBe("d staged\n");
		await expect(service.stage(repo, "b.txt", null)).rejects.toThrow("b.txt has no changes");
		await expect(service.revert(repo, { kind: "uncommitted" }, "../outside.txt", null)).rejects.toThrow();
	});

	it("stages all of a scope and reverts all of it", async () => {
		change();
		await service.stageAll(repo, { kind: "last-turn" }, [join(repo, "c.txt")]);
		expect(files(await service.read(repo, { kind: "staged" }, [])).map((file) => file.path)).toEqual([
			"b.txt",
			"c.txt",
			"d.txt",
		]);
		await service.unstageAll(repo);
		expect(files(await service.read(repo, { kind: "staged" }, []))).toEqual([]);
		await service.stageAll(repo, { kind: "uncommitted" }, []);
		expect(summary(await service.read(repo, { kind: "uncommitted" }, [])).counts).toMatchObject({
			unstaged: 0,
			staged: 4,
		});
		await service.revertAll(repo, { kind: "uncommitted" }, []);
		expect(files(await service.read(repo, { kind: "uncommitted" }, []))).toEqual([]);
		expect(existsSync(join(repo, "c.txt"))).toBe(false);
		expect(read("a.txt")).toBe(`${LINES.join("\n")}\n`);
	});
});

describe("GitService commits and pushes", () => {
	it("commits what is staged, or everything when asked, and finds nothing to commit", async () => {
		change();
		const committed = await service.commit(repo, "fix: b and d", false);
		expect(committed).toMatchObject({ kind: "done", value: { subject: "fix: b and d" } });
		expect(git(repo, "log", "-1", "--format=%s").trim()).toBe("fix: b and d");
		// The unstaged half of d.txt and the other files are still there.
		expect(files(await service.read(repo, { kind: "uncommitted" }, [])).map((file) => file.path)).toEqual([
			"a.txt",
			"d.txt",
			"c.txt",
		]);
		expect(await service.commit(repo, "nothing staged", false)).toEqual({
			kind: "failed",
			failure: { kind: "nothing-to-commit" },
		});
		expect(await service.commit(repo, "feat: the rest", true)).toMatchObject({ kind: "done" });
		expect(files(await service.read(repo, { kind: "uncommitted" }, []))).toEqual([]);
	});

	it("pushes to a new upstream, then to it, and reports a rejected push", async () => {
		const remote = join(root, "remote.git");
		git(root, "init", "-q", "--bare", "-b", "main", remote);
		expect(await service.push(repo)).toEqual({ kind: "failed", failure: { kind: "no-remote" } });
		git(repo, "remote", "add", "origin", remote);
		expect(await service.push(repo)).toEqual({ kind: "done", value: { pushedTo: "origin/main" } });
		expect(git(remote, "log", "-1", "--format=%s").trim()).toBe("first");
		expect(summary(await service.read(repo, { kind: "uncommitted" }, [])).pushTo).toBe("origin/main");

		// Someone else pushes first; our next push is rejected, and says so.
		const other = join(root, "other");
		git(root, "clone", "-q", remote, other);
		writeFileSync(join(other, "f.txt"), "f\n");
		git(other, "add", "f.txt");
		git(other, "commit", "-q", "-m", "theirs");
		git(other, "push", "-q", "origin", "main");
		write("b.txt", "ours\n");
		await service.commit(repo, "ours", true);
		const rejected = await service.push(repo);
		expect(rejected).toMatchObject({ kind: "failed", failure: { kind: "rejected" } });
		if (rejected.kind === "failed" && rejected.failure.kind === "rejected") {
			expect(rejected.failure.output).toContain("rejected");
		}
	});
});

describe("GitService error states", () => {
	it("says when git is missing or the folder is no repository", async () => {
		const missing = new GitService(async () => ({ kind: "missing" }));
		expect(await missing.read(repo, { kind: "uncommitted" }, [])).toEqual({ kind: "no-git" });
		expect(await missing.commit(repo, "x", true)).toEqual({ kind: "failed", failure: { kind: "no-git" } });
		const plain = join(root, "plain");
		mkdirSync(plain);
		expect(await service.read(plain, { kind: "uncommitted" }, [])).toEqual({ kind: "not-repo" });
		expect(await service.push(plain)).toEqual({ kind: "failed", failure: { kind: "not-repo" } });
		await service.init(plain);
		expect(await service.read(plain, { kind: "uncommitted" }, [])).toMatchObject({ kind: "repo", files: [] });
	});

	it("says when git does not know the author, until the name and email are set", async () => {
		writeFileSync(join(root, "gitconfig"), "[user]\n\tuseConfigOnly = true\n");
		for (const name of [
			"GIT_AUTHOR_NAME",
			"GIT_AUTHOR_EMAIL",
			"GIT_COMMITTER_NAME",
			"GIT_COMMITTER_EMAIL",
			"EMAIL",
		]) {
			vi.stubEnv(name, undefined);
		}
		change();
		const failed = await service.commit(repo, "who am I", false);
		expect(failed).toMatchObject({ kind: "failed", failure: { kind: "identity" } });
		await service.setIdentity(repo, "Ada", "ada@example.invalid");
		expect(await service.commit(repo, "known now", false)).toMatchObject({ kind: "done" });
		expect(git(repo, "log", "-1", "--format=%an <%ae>").trim()).toBe("Ada <ada@example.invalid>");
	});

	it("says when a hook stopped the commit, with what it printed", async () => {
		writeFileSync(join(repo, ".git", "hooks", "pre-commit"), "#!/bin/sh\necho 'lint: 2 problems' >&2\nexit 1\n", {
			mode: 0o755,
		});
		change();
		const failed = await service.commit(repo, "blocked", false);
		expect(failed).toMatchObject({ kind: "failed", failure: { kind: "hook" } });
		if (failed.kind === "failed" && failed.failure.kind === "hook") expect(failed.failure.output).toContain("lint");
	});

	it("lists conflicted files and refuses to commit them; pushes need a branch", async () => {
		git(repo, "checkout", "-q", "-b", "other");
		write("b.txt", "theirs\n");
		git(repo, "commit", "-q", "-am", "theirs");
		git(repo, "checkout", "-q", "main");
		write("b.txt", "ours\n");
		git(repo, "commit", "-q", "-am", "ours");
		expect(() => git(repo, "merge", "-q", "other")).toThrow();
		const found = await service.read(repo, { kind: "uncommitted" }, []);
		expect(files(found)).toMatchObject([{ path: "b.txt", status: "conflicted" }]);
		expect(summary(found)).toMatchObject({ operation: "merge", counts: { conflicted: 1 } });
		expect(await service.diff(repo, { kind: "uncommitted" }, "b.txt")).toEqual({ kind: "conflicted" });
		expect(await service.commit(repo, "merge", true)).toEqual({
			kind: "failed",
			failure: { kind: "conflicts", count: 1 },
		});
		git(repo, "merge", "--abort");
		git(repo, "checkout", "-q", "--detach");
		expect(await service.push(repo)).toEqual({ kind: "failed", failure: { kind: "detached" } });
	});
});

describe("GitService for the Files pane", () => {
	it("gives each changed file its status and lists ignored paths, relative to the session's folder", async () => {
		write(".gitignore", "build/\n*.log\n");
		write("a.txt", "changed\n");
		write("c.txt", "new\n");
		write("debug.log", "noise\n");
		mkdirSync(join(repo, "build"));
		write("build/out.js", "built\n");
		mkdirSync(join(repo, "pkg"));
		write("pkg/p.ts", "export {};\n");
		write("pkg/trace.log", "noise\n");
		git(repo, "add", "c.txt");
		const tree = await service.treeStatus(repo);
		expect(Object.fromEntries(tree?.changed ?? [])).toEqual({
			".gitignore": "untracked",
			"a.txt": "modified",
			"c.txt": "added",
			"pkg/p.ts": "untracked",
		});
		expect([...(tree?.ignored ?? [])].sort()).toEqual(["build/", "debug.log", "pkg/trace.log"]);
		// A session working in a folder inside the repository sees its own files only, by their path in it.
		const inside = await service.treeStatus(join(repo, "pkg"));
		expect(Object.fromEntries(inside?.changed ?? [])).toEqual({ "p.ts": "untracked" });
		expect([...(inside?.ignored ?? [])]).toEqual(["trace.log"]);
		expect(await service.treeStatus(root)).toBeNull();
	});
});
