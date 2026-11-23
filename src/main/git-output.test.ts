import { describe, expect, it } from "vitest";
import {
	addedHunk,
	hunkId,
	hunkPatch,
	parseNameStatus,
	parseNumstat,
	parsePatch,
	parseStatus,
	showHunks,
} from "./git-output.ts";

describe("git output", () => {
	it("reads status with branch lines, paths with spaces, renames, conflicts, new and ignored files", () => {
		const output = [
			"# branch.oid 1234567890abcdef",
			"# branch.head feature/x",
			"# branch.upstream origin/feature/x",
			"# branch.ab +2 -0",
			"1 .M N... 100644 100644 100644 aaa bbb src/my file.ts",
			"2 R. N... 100644 100644 100644 aaa bbb R100 new name.ts",
			"old name.ts",
			"u UU N... 100644 100644 100644 100644 aaa bbb ccc both.ts",
			"? notes/new file.md",
			"! node_modules/",
			"! .env.local",
			"",
		].join("\0");
		expect(parseStatus(output)).toEqual({
			branch: { oid: "1234567890abcdef", head: "feature/x", upstream: "origin/feature/x", ahead: 2 },
			entries: [
				{ kind: "tracked", path: "src/my file.ts", index: ".", worktree: "M" },
				{ kind: "tracked", path: "new name.ts", index: "R", worktree: "." },
				{ kind: "conflicted", path: "both.ts" },
				{ kind: "untracked", path: "notes/new file.md" },
			],
			ignored: ["node_modules/", ".env.local"],
		});
		expect(parseStatus("# branch.oid (initial)\0# branch.head (detached)\0").branch).toEqual({
			oid: null,
			head: null,
			upstream: null,
			ahead: null,
		});
	});

	it("reads line counts and statuses, binary files counting no lines", () => {
		expect(parseNumstat("3\t1\ta.ts\0-\t-\timage.png\0")).toEqual(
			new Map([
				["a.ts", { additions: 3, deletions: 1, binary: false }],
				["image.png", { additions: 0, deletions: 0, binary: true }],
			]),
		);
		expect(parseNameStatus("M\0a.ts\0A\0b.ts\0D\0c.ts\0U\0d.ts\0")).toEqual([
			{ path: "a.ts", status: "modified" },
			{ path: "b.ts", status: "added" },
			{ path: "c.ts", status: "deleted" },
			{ path: "d.ts", status: "conflicted" },
		]);
	});

	it("splits a patch into hunks that apply alone, keeping line ends and the no-newline marker", () => {
		const patch = [
			"diff --git a/a.txt b/a.txt",
			"index 1111111..2222222 100644",
			"--- a/a.txt",
			"+++ b/a.txt",
			"@@ -1,2 +1,2 @@ intro",
			"-one\r",
			"+uno\r",
			" two\r",
			"@@ -9 +9 @@",
			"-nine",
			"\\ No newline at end of file",
			"+nueve",
			"\\ No newline at end of file",
			"",
		].join("\n");
		const { hunks, binary } = parsePatch(patch);
		expect(binary).toBe(false);
		expect(hunks).toHaveLength(2);
		expect(hunkPatch(hunks[1] ?? { fileHeader: [], header: "", lines: [] })).toBe(
			[
				"diff --git a/a.txt b/a.txt",
				"index 1111111..2222222 100644",
				"--- a/a.txt",
				"+++ b/a.txt",
				"@@ -9 +9 @@",
				"-nine",
				"\\ No newline at end of file",
				"+nueve",
				"\\ No newline at end of file",
				"",
			].join("\n"),
		);
		const shown = showHunks(hunks, 2);
		// Whole hunks only: the second would pass the limit, so it is counted as hidden.
		expect(shown.hidden).toBe(2);
		expect(shown.hunks[0]?.lines).toEqual([
			{ kind: "del", old: 1, new: null, text: "one" },
			{ kind: "add", old: null, new: 1, text: "uno" },
			{ kind: "ctx", old: 2, new: 2, text: "two" },
		]);
		// The id ignores the function name git adds after the line numbers.
		expect(hunkId({ header: "@@ -1,2 +1,2 @@ intro", lines: ["-a"] })).toBe(
			hunkId({ header: "@@ -1,2 +1,2 @@ other", lines: ["-a"] }),
		);
		expect(parsePatch("diff --git a/x.png b/x.png\nBinary files a/x.png and b/x.png differ\n").binary).toBe(true);
	});

	it("shows a new file as one hunk of added lines", () => {
		expect(addedHunk("a\nb\n")).toMatchObject({
			header: "@@ -0,0 +1,2 @@",
			lines: [
				{ kind: "add", old: null, new: 1, text: "a" },
				{ kind: "add", old: null, new: 2, text: "b" },
			],
		});
		expect(addedHunk("").lines).toEqual([]);
	});
});
