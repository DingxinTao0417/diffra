// How a tool step reads in its row: a label ("Read", "Command") instead of the tool's name, the files it works
// on as tags, the rest of its arguments as one faint line, and what its result adds: the lines an edit
// changed, how a command ended, why a call failed.
import type { BrowserAction, TranscriptItem } from "../../../shared/session.ts";
import type { StringKey } from "../../../shared/strings.ts";
import { duration } from "../../time.ts";

type Translate = (key: StringKey, values?: Record<string, string>) => string;
type ToolItem = Extract<TranscriptItem, { kind: "tool" }>;

/** Something the row shows after the arguments, in a color that says how it went. */
export interface StepFact {
	text: string;
	tone: "ok" | "err" | "warn" | "faint";
}

/** The parts of a step row. `warning` marks a call that did not fail but did not finish either (a timeout). */
export interface StepText {
	label: string;
	tags: string[];
	arg: string;
	facts: StepFact[];
	error: string | null;
	warning: boolean;
}

/** The parts of a tool row, in the interface language. */
export function stepText(tool: ToolItem, t: Translate): StepText {
	const step = tool.step;
	const text: StepText = { label: "", tags: [], arg: "", facts: [], error: null, warning: false };
	switch (step.kind) {
		case "read":
			text.label = t("step.read");
			text.tags = [step.lines ? `${fileName(step.path)}:${step.lines}` : fileName(step.path)];
			break;
		case "skill":
			text.label = t("step.skill");
			text.tags = [step.name];
			break;
		case "write":
			text.label = t("step.write");
			text.tags = [fileName(step.path)];
			break;
		case "edit":
			text.label = t("step.edit");
			text.tags = [fileName(step.path)];
			if (step.change) {
				text.facts.push(
					{ text: `+${step.change.added}`, tone: "ok" },
					{ text: `−${step.change.removed}`, tone: "err" },
				);
			}
			break;
		case "command":
			text.label = t(step.shell === "powershell" ? "step.powershell" : "step.command");
			text.arg = firstLine(step.command);
			if (step.outcome?.kind === "timed-out") {
				text.facts.push({ text: t("step.timedOut", { seconds: String(step.outcome.seconds) }), tone: "warn" });
				text.warning = true;
			} else if (step.outcome?.kind === "exit" && step.outcome.code !== 0) {
				text.facts.push({ text: t("step.exit", { code: String(step.outcome.code) }), tone: "err" });
			} else if (tool.status === "done" && tool.durationMs !== null) {
				text.facts.push({ text: duration(tool.durationMs, t), tone: "faint" });
			}
			break;
		case "search":
			text.label = t("step.search");
			text.arg = `/${step.pattern}/`;
			break;
		case "find":
			text.label = t("step.find");
			text.arg = step.pattern;
			break;
		case "list":
			text.label = t("step.list");
			text.tags = [step.path];
			break;
		case "fetch":
			text.label = t("step.fetch");
			text.arg = step.url.replace(/^https?:\/\//, "");
			break;
		case "web-search":
			text.label = t("step.webSearch");
			text.arg = `“${step.query}”`;
			break;
		case "mcp":
			text.label = t("step.mcp");
			text.tags = [step.server];
			text.arg = `${step.tool} ${step.input}`.trim();
			break;
		case "script":
			text.label = t("step.script");
			text.arg = step.summary;
			break;
		case "tasks":
			text.label = t("step.tasks");
			text.arg = t("step.tasksSummary", {
				inProgress: String(step.inProgress),
				pending: String(step.pending),
				done: String(step.done),
			});
			break;
		case "code":
			text.label = t("step.code");
			text.arg = `${step.operation} ${step.subject}`.trim();
			break;
		case "terminal-read":
			text.label = t("step.readTerminal");
			text.tags = step.tab === null ? [] : [step.tab];
			text.arg = step.tab === null ? t("step.terminalTabs") : t("step.lastLines", { count: String(step.lines) });
			break;
		case "terminal-run":
			text.label = t("step.command");
			text.tags = step.tab === null ? [] : [t("step.inTab", { tab: step.tab })];
			text.arg = firstLine(step.command);
			break;
		case "browser":
			text.label = t("step.browser");
			text.arg = t(BROWSER_ARGS[step.action], { target: step.target ?? "", text: firstLine(step.text ?? "") });
			break;
		case "dev-server":
			text.label = t("step.devServer");
			text.tags = [step.name];
			text.arg =
				step.command === null ? "" : t("step.devServerReady", { command: step.command, port: String(step.port) });
			break;
		case "other": {
			const key = OTHER_LABELS[step.name];
			text.label = key ? t(key) : step.name;
			text.arg = step.summary;
			break;
		}
	}
	// A failed command says how it ended; other failed calls show the first line of their error.
	if (tool.status === "failed" && step.kind !== "command") text.error = firstLine(tool.output) || null;
	return text;
}

/** A tool's label by its name, for a subagent's calls, which come with their name and a summary only. */
export function toolLabel(name: string, t: Translate): string {
	if (name.startsWith("mcp__")) return t("step.mcp");
	const key = TOOL_LABELS[name] ?? OTHER_LABELS[name];
	return key ? t(key) : name;
}

// The built-in tools that have a step of their own, by tool name.
const TOOL_LABELS: Record<string, StringKey> = {
	read: "step.read",
	write: "step.write",
	edit: "step.edit",
	bash: "step.command",
	powershell: "step.powershell",
	grep: "step.search",
	find: "step.find",
	ls: "step.list",
	web_fetch: "step.fetch",
	web_search: "step.webSearch",
	codemode: "step.script",
	todo_write: "step.tasks",
	lsp: "step.code",
	// Diffra Desktop's own terminal and browser tools.
	terminal_read: "step.readTerminal",
	terminal_run: "step.command",
	browser_open: "step.browser",
	browser_read: "step.browser",
	browser_click: "step.browser",
	browser_type: "step.browser",
	browser_screenshot: "step.browser",
	browser_console: "step.browser",
	browser_network: "step.browser",
};

// What a browser step says it did, by its action.
const BROWSER_ARGS: Record<BrowserAction, StringKey> = {
	open: "step.browserOpen",
	read: "step.browserRead",
	click: "step.browserClick",
	type: "step.browserType",
	screenshot: "step.browserScreenshot",
	console: "step.browserConsole",
	network: "step.browserNetwork",
};

// Tools of the CLI's built-in extensions that have no step of their own, by tool name.
const OTHER_LABELS: Record<string, StringKey> = {
	bash_output: "step.commandOutput",
	task_stop: "step.stopTask",
	get_goal: "step.goal",
	update_goal: "step.goal",
	cron_create: "step.schedule",
	cron_list: "step.schedule",
	cron_delete: "step.schedule",
	loop_wakeup: "step.loop",
	enter_worktree: "step.worktree",
	exit_worktree: "step.worktree",
	tool_search: "step.toolSearch",
	ask_user_question: "step.questions",
	exit_plan_mode: "step.plan",
	// Diffra Desktop's own tool.
	show_pane: "step.showPane",
};

function fileName(path: string): string {
	return path.split("/").filter(Boolean).at(-1) ?? path;
}

function firstLine(text: string): string {
	return text.trim().split("\n")[0] ?? "";
}
