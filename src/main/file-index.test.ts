import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { FileIndex } from "./file-index.ts";

let folder: string;

beforeEach(() => {
	folder = mkdtempSync(join(tmpdir(), "diffra-files-"));
	for (const path of [
		"src/core/sandbox/policy.ts",
		"docs/sandbox.md",
		"sandbox-notes/readme.md",
		"node_modules/sandbox/index.js",
		".git/sandbox",
	]) {
		mkdirSync(join(folder, path, ".."), { recursive: true });
		writeFileSync(join(folder, path), "");
	}
});

afterEach(() => {
	rmSync(folder, { recursive: true, force: true });
});

describe("FileIndex", () => {
	it("finds files whose path contains the text, file names first, skipping dependencies and git", async () => {
		const found = await new FileIndex().search(folder, "SANDBOX", 10);
		// Only docs/sandbox.md has the text in its file name; the others match a folder name.
		expect(found[0]).toBe("docs/sandbox.md");
		expect([...found].sort()).toEqual(["docs/sandbox.md", "sandbox-notes/readme.md", "src/core/sandbox/policy.ts"]);
		expect(await new FileIndex().search(folder, "  ", 10)).toEqual([]);
	});

	it("completes @ paths with files and folders, those that start with the text first", async () => {
		const index = new FileIndex();
		expect(await index.complete(folder, "src/core/sa", 10)).toEqual([
			{ path: "src/core/sandbox/", folder: true },
			{ path: "src/core/sandbox/policy.ts", folder: false },
		]);
		expect(await index.complete(folder, "sandbox", 3)).toEqual([
			{ path: "sandbox-notes/", folder: true },
			{ path: "sandbox-notes/readme.md", folder: false },
			{ path: "docs/sandbox.md", folder: false },
		]);
		// Nothing typed yet: the folder's top level.
		expect(await index.complete(folder, "", 10)).toEqual([
			{ path: "docs/", folder: true },
			{ path: "sandbox-notes/", folder: true },
			{ path: "src/", folder: true },
		]);
	});
});
