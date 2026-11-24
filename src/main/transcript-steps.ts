// The step a tool call is in the transcript: what it works on, read from its arguments and its result, so its
// row reads "Read sdk.ts:1-120" or "Command npm test · exit 1" instead of the tool's name and raw arguments.
// Tool arguments come from the model and results from the tool, both typed loosely by the SDK: every field is
// checked before it is used.
import { basename, dirname, isAbsolute, relative } from "node:path";
import { formatReadLineRange } from "@diffra-ai/cli";
import { parseUnifiedDiff } from "../shared/diff.ts";
import type { BrowserAction, CommandOutcome, EditDiff, Task, ToolStep } from "../shared/session.ts";
import {
	BROWSER_CLICK_TOOL_NAME,
	BROWSER_CONSOLE_TOOL_NAME,
	BROWSER_NETWORK_TOOL_NAME,
	BROWSER_OPEN_TOOL_NAME,
	BROWSER_READ_TOOL_NAME,
	BROWSER_SCREENSHOT_TOOL_NAME,
	BROWSER_TYPE_TOOL_NAME,
} from "./browser-tools.ts";
import { TERMINAL_READ_LINES, TERMINAL_READ_TOOL_NAME, TERMINAL_RUN_TOOL_NAME } from "./desktop-tools.ts";

/** The step a call to `name` with `args` starts as; paths inside `cwd` become relative to it. */
export function startStep(name: string, args: unknown, cwd: string): ToolStep {
	const value = (key: string) => stringField(args, key) ?? "";
	switch (name) {
		case "read": {
			const path = value("path");
			// The model loads a skill by reading its SKILL.md.
			if (basename(path).toLowerCase() === "skill.md") return { kind: "skill", name: basename(dirname(path)) };
			const range = formatReadLineRange(field(args, "offset"), field(args, "limit"));
			return { kind: "read", path: shortPath(path, cwd), lines: range === "" ? null : range.slice(1) };
		}
		case "write":
			return { kind: "write", path: shortPath(value("path"), cwd) };
		case "edit":
			return { kind: "edit", path: shortPath(value("path"), cwd), change: null };
		case "bash":
		case "powershell":
			return { kind: "command", shell: name, command: value("command"), outcome: null };
		case "grep":
			return { kind: "search", pattern: value("pattern") };
		case "find":
			return { kind: "find", pattern: value("pattern") };
		case "ls":
			return { kind: "list", path: shortPath(value("path"), cwd) || "." };
		case "web_fetch":
			return { kind: "fetch", url: value("url") };
		case "web_search":
			return { kind: "web-search", query: value("query") };
		case "codemode":
			return { kind: "script", summary: firstLine(value("code")) };
		case "todo_write":
			return tasks(field(args, "todos"));
		case "lsp":
			return {
				kind: "code",
				operation: value("operation"),
				subject: stringField(args, "query") ?? shortPath(value("filePath"), cwd),
			};
		case TERMINAL_READ_TOOL_NAME: {
			const lines = field(args, "lines");
			return {
				kind: "terminal-read",
				tab: stringField(args, "tab") ?? null,
				lines: typeof lines === "number" ? lines : TERMINAL_READ_LINES,
			};
		}
		case TERMINAL_RUN_TOOL_NAME:
			return { kind: "terminal-run", tab: stringField(args, "tab") ?? null, command: value("command") };
		case BROWSER_OPEN_TOOL_NAME: {
			const server = stringField(args, "server");
			if (server !== undefined) return { kind: "dev-server", name: server, command: null, port: null };
			return { kind: "browser", action: "open", target: pageAddress(value("url")), text: null };
		}
		case BROWSER_CLICK_TOOL_NAME:
			return { kind: "browser", action: "click", target: value("ref"), text: null };
		case BROWSER_TYPE_TOOL_NAME:
			return { kind: "browser", action: "type", target: value("ref"), text: value("text") };
	}
	const action = BROWSER_ACTIONS[name];
	if (action) return { kind: "browser", action, target: null, text: null };
	// MCP tools are registered as mcp__<server>__<tool>.
	const mcp = /^mcp__(.+?)__(.+)$/.exec(name);
	if (mcp?.[1] && mcp[2]) return { kind: "mcp", server: mcp[1], tool: mcp[2], input: inputText(args) };
	return { kind: "other", name, summary: summarize(args) };
}

/** The step once its call returned: an edit adds its diff, a command how it ended, a terminal run its tab. */
export function endStep(step: ToolStep, details: unknown, output: string): ToolStep {
	if (step.kind === "edit") return { ...step, change: editChange(details) };
	if (step.kind === "command") return { ...step, outcome: commandOutcome(output) };
	if (step.kind === "terminal-run") return { ...step, tab: stringField(details, "tab") ?? step.tab };
	if (step.kind === "browser") {
		const url = stringField(details, "url");
		const target = stringField(details, "target") ?? (step.action === "open" && url ? pageAddress(url) : null);
		return target ? { ...step, target } : step;
	}
	if (step.kind === "dev-server") {
		const port = Number(stringField(details, "port"));
		return { ...step, command: stringField(details, "command") ?? null, port: Number.isInteger(port) ? port : null };
	}
	return step;
}

// The browser tools whose step names only what they do, by tool name.
const BROWSER_ACTIONS: Record<string, BrowserAction> = {
	[BROWSER_READ_TOOL_NAME]: "read",
	[BROWSER_SCREENSHOT_TOOL_NAME]: "screenshot",
	[BROWSER_CONSOLE_TOOL_NAME]: "console",
	[BROWSER_NETWORK_TOOL_NAME]: "network",
};

// A page's address as a step names it: without the scheme.
function pageAddress(url: string): string {
	return url.replace(/^https?:\/\//, "");
}

// One line for a call's arguments: the argument that best names what it works on.
function summarize(args: unknown): string {
	for (const name of SUMMARY_ARGS) {
		const value = stringField(args, name);
		if (value !== undefined && value.trim() !== "") return firstLine(value);
	}
	return "";
}

// The argument that best names what a tool call works on, in order of preference.
const SUMMARY_ARGS = ["command", "path", "file_path", "pattern", "query", "url", "description"];
const LINE_LIMIT = 200;

function firstLine(text: string): string {
	const line = text.trim().split("\n")[0] ?? "";
	return line.length > LINE_LIMIT ? `${line.slice(0, LINE_LIMIT)}…` : line;
}

// Rows keep the end of long output: that is where commands report how they ended.
const OUTPUT_LIMIT = 8000;

/** The end of a long output, as step rows keep it. */
export function tail(text: string): string {
	return text.length > OUTPUT_LIMIT ? text.slice(-OUTPUT_LIMIT) : text;
}

/** The text parts of a tool result or partial result, joined (trust boundary: the SDK types them as `any`). */
export function contentText(result: unknown): string {
	const content = field(result, "content");
	if (!Array.isArray(content)) return "";
	const parts: unknown[] = content;
	return parts.map((part) => stringField(part, "text") ?? "").join("");
}

/** A field of a value the SDK types loosely (tool arguments, results, details), or undefined. */
export function field(value: unknown, name: string): unknown {
	return typeof value === "object" && value !== null ? new Map(Object.entries(value)).get(name) : undefined;
}

/** A string field of a value the SDK types loosely, or undefined. */
export function stringField(value: unknown, name: string): string | undefined {
	const found = field(value, name);
	return typeof found === "string" ? found : undefined;
}

/** `path` relative to `cwd` when it is inside it, with forward slashes. */
export function shortPath(path: string, cwd: string): string {
	if (!isAbsolute(path)) return path.replaceAll("\\", "/");
	const inside = relative(cwd, path);
	if (inside === "") return ".";
	return inside.startsWith("..") || isAbsolute(inside) ? path : inside.replaceAll("\\", "/");
}

function tasks(todos: unknown): ToolStep {
	const counts = { inProgress: 0, pending: 0, done: 0 };
	const list: Task[] = [];
	for (const todo of Array.isArray(todos) ? todos : []) {
		const status = field(todo, "status");
		const text = firstLine(stringField(todo, "content") ?? "");
		if (status === "in_progress") {
			counts.inProgress += 1;
			list.push({ text, status: "in-progress" });
		} else if (status === "completed") {
			counts.done += 1;
			list.push({ text, status: "done" });
		} else {
			counts.pending += 1;
			list.push({ text, status: "pending" });
		}
	}
	return { kind: "tasks", ...counts, tasks: list };
}

// An MCP call's arguments as `name="value"` pairs, the way the board shows them.
function inputText(args: unknown): string {
	if (typeof args !== "object" || args === null) return "";
	const pairs = Object.entries(args).map(([name, value]) => `${name}=${JSON.stringify(value) ?? ""}`);
	return firstLine(pairs.join(" "));
}

function editChange(details: unknown): EditDiff | null {
	const patch = field(details, "patch");
	if (typeof patch !== "string") return null;
	const diff = parseUnifiedDiff(patch);
	let added = 0;
	let removed = 0;
	for (const line of patch.split("\n")) {
		if (line.startsWith("+") && !line.startsWith("+++")) added += 1;
		if (line.startsWith("-") && !line.startsWith("---")) removed += 1;
	}
	return { added, removed, diff };
}

// The shell tools say how a command ended only in their text: "Command exited with code 1" when it failed,
// "Command timed out after 120 seconds" when it ran too long.
function commandOutcome(output: string): CommandOutcome | null {
	const timedOut = /Command timed out after (\d+) seconds/.exec(output);
	if (timedOut?.[1]) return { kind: "timed-out", seconds: Number(timedOut[1]) };
	const exit = /Command exited with code (\d+)/.exec(output);
	return exit?.[1] ? { kind: "exit", code: Number(exit[1]) } : null;
}
