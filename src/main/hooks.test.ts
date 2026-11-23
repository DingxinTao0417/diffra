import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { parseHooks, readHooks } from "./hooks.ts";

let root: string;

beforeEach(() => {
	root = mkdtempSync(join(tmpdir(), "diffra-hooks-"));
});

afterEach(() => {
	rmSync(root, { recursive: true, force: true });
});

const write = (path: string, content: unknown) => {
	mkdirSync(join(path, ".."), { recursive: true });
	writeFileSync(path, JSON.stringify(content));
};

describe("parseHooks", () => {
	it("lists each group's hooks with their options, as the hooks extension reads them", () => {
		const warnings: string[] = [];
		const hooks = parseHooks(
			{
				PreToolUse: [
					{
						matcher: "Bash|Write",
						sequential: true,
						hooks: [{ type: "command", command: "~/hooks/guard-secrets.sh", timeout: 5000, name: "guard" }],
					},
				],
				PostToolUse: [
					{
						matcher: "edit",
						hooks: [
							{ type: "command", command: "npx prettier --write", async: true, statusMessage: "Formatting…" },
						],
					},
				],
				UserPromptSubmit: [{ hooks: [{ type: "http", url: "https://hooks.example/audit", once: true }] }],
				Stop: [{ hooks: [{ type: "prompt", prompt: "Did the tests pass?", model: "fast/model", timeout: 30 }] }],
			},
			"user",
			warnings,
		);
		expect(warnings).toEqual([]);
		expect(hooks).toEqual([
			{
				event: "PreToolUse",
				matcher: "Bash|Write",
				sequential: true,
				type: "command",
				target: "~/hooks/guard-secrets.sh",
				name: "guard",
				statusMessage: null,
				timeoutSeconds: 5,
				async: false,
				once: false,
				model: null,
				scope: "user",
			},
			expect.objectContaining({
				event: "PostToolUse",
				async: true,
				statusMessage: "Formatting…",
				timeoutSeconds: null,
			}),
			expect.objectContaining({ event: "UserPromptSubmit", type: "http", matcher: null, once: true }),
			expect.objectContaining({ event: "Stop", type: "prompt", model: "fast/model", timeoutSeconds: 30 }),
		]);
	});

	it("warns about what the hooks extension skips", () => {
		const warnings: string[] = [];
		expect(
			parseHooks(
				{
					Notification: [],
					Nope: [],
					Stop: "x",
					SessionStart: [{ matcher: "*" }, { hooks: [null, { type: "shell" }, { type: "http" }] }],
				},
				"project",
				warnings,
			),
		).toEqual([]);
		expect(warnings).toEqual([
			'Hook event "Notification" is not supported by diffra; its hooks are ignored.',
			"Invalid hook event name: Nope",
			"Hooks for Stop must be an array of matcher groups.",
			'A SessionStart hook group without a "hooks" array was skipped.',
			"A SessionStart hook that is not an object was skipped.",
			'A SessionStart hook with unknown type "shell" was skipped.',
			"A SessionStart http hook without its url was skipped.",
		]);
		expect(parseHooks([], "user", warnings)).toEqual([]);
		expect(warnings.at(-1)).toBe('The "hooks" setting must be an object of event names.');
	});
});

describe("readHooks", () => {
	it("lists the project's hooks first, marks an untrusted project's, and reads disableAllHooks", () => {
		const agentDir = join(root, "agent");
		const project = join(root, "project");
		write(join(agentDir, "settings.json"), {
			disableAllHooks: true,
			hooks: { SessionStart: [{ hooks: [{ type: "command", command: "git fetch --quiet", async: true }] }] },
		});
		write(join(project, ".diffra", "settings.json"), {
			disableAllHooks: false,
			hooks: { Stop: [{ hooks: [{ type: "prompt", prompt: "Did the tests pass?" }] }] },
		});
		const trusted = readHooks(agentDir, { folder: project, trusted: true, decided: true });
		expect(trusted.hooks.map(({ event, scope }) => [event, scope])).toEqual([
			["Stop", "project"],
			["SessionStart", "user"],
		]);
		expect(trusted.disabled).toBe(false);
		expect(trusted.project).toEqual({
			folder: project,
			file: join(project, ".diffra", "settings.json"),
			trusted: true,
		});
		const untrusted = readHooks(agentDir, { folder: project, trusted: false, decided: false });
		expect(untrusted.hooks).toHaveLength(2);
		expect(untrusted.disabled).toBe(true);
		expect(readHooks(agentDir, null).hooks.map(({ event }) => event)).toEqual(["SessionStart"]);
	});
});
