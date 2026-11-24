import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { callTarget, endStep, fullOutputPath, isOutputFile, outputCut, startStep } from "./transcript-steps.ts";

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

	it("names what the other browser tools act on and give: history, keys, options, waits, code, files, sizes", () => {
		const step = (name: string, args: unknown) => {
			const started = startStep(name, args, CWD);
			return started.kind === "browser" ? [started.action, started.target, started.text] : started;
		};
		expect(step("browser_navigate", { action: "back" })).toEqual(["back", null, null]);
		expect(step("browser_navigate", { action: "sideways" })).toEqual(["reload", null, null]);
		expect(step("browser_hover", { ref: "e3" })).toEqual(["hover", "e3", null]);
		expect(step("browser_press_key", { key: "Control+A", ref: "e2" })).toEqual(["press", "e2", "Control+A"]);
		expect(step("browser_press_key", { key: "Escape" })).toEqual(["press", null, "Escape"]);
		expect(step("browser_select", { ref: "e5", values: ["Large", 3, "Red"] })).toEqual([
			"select",
			"e5",
			"Large, Red",
		]);
		expect(step("browser_wait", { text_gone: "Loading" })).toEqual(["wait", null, "Loading"]);
		expect(step("browser_wait", { seconds: 2 })).toEqual(["wait", null, "2s"]);
		expect(step("browser_evaluate", { expression: "window.app.state" })).toEqual([
			"evaluate",
			null,
			"window.app.state",
		]);
		expect(step("browser_upload", { ref: "e7", paths: ["a.png", "b.txt"] })).toEqual([
			"upload",
			"e7",
			"a.png, b.txt",
		]);
		expect(step("browser_drag", { from: "e1", to: "e9" })).toEqual(["drag", "e1 → e9", null]);
		expect(step("browser_resize", { width: 375, height: 812 })).toEqual(["resize", null, "375×812"]);
		expect(step("browser_resize", {})).toEqual(["resize-back", null, null]);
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

describe("outputCut", () => {
	// What the SDK's tools put in their details when they cut their output (truncate.ts in the SDK).
	const truncation = (fields: Record<string, number>) => ({
		truncation: { truncated: true, truncatedBy: "lines", lastLinePartial: false, ...fields },
	});

	it("is nothing for an output the row shows in full", () => {
		expect(outputCut(undefined, "short")).toBeNull();
		expect(outputCut({ truncation: { truncated: false, totalLines: 3, outputLines: 3 } }, "a\nb\nc")).toBeNull();
		expect(outputCut({ patch: "@@" }, "x".repeat(8000))).toBeNull();
	});

	it("says how many lines the tool left out, from the SDK's truncation details", () => {
		const details = truncation({ totalLines: 12_345, outputLines: 2000, totalBytes: 90_000, outputBytes: 7000 });
		expect(outputCut(details, "x".repeat(7000))).toEqual({
			tool: { unit: "lines", hidden: 10_345, total: 12_345 },
			characters: 0,
			full: false,
		});
	});

	it("says how many bytes of one over-long line the tool left out", () => {
		const details = truncation({ totalLines: 1, outputLines: 1, totalBytes: 200_000, outputBytes: 51_200 });
		expect(outputCut(details, "short")?.tool).toEqual({ unit: "bytes", hidden: 148_800, total: 200_000 });
	});

	it("says how many characters the row's own limit leaves out, and both cuts when both happened", () => {
		expect(outputCut(undefined, "x".repeat(8001))).toEqual({ tool: null, characters: 1, full: false });
		const details = {
			...truncation({ totalLines: 3000, outputLines: 2000, totalBytes: 14_000, outputBytes: 9900 }),
			fullOutputPath: join(tmpdir(), "diffra-bash-0123456789abcdef.log"),
		};
		expect(outputCut(details, "x".repeat(9900))).toEqual({
			tool: { unit: "lines", hidden: 1000, total: 3000 },
			characters: 1900,
			full: true,
		});
	});

	it("knows the SDK kept the whole output in a file even when it does not say how much it cut", () => {
		expect(outputCut({ server: "db", tool: "query", fullOutputPath: "/tmp/x.txt" }, "rows")).toEqual({
			tool: null,
			characters: 0,
			full: true,
		});
		expect(fullOutputPath({ fullOutputPath: "/tmp/x.txt" })).toBe("/tmp/x.txt");
		expect(fullOutputPath({ fullOutputPath: 3 })).toBeUndefined();
		expect(fullOutputPath(undefined)).toBeUndefined();
	});
});

describe("isOutputFile", () => {
	it("takes the SDK's output files in the system's temporary folder and nothing else", () => {
		expect(isOutputFile(join(tmpdir(), "diffra-bash-0123456789abcdef.log"))).toBe(true);
		expect(isOutputFile(join(tmpdir(), "diffra-mcp-0123456789abcdef.txt"))).toBe(true);
		expect(isOutputFile(join(tmpdir(), "diffra-web-fetch-0123456789abcdef.txt"))).toBe(true);
		// A session file from elsewhere can name any path as a step's full output.
		expect(isOutputFile(join(tmpdir(), "diffra-bash-0123456789abcdef.exe"))).toBe(false);
		expect(isOutputFile(join(tmpdir(), "notes.txt"))).toBe(false);
		expect(isOutputFile(join(tmpdir(), "nested", "diffra-bash-0123456789abcdef.log"))).toBe(false);
		expect(isOutputFile(join(CWD, "diffra-bash-0123456789abcdef.log"))).toBe(false);
		expect(isOutputFile(join(tmpdir(), "..", "diffra-bash-0123456789abcdef.log"))).toBe(false);
	});
});

describe("callTarget", () => {
	it("names what a call works on as soon as the arguments written so far say", () => {
		expect(callTarget({}, CWD)).toBe("");
		expect(callTarget({ path: "" }, CWD)).toBe("");
		expect(callTarget({ path: join(CWD, "src", "a") }, CWD)).toBe("src/a");
		expect(callTarget({ path: join(CWD, "src", "a.ts"), content: "x".repeat(50_000) }, CWD)).toBe("src/a.ts");
		expect(callTarget({ file_path: resolve("/other/b.ts") }, CWD)).toBe(resolve("/other/b.ts"));
		expect(callTarget({ command: "npm test\n--watch" }, CWD)).toBe("npm test");
		expect(callTarget({ pattern: "TODO" }, CWD)).toBe("TODO");
		expect(callTarget({ count: 3 }, CWD)).toBe("");
		expect(callTarget(undefined, CWD)).toBe("");
	});
});
