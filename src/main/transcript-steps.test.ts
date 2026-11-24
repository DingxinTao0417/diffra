import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { endStep, startStep } from "./transcript-steps.ts";

const CWD = resolve("/work/project");

describe("startStep", () => {
	it("names what the built-in tools work on, with paths relative to the session's folder", () => {
		expect(startStep("read", { path: join(CWD, "src", "sdk.ts"), offset: 1, limit: 120 }, CWD)).toEqual({
			kind: "read",
			path: "src/sdk.ts",
			lines: "1-120",
		});
		expect(startStep("read", { path: resolve("/other/a.ts") }, CWD)).toEqual({
			kind: "read",
			path: resolve("/other/a.ts"),
			lines: null,
		});
		expect(startStep("read", { path: join(CWD, ".diffra", "skills", "review", "SKILL.md") }, CWD)).toEqual({
			kind: "skill",
			name: "review",
		});
		expect(startStep("write", { path: "docs/desktop.md", content: "x" }, CWD)).toEqual({
			kind: "write",
			path: "docs/desktop.md",
		});
		expect(startStep("edit", { path: "todo.js", edits: [] }, CWD)).toEqual({
			kind: "edit",
			path: "todo.js",
			change: null,
		});
		expect(startStep("bash", { command: "npm test" }, CWD)).toEqual({
			kind: "command",
			shell: "bash",
			command: "npm test",
			outcome: null,
		});
		expect(startStep("powershell", { command: "Get-ChildItem dist" }, CWD)).toMatchObject({ shell: "powershell" });
		expect(startStep("grep", { pattern: "ctx\\.ui\\.custom" }, CWD)).toEqual({
			kind: "search",
			pattern: "ctx\\.ui\\.custom",
		});
		expect(startStep("find", { pattern: "src/**/*.js" }, CWD)).toEqual({ kind: "find", pattern: "src/**/*.js" });
		expect(startStep("ls", {}, CWD)).toEqual({ kind: "list", path: "." });
		expect(startStep("ls", { path: CWD }, CWD)).toEqual({ kind: "list", path: "." });
	});

	it("names what the CLI's extension tools and MCP tools work on", () => {
		expect(startStep("web_fetch", { url: "https://electronjs.org/docs", prompt: "x" }, CWD)).toEqual({
			kind: "fetch",
			url: "https://electronjs.org/docs",
		});
		expect(startStep("web_search", { query: "electron safeStorage" }, CWD)).toEqual({
			kind: "web-search",
			query: "electron safeStorage",
		});
		expect(startStep("codemode", { code: "// 3 calls in parallel\nawait x" }, CWD)).toEqual({
			kind: "script",
			summary: "// 3 calls in parallel",
		});
		expect(
			startStep(
				"todo_write",
				{
					todos: [
						{ content: "a", status: "in_progress", id: "1" },
						{ content: "b", status: "pending", id: "2" },
						{ content: "c", status: "pending", id: "3" },
						{ content: "d", status: "completed", id: "4" },
					],
				},
				CWD,
			),
		).toEqual({
			kind: "tasks",
			inProgress: 1,
			pending: 2,
			done: 1,
			tasks: [
				{ text: "a", status: "in-progress" },
				{ text: "b", status: "pending" },
				{ text: "c", status: "pending" },
				{ text: "d", status: "done" },
			],
		});
		expect(startStep("lsp", { operation: "findReferences", query: "createAgentSession" }, CWD)).toEqual({
			kind: "code",
			operation: "findReferences",
			subject: "createAgentSession",
		});
		expect(startStep("mcp__github__create_issue", { title: "Desktop: MCP page" }, CWD)).toEqual({
			kind: "mcp",
			server: "github",
			tool: "create_issue",
			input: 'title="Desktop: MCP page"',
		});
		expect(startStep("deploy", { description: "Ship it\nnow" }, CWD)).toEqual({
			kind: "other",
			name: "deploy",
			summary: "Ship it",
		});
	});

	it("names the tab Diffra Desktop's terminal tools read and run in", () => {
		expect(startStep("terminal_read", { tab: "pwsh 1", lines: 80 }, CWD)).toEqual({
			kind: "terminal-read",
			tab: "pwsh 1",
			lines: 80,
		});
		expect(startStep("terminal_read", {}, CWD)).toEqual({ kind: "terminal-read", tab: null, lines: 40 });
		expect(startStep("terminal_run", { command: "git push", tab: "pwsh 1" }, CWD)).toEqual({
			kind: "terminal-run",
			tab: "pwsh 1",
			command: "git push",
		});
	});

	it("names what Diffra Desktop's browser tools open, act on and read", () => {
		expect(startStep("browser_open", { url: "http://localhost:5173/login" }, CWD)).toEqual({
			kind: "browser",
			action: "open",
			target: "localhost:5173/login",
			text: null,
		});
		expect(startStep("browser_open", { server: "web" }, CWD)).toEqual({
			kind: "dev-server",
			name: "web",
			command: null,
			port: null,
		});
		expect(startStep("browser_click", { ref: "e4" }, CWD)).toEqual({
			kind: "browser",
			action: "click",
			target: "e4",
			text: null,
		});
		expect(startStep("browser_type", { ref: "e1", text: "me@example.com" }, CWD)).toMatchObject({
			action: "type",
			target: "e1",
			text: "me@example.com",
		});
		for (const [name, action] of [
			["browser_read", "read"],
			["browser_screenshot", "screenshot"],
			["browser_console", "console"],
			["browser_network", "network"],
		]) {
			expect(startStep(name ?? "", { tab: "b2" }, CWD)).toEqual({
				kind: "browser",
				action,
				target: null,
				text: null,
			});
		}
	});

	it("reads arguments the model got wrong as empty", () => {
		expect(startStep("read", "nonsense", CWD)).toEqual({ kind: "read", path: "", lines: null });
		expect(startStep("todo_write", { todos: "x" }, CWD)).toEqual({
			kind: "tasks",
			inProgress: 0,
			pending: 0,
			done: 0,
			tasks: [],
		});
		expect(startStep("deploy", null, CWD)).toEqual({ kind: "other", name: "deploy", summary: "" });
	});
});

describe("endStep", () => {
	it("adds an edit's lines and diff from its patch", () => {
		const patch = "--- a/todo.js\n+++ b/todo.js\n@@ -19,1 +19,2 @@\n-return index\n+return todo.id\n+// done\n";
		const step = endStep({ kind: "edit", path: "todo.js", change: null }, { diff: "", patch }, "");
		expect(step).toMatchObject({ kind: "edit", change: { added: 2, removed: 1 } });
		expect(step.kind === "edit" && step.change?.diff.lines).toEqual([
			{ kind: "del", number: 19, text: "return index" },
			{ kind: "add", number: 19, text: "return todo.id" },
			{ kind: "add", number: 20, text: "// done" },
		]);
		expect(endStep({ kind: "edit", path: "todo.js", change: null }, undefined, "")).toMatchObject({ change: null });
	});

	it("reads how a command ended from the shell tool's text", () => {
		const command = { kind: "command", shell: "bash", command: "npm test", outcome: null } as const;
		expect(endStep(command, undefined, "1 failed\n\nCommand exited with code 1")).toMatchObject({
			outcome: { kind: "exit", code: 1 },
		});
		expect(endStep(command, undefined, "…\n\nCommand timed out after 120 seconds")).toMatchObject({
			outcome: { kind: "timed-out", seconds: 120 },
		});
		expect(endStep(command, undefined, "ok")).toMatchObject({ outcome: null });
	});

	it("names the element a browser tool acted on, the page it opened, and the dev server's command and port", () => {
		const click = { kind: "browser", action: "click", target: "e4", text: null } as const;
		expect(endStep(click, { tab: "b1", target: "“Sign in”" }, "")).toEqual({
			...click,
			target: "“Sign in”",
		});
		expect(endStep(click, { tab: "b1" }, "")).toEqual(click);
		const open = { kind: "browser", action: "open", target: "localhost:5173", text: null } as const;
		expect(endStep(open, { tab: "b1", url: "http://localhost:5173/" }, "")).toEqual({
			...open,
			target: "localhost:5173/",
		});
		const server = { kind: "dev-server", name: "web", command: null, port: null } as const;
		expect(
			endStep(server, { tab: "b1", url: "http://localhost:5173/", command: "npm run dev", port: "5173" }, ""),
		).toEqual({ ...server, command: "npm run dev", port: 5173 });
		expect(endStep(server, { server: "web" }, "")).toEqual(server);
	});

	it("names the new tab a terminal run opened", () => {
		const run = { kind: "terminal-run", tab: null, command: "npm run dev" } as const;
		expect(endStep(run, { tab: "bash 2", end: "timeout" }, "")).toEqual({ ...run, tab: "bash 2" });
		expect(endStep(run, undefined, "")).toEqual(run);
	});
});
