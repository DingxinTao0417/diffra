// How a tool step reads in its row: a label ("Read", "Command") instead of the tool's name, the files it works
// on as tags, the rest of its arguments as one faint line, and what its result adds: the lines an edit
// changed, how a command ended, why a call failed, how long it took. And how a finished group of steps reads as
// one line: what it did, counted by kind of work.
import type { BrowserAction, DesignAction, TranscriptItem } from "../../../shared/session.ts";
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
		case "design":
			text.label = t("step.design");
			text.tags = step.name === "" ? [] : [step.name];
			text.arg =
				step.action !== "read" || step.name !== ""
					? t(DESIGN_ARGS[step.action])
					: step.resource === null
						? t("step.designList")
						: t("step.designResource", { resource: step.resource });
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
	// A finished step says how long it took once that is a second; a command that ended well says so however quick
	// it was, and one that ran out of time already names its limit.
	const quickCommand = step.kind === "command" && tool.status === "done" && text.facts.length === 0;
	if (tool.status !== "running" && tool.durationMs !== null && !text.warning) {
		if (tool.durationMs >= 1000 || quickCommand)
			text.facts.push({ text: duration(tool.durationMs, t), tone: "faint" });
	}
	return text;
}

/**
 * What a finished group of steps did, by kind of work in the order each first occurred: "Read 3 files, searched 2
 * times, ran 1 command, edited 2 files". Reading and editing count files, the others calls.
 */
export function groupSummary(tools: ToolItem[], t: Translate): string {
	const counts = new Map<Work, Set<string>>();
	for (const tool of tools) {
		const { work, subject } = workOf(tool);
		const subjects = counts.get(work) ?? new Set<string>();
		subjects.add(subject);
		counts.set(work, subjects);
	}
	const parts = [...counts].map(([work, subjects]) =>
		subjects.size === 1 ? t(WORK_KEYS[work].one) : t(WORK_KEYS[work].many, { count: String(subjects.size) }),
	);
	const summary = parts.join(t("transcript.listSeparator"));
	// The parts read as the middle of a sentence; the first one starts it.
	return summary.charAt(0).toUpperCase() + summary.slice(1);
}

type Work = "read" | "search" | "command" | "edit" | "web" | "browser" | "mcp" | "other";

const WORK_KEYS: Record<Work, { one: StringKey; many: StringKey }> = {
	read: { one: "group.readOne", many: "group.read" },
	search: { one: "group.searchOne", many: "group.search" },
	command: { one: "group.commandOne", many: "group.command" },
	edit: { one: "group.editOne", many: "group.edit" },
	web: { one: "group.webOne", many: "group.web" },
	browser: { one: "group.browserOne", many: "group.browser" },
	mcp: { one: "group.mcpOne", many: "group.mcp" },
	other: { one: "group.otherOne", many: "group.other" },
};

// The kind of work a step is, and what tells its work apart from another step's of that kind: the file for reading
// and editing (the same file read twice is one file), the call itself for the rest.
function workOf(tool: ToolItem): { work: Work; subject: string } {
	const step = tool.step;
	switch (step.kind) {
		case "read":
			return { work: "read", subject: step.path };
		case "skill":
			return { work: "read", subject: `skill:${step.name}` };
		case "edit":
		case "write":
			return { work: "edit", subject: step.path };
		case "search":
		case "find":
		case "list":
			return { work: "search", subject: tool.id };
		case "command":
		case "terminal-run":
			return { work: "command", subject: tool.id };
		case "fetch":
		case "web-search":
			return { work: "web", subject: tool.id };
		case "browser":
		case "dev-server":
			return { work: "browser", subject: tool.id };
		case "mcp":
			return { work: "mcp", subject: tool.id };
		default:
			return { work: "other", subject: tool.id };
	}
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
	browser_navigate: "step.browser",
	browser_hover: "step.browser",
	browser_press_key: "step.browser",
	browser_select: "step.browser",
	browser_wait: "step.browser",
	browser_evaluate: "step.browser",
	browser_upload: "step.browser",
	browser_drag: "step.browser",
	browser_resize: "step.browser",
	design_write: "step.design",
	design_edit: "step.design",
	design_read: "step.design",
	design_screenshot: "step.design",
};

// What a design step says it did, by its action.
const DESIGN_ARGS: Record<DesignAction, StringKey> = {
	write: "step.designWrite",
	edit: "step.designEdit",
	read: "step.designRead",
	screenshot: "step.designScreenshot",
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
	back: "step.browserBack",
	forward: "step.browserForward",
	reload: "step.browserReload",
	hover: "step.browserHover",
	press: "step.browserPress",
	select: "step.browserSelect",
	wait: "step.browserWait",
	evaluate: "step.browserEvaluate",
	upload: "step.browserUpload",
	drag: "step.browserDrag",
	resize: "step.browserResize",
	"resize-back": "step.browserResizeBack",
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
	// Diffra Desktop's own tools.
	show_pane: "step.showPane",
	show_visual: "step.visual",
};

function fileName(path: string): string {
	return path.split("/").filter(Boolean).at(-1) ?? path;
}

function firstLine(text: string): string {
	return text.trim().split("\n")[0] ?? "";
}
