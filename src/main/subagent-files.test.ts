import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readSubagentFiles } from "./subagent-files.ts";

let root: string;
let agentDir: string;
let project: string;

beforeEach(() => {
	root = mkdtempSync(join(tmpdir(), "diffra-subagents-"));
	agentDir = join(root, "agent");
	project = join(root, "project");
	mkdirSync(join(agentDir, "agents"), { recursive: true });
	mkdirSync(join(project, ".diffra", "agents"), { recursive: true });
	writeFileSync(
		join(agentDir, "agents", "doc-writer.md"),
		"---\nname: doc-writer\ndescription: Writes docs\ntools: read, edit\nmodel: openai/gpt-6\n---\nYou write docs.\n",
	);
	writeFileSync(
		join(project, ".diffra", "agents", "release-checker.md"),
		"---\nname: release-checker\ndescription: Checks a release\ntools: [read, grep, bash]\nmodel: fast\n---\nCheck it.\n",
	);
	writeFileSync(join(agentDir, "agents", "notes.txt"), "not a definition");
});

afterEach(() => {
	rmSync(root, { recursive: true, force: true });
});

describe("readSubagentFiles", () => {
	it("lists a trusted project's definitions before the user's, with what their frontmatter says", () => {
		expect(readSubagentFiles(agentDir, { folder: project, trusted: true })).toEqual({
			userFolder: join(agentDir, "agents"),
			projectFolder: join(project, ".diffra", "agents"),
			files: [
				{
					name: "release-checker",
					description: "Checks a release",
					tools: ["read", "grep", "bash"],
					model: "fast",
					level: "project",
					path: join(project, ".diffra", "agents", "release-checker.md"),
					unreadable: false,
				},
				{
					name: "doc-writer",
					description: "Writes docs",
					tools: ["read", "edit"],
					model: "openai/gpt-6",
					level: "user",
					path: join(agentDir, "agents", "doc-writer.md"),
					unreadable: false,
				},
			],
		});
	});

	it("leaves an untrusted project's definitions out, as the CLI does", () => {
		const files = readSubagentFiles(agentDir, { folder: project, trusted: false });
		expect(files.projectFolder).toBeNull();
		expect(files.files.map(({ name }) => name)).toEqual(["doc-writer"]);
	});

	it("lists a file without frontmatter by its file name", () => {
		writeFileSync(join(agentDir, "agents", "broken.md"), "no frontmatter here");
		const broken = readSubagentFiles(agentDir, null).files.find(({ path }) => path.endsWith("broken.md"));
		expect(broken).toMatchObject({
			name: "broken",
			description: null,
			tools: null,
			model: null,
			level: "user",
			unreadable: true,
		});
	});
});
