import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { isInstructionFile, readInstructionFiles } from "./instructions.ts";

let root: string;
let agentDir: string;
let parent: string;
let folder: string;

beforeEach(() => {
	root = mkdtempSync(join(tmpdir(), "diffra-instructions-"));
	agentDir = join(root, "agent");
	parent = join(root, "work");
	folder = join(parent, "project");
	mkdirSync(agentDir);
	mkdirSync(join(folder, ".diffra"), { recursive: true });
});

afterEach(() => {
	rmSync(root, { recursive: true, force: true });
});

describe("readInstructionFiles", () => {
	it("lists the context files in the prompt's order: the user's, the parents', the folder's", () => {
		writeFileSync(join(agentDir, "AGENTS.md"), "user rules");
		writeFileSync(join(parent, "CLAUDE.md"), "parent rules");
		writeFileSync(join(folder, "AGENTS.md"), "project rules");
		const files = readInstructionFiles(folder, agentDir, true);
		expect(files.files.map(({ kind, level, path, content }) => ({ kind, level, path, content }))).toEqual([
			{ kind: "context", level: "user", path: join(agentDir, "AGENTS.md"), content: "user rules" },
			{ kind: "context", level: "parent", path: join(parent, "CLAUDE.md"), content: "parent rules" },
			{ kind: "context", level: "folder", path: join(folder, "AGENTS.md"), content: "project rules" },
		]);
		expect(files.missing).toEqual(["system", "append"]);
		expect(isInstructionFile(files, join(folder, "AGENTS.md"))).toBe(true);
		expect(isInstructionFile(files, join(folder, "package.json"))).toBe(false);
	});

	it("takes the trusted project's SYSTEM.md and APPEND_SYSTEM.md over the agent folder's", () => {
		writeFileSync(join(agentDir, "SYSTEM.md"), "user system");
		writeFileSync(join(folder, ".diffra", "SYSTEM.md"), "project system");
		writeFileSync(join(folder, ".diffra", "APPEND_SYSTEM.md"), "project append");
		const trusted = readInstructionFiles(folder, agentDir, true).files;
		expect(trusted.map(({ kind, level, content }) => `${kind}:${level}:${content}`)).toEqual([
			"system:project:project system",
			"append:project:project append",
		]);
		const untrusted = readInstructionFiles(folder, agentDir, false);
		expect(untrusted.files.map(({ kind, level, content }) => `${kind}:${level}:${content}`)).toEqual([
			"system:user:user system",
		]);
		expect(untrusted.missing).toEqual(["append"]);
	});
});
