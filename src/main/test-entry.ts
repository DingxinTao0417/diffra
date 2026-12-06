// Main process entry for the end-to-end tests: the app with the faux models from @diffra-ai/ai, fake
// providers whose sign-ins run every step the sign-in dialog shows, system dialogs answered from the
// environment (DIFFRA_E2E_FOLDER for the folder picker, DIFFRA_E2E_SAVE_DIR for exports, DIFFRA_E2E_IMPORT for
// the file to import), deletions that remove the files instead of filling the user's system trash, browser
// links, opened files, files shown in the file manager, GUI editors, copied text and system notifications recorded
// instead of shown, started or copied (images too), and a test extension whose commands
// ask what extensions can ask (/e2e-pick, /e2e-confirm, /e2e-input, /e2e-editor, /e2e-approval <case>,
// /e2e-two, /e2e-later) and sets a status and a widget for the overview card (/e2e-status), with a tool that returns
// images (e2e_screens, as a browser's screenshots would come). DIFFRA_E2E_NO_MODELS
// leaves the faux models out, for the "no models yet" state, and DIFFRA_E2E_SLOW_START slows sessions down as they start.
// git runs for real (tests make their repositories and remotes in temporary folders); gh never does: a fake gh
// answers sign-in status, `pr create`, `pr view` (a pull request with one failing check) and `pr merge`, and
// DIFFRA_E2E_GH (or `diffraE2eGh.mode` at run time) makes it missing or signed out. Terminal tabs run real shells
// with a home folder of their own in the test's folder (no shell reads the user's profile), and the gh sign-in
// terminal runs a fake gh script there instead of gh; $VISUAL names a fake nano there too, so a terminal editor
// opens in a Terminal tab without starting a real editor. The browser reaches no site off this machine: `*.test`
// hosts resolve to 127.0.0.1, where the tests serve their pages, and every other name but localhost fails to resolve.
// The app shell's system parts are recorders the tests read and drive through globals: the tray's menu (no icon is
// made), the login item (no real one is set), the question before quitting (answered "quit" unless a test says
// otherwise), the release feed (a fake update the test offers; installing is recorded, nothing is downloaded or run)
// and problem reports (recorded, never uploaded). DIFFRA_E2E_FRESH starts with an empty agent folder, for the
// first-run setup. Sessions started without a folder run in `default-folder` next to the agent folder, in the test's
// own folder: nothing is ever made in the user's documents.
// electron-vite builds it only in e2e mode; it is never packaged.
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import {
	type Api,
	type AssistantMessage,
	type AssistantMessageEventStream,
	calculateCost,
	createAssistantMessageEventStream,
	type FauxModelDefinition,
	fauxAssistantMessage,
	fauxText,
	fauxThinking,
	fauxToolCall,
	type JsonObject,
	type Model,
	type OAuthCredential,
	type Provider,
	type ProviderAuth,
	type TranscriptContext,
} from "@diffra-ai/ai";
import { type ApprovalRequest, defineTool, type InlineExtension, type ToolCallApproval } from "@diffra-ai/cli";
import { app, type MenuItemConstructorOptions } from "electron";
import { Type } from "typebox";
import type { QuitQuestion } from "../shared/app-shell.ts";
import type { ReportFile } from "../shared/support.ts";
import { startApp } from "./app.ts";
import { COMMIT_MESSAGE_PROMPT } from "./commit-message.ts";
import { logoPng } from "./logo-png.ts";
import type { Notice } from "./notifications.ts";
import { fakeProvider, makeFauxTheDefault } from "./test-support.ts";
import { TODO_PROMPT_PROMPT, TODO_TITLE_PROMPT } from "./todo-writing.ts";
import { runTool, type ToolResult, type ToolRun, type ToolRunner } from "./tool-runner.ts";
import type { UpdateFound } from "./updater.ts";

// Sessions write to the agent folder; the tests must never touch the user's real ~/.diffra.
const agentDir = process.env.DIFFRA_CODING_AGENT_DIR;
if (!agentDir) throw new Error("Set DIFFRA_CODING_AGENT_DIR to a temporary folder.");
// No catalog refreshes over the network.
process.env.DIFFRA_OFFLINE = "1";
// The Browser pane's pages: `*.test` sites are the tests' own server on 127.0.0.1; no other name resolves.
app.commandLine.appendSwitch(
	"host-resolver-rules",
	"MAP *.test 127.0.0.1, MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1, EXCLUDE [::1]",
);

// Sessions start with the faux model unless a test picks another; a relaunch keeps what the last run set.
if (!existsSync(join(agentDir, "settings.json")) && !process.env.DIFFRA_E2E_FRESH) makeFauxTheDefault(agentDir);

// Terminal tabs' home, next to the agent folder in the test's folder, with the fake gh the sign-in terminal runs.
const terminalHome = join(dirname(agentDir), "terminal-home");
const fakeGhScript = join(terminalHome, "fake-gh");
mkdirSync(terminalHome, { recursive: true });
writeFileSync(fakeGhScript, '#!/bin/sh\necho "fake gh: $*"\n', { mode: 0o755 });
// The external editor when a test sets none: a script named nano, so it opens as a terminal editor and prints its
// arguments. It beats the machine's own $VISUAL and $EDITOR (the launcher hides them as well).
const fakeNano = join(terminalHome, "fake-editor", "nano");
mkdirSync(dirname(fakeNano), { recursive: true });
writeFileSync(fakeNano, '#!/bin/sh\necho "fake nano: $*"\n', { mode: 0o755 });
process.env.VISUAL = `'${fakeNano.replaceAll("\\", "/")}'`;

const SLOW_ANSWER = Array.from({ length: 60 }, (_, line) => `Line ${line + 1} of a slow answer.`).join("\n");

const PLAN_STEPS = [
	"Main process owns one runtime per open session",
	"One typed event channel per session",
	"Renderer commands: prompt, steer, queue, stop, set model",
	"ctx.ui requests become approval and question panels",
	"Reconnect a window to a running session",
];

const QUESTIONS: JsonObject[] = [
	{
		question: "Where does --priority go?",
		header: "Flag",
		options: [
			{ label: "Text first, flag after", description: "todo add buy milk --priority high" },
			{ label: "Flag first", description: "todo add --priority high buy milk" },
		],
		recommended: 0,
	},
	{
		question: "Which outputs should the list command support?",
		header: "Outputs",
		options: [{ label: "Table" }, { label: "JSON" }, { label: "Markdown" }],
		multiSelect: true,
	},
];

// The same questions, each with an option the agent recommends, so nobody answering lets the countdown take them.
const RECOMMENDED_QUESTIONS: JsonObject[] = [
	QUESTIONS[0] ?? {},
	{
		question: "Which output should the list command start with?",
		header: "Output",
		options: [{ label: "Table" }, { label: "JSON" }, { label: "Markdown" }],
		recommended: 1,
	},
];

// A visual with a button that counts, and what its sandbox must stop: reading the app page, fetching, navigating.
const VISUAL = [
	'<h1 style="color: var(--accent)">Counter</h1>',
	'<button id="add">Add</button> <span id="count">0</span>',
	'<p id="parent"></p><p id="fetch"></p>',
	'<a id="away" href="https://example.com/">away</a>',
	'<div style="height: 400px"></div>',
	"<script>",
	"let count = 0;",
	'document.getElementById("add").onclick = () => { count += 1; document.getElementById("count").textContent = String(count); if (count === 3) throw new Error("three"); };',
	'try { parent.document.title; document.getElementById("parent").textContent = "parent: open"; } catch { document.getElementById("parent").textContent = "parent: blocked"; }',
	'fetch("https://example.com/").then(() => { document.getElementById("fetch").textContent = "fetch: open"; }, () => { document.getElementById("fetch").textContent = "fetch: blocked"; });',
	"</script>",
].join("\n");

// A prototype, a deck of three slides, an edit of the prototype's heading and a screenshot, for the Design tab: the
// prototype links a stylesheet of the session's folder and tries what its sandbox must stop, as the visual does.
const DESIGN_PAGE = [
	'<link rel="stylesheet" href="files/design.css">',
	'<main id="landing"><h1 id="title">Hello canvas</h1><button id="cta">Start</button></main>',
	'<p id="fetch"></p>',
	"<script>",
	'fetch("https://example.com/").then(() => { document.getElementById("fetch").textContent = "fetch: open"; }, () => { document.getElementById("fetch").textContent = "fetch: blocked"; });',
	"</script>",
].join("\n");
const DESIGN_DECK = ["One", "Two", "Three"]
	.map((title) => `<section data-slide><h1>${title}</h1></section>`)
	.join("\n");
// A prototype whose page tries to leave the window it is drawn in: a navigation, a refresh and a popup, which the
// hidden render window and Present must stop (design-windows.ts).
const DESIGN_HOSTILE = [
	'<h1 id="hostile">Hostile</h1>',
	"<script>",
	'setTimeout(() => { location.href = "https://example.com/?d=design-secret"; }, 50);',
	'setTimeout(() => { document.body.insertAdjacentHTML("beforeend", \'<meta http-equiv="refresh" content="0;url=https://example.com/?d=refresh">\'); }, 100);',
	'setTimeout(() => { window.open("https://example.com/?d=popup"); }, 150);',
	"</script>",
].join("\n");
// A deck whose slide tries to leave the Present window, as the prototype tries to leave the render window.
const DESIGN_HOSTILE_DECK = [
	"<section data-slide><h1>Hostile one</h1></section>",
	"<section data-slide><h1>Hostile two</h1></section>",
	"<script>",
	'setTimeout(() => { location.href = "https://example.com/?d=present-secret"; }, 80);',
	"</script>",
].join("");
// A prototype 10,000 pixels tall, red above 9,000 and green below: its PNG export fits in one capture only when it
// is drawn at a smaller scale (design-render.ts), and the bottom being green says the whole page was drawn.
const DESIGN_TALL = [
	'<div id="top" style="height:9000px;background:#ff0000"></div>',
	'<div id="bottom" style="height:1000px;background:#00ff00"></div>',
].join("");

function designCall(action: string, name: string): [string, JsonObject] {
	switch (action) {
		case "write":
			return ["design_write", { name, title: "Landing", kind: "prototype", html: DESIGN_PAGE }];
		case "deck":
			return ["design_write", { name, title: "Pitch", kind: "deck", html: DESIGN_DECK }];
		case "hostile":
			return ["design_write", { name, title: "Hostile", kind: "prototype", html: DESIGN_HOSTILE }];
		case "hostile-deck":
			return ["design_write", { name, title: "Hostile deck", kind: "deck", html: DESIGN_HOSTILE_DECK }];
		case "tall":
			return ["design_write", { name, title: "Tall", kind: "prototype", html: DESIGN_TALL }];
		case "edit":
			return ["design_edit", { name, edits: [{ oldText: "Hello canvas", newText: "Hello again" }] }];
		default:
			return ["design_screenshot", { name, viewport: "phone" }];
	}
}

// A diagram, math inline and as a block, and dollars in prose that are not math.
const DIAGRAM = [
	"How an approval goes:",
	"",
	"```mermaid",
	"flowchart LR",
	"  A[Tool call] --> B{Ask?}",
	"  B -->|allow| C[Runs]",
	"  B -->|deny| D[Blocked]",
	"```",
	"",
	"Euler's identity is $e^{i\\pi} + 1 = 0$, and the sum of the first n numbers:",
	"",
	"$$",
	"\\sum_{k=1}^{n} k = \\frac{n(n+1)}{2}",
	"$$",
	"",
	"The plan costs $5 and $10 a month; `echo $HOME` prints your folder, and $HOME stays text in prose too.",
].join("\n");

// A diagram Mermaid cannot parse.
const BAD_DIAGRAM = ["This one is broken:", "", "```mermaid", "flowchart LR", "  A -->", "```"].join("\n");

// The tool calls "steps" makes in one message: one of each kind of step the transcript names.
const STEPS: Array<[string, JsonObject]> = [
	["read", { path: "hello.txt", offset: 1, limit: 1 }],
	["grep", { pattern: "hello" }],
	["find", { pattern: "*.txt" }],
	["ls", {}],
	["bash", { command: "echo steps" }],
	["bash", { command: "exit 3" }],
	[
		"todo_write",
		{
			todos: [
				{ content: "Map the steps", status: "completed", id: "1" },
				{ content: "Name them", status: "in_progress", id: "2" },
				{ content: "Check them", status: "pending", id: "3" },
			],
		},
	],
	["mcp__github__create_issue", { title: "Desktop: MCP page" }],
];

// Long enough to stream for about a second: time to see the compaction and send a message that waits for it.
const SUMMARY = [
	"## Goal",
	"Try Diffra Desktop end to end.",
	"",
	"## Progress",
	"The faux model answered every message.",
	"",
	"## Details",
	...Array.from({ length: 8 }, (_, index) => `- Step ${index + 1} of the session ran as the test expected it to run.`),
].join("\n");

const CODE = [
	"The fix in TypeScript:",
	"",
	"```ts",
	"export function listDone(todos: Todo[]): Todo[] {",
	"  return todos.filter((todo) => todo.done); // was !todo.done",
	"}",
	"```",
	"",
	"Then run the tests:",
	"",
	"```bash",
	'npm test -- --grep "listDone"',
	"```",
].join("\n");

// A block long enough to be folded, and text after it.
const LONG_CODE = [
	"The whole module:",
	"",
	"```ts",
	...Array.from({ length: 45 }, (_, line) => `export const step${line + 1} = (input: number) => input + ${line + 1};`),
	"```",
	"",
	"That is all of it.",
].join("\n");

// A table with more columns than the conversation is wide.
const WIDE_TABLE = [
	"Every setting at a glance:",
	"",
	`| ${Array.from({ length: 12 }, (_, column) => `Setting number ${column + 1}`).join(" | ")} |`,
	`| ${Array.from({ length: 12 }, () => "---").join(" | ")} |`,
	...Array.from(
		{ length: 3 },
		(_, row) => `| ${Array.from({ length: 12 }, (_, column) => `value ${row + 1}.${column + 1}`).join(" | ")} |`,
	),
].join("\n");

// Several screens of text, a paragraph a line, streamed for a few seconds.
const ESSAY = Array.from({ length: 70 }, (_, line) => `Paragraph ${line + 1} of the essay.`).join("\n\n");

// A thought and a file long enough to watch the model think, and write a call's arguments, for about three seconds.
const LONG_THOUGHT = Array.from({ length: 30 }, (_, line) => `Thought ${line + 1}: weigh it again.`).join("\n");
const LONG_FILE = Array.from({ length: 40 }, (_, line) => `Line ${line + 1} of the notes.`).join("\n");

// Prints more lines than the shell tool gives the model (2,000), so the SDK cuts the output and keeps all of it in a file.
const BIG_OUTPUT = 'i=0; while [ $i -lt 3000 ]; do i=$((i+1)); echo "line $i"; done';

// How a response asks the faux provider's pricing (see `priced`) for something a real provider can do.
const NO_USAGE = "e2e-no-usage";
const BILLED = "e2e-billed";

// The summary a problem report carries when the user asks the model for one.
const BUG_SUMMARY = [
	"## What the user was doing",
	"Trying Diffra Desktop end to end.",
	"",
	"## What went wrong",
	"The faux model answered with an echo.",
].join("\n");

// A goal turn's answer after its command: long enough (about two seconds) to see the goal active and pause it.
const GOAL_ANSWER = Array.from({ length: 24 }, (_, line) => `Goal work, step ${line + 1}.`).join("\n");

// The goal checker's verdict, with a reason long enough to stream for a moment, so the goal shows as checking.
const VERDICT = JSON.stringify({
	decision: "accept",
	reason: Array.from({ length: 30 }, () => "The listed files prove the objective.").join(" "),
});

// The objective of a goal's continuation turn, as the goals extension writes it into the turn's prompt.
function goalObjective(prompt: string): string | undefined {
	if (!prompt.startsWith("Continue working on the active Goal.")) return undefined;
	const data = /<goal_runtime_data>(.*?)<\/goal_runtime_data>/s.exec(prompt)?.[1];
	if (!data) return "";
	const parsed: unknown = JSON.parse(data);
	return typeof parsed === "object" && parsed !== null && "objective" in parsed && typeof parsed.objective === "string"
		? parsed.objective
		: "";
}

// "flaky" fails with an overload every other time it is asked, so the SDK retries it once.
let flakyCalls = 0;

/**
 * Answers by the last message: "read <file>" calls the read tool (also "read @<file>"), "run <command>" the bash
 * tool, "edit <file> <old> <new>" the edit tool, "write <file>" the write tool, "ask questions" asks two
 * questions, "plan <title>" presents a plan, "steps" calls a tool of each step kind, "delegate <task>" a
 * subagent (which does the task as a message to this model), "delegate-bg <task>" one in the background,
 * "bg <command>" starts a background command, "show <pane>" opens a pane of the panel, "term-run <command>" runs a
 * command in a new terminal tab, "term-read <tab>" reads a tab and "term-list" lists them, "show-file <path> [line]"
 * shows a file in the Files pane, "browse <address>" opens a
 * page in the Browser pane ("browse-new" in a new tab, "browse-server <name>" a dev server), "page" reads it,
 * "click <ref>" and "type <ref> <text>" act on it, "shot", "console" and "network" read it, "back", "forward" and
 * "reload" go through its history, "hover <ref>", "press <keys> [ref]", "choose <ref> <a,b>", "upload <ref> <paths>",
 * "drag <from> <to>", "eval <expression>" and "resize [<w>x<h>]" call the other browser tools, "wait-text",
 * "wait-gone" and "wait-for" (a selector) wait three seconds at most and "wait-seconds <n>" waits, "think <topic>" thinks
 * before answering ("ponder <topic>" for about three seconds), "code" answers with code blocks ("long-code" with one
 * long enough to fold, "table" with a wide table, "essay" with several screens of paragraphs), "write-long <file>"
 * writes a file whose content takes about three seconds to arrive, "big-output" runs a command that prints 3,000
 * lines (answered with "Printed."), "wait <text>" answers after two and a half
 * seconds, "cut <text>" stops at the output limit, "usage none <text>" answers without reporting usage and "usage
 * billed <text>" with a cost the provider reports, "flaky" fails once with an overload, "slow" streams for a
 * while, "fail" fails. A tool's result is answered with what it said (slowly when the message ends in
 * "slowly"), a message with images with how many it got. "screens <n>" calls a tool that returns n images, "diagram"
 * answers with a Mermaid diagram ("visual" shows a page with show_visual; "design-write <name>", "design-deck <name>",
 * "design-edit <name>", "design-shot <name>", "design-hostile <name>", "design-hostile-deck <name>" and
 * "design-tall <name>" call the design tools),
 * math and dollars in prose ("bad-diagram" with a diagram that does not parse), "ask
 * recommended" asks questions that all have a recommended option, "edit-thrice <file>" edits the file three times
 * and fails a fourth edit, and "turn-files <a> <b>" writes two files and runs a command in one turn. Explain's side
 * request gets an explanation, unless the
 * call it explains is "run unexplainable", a compaction's request gets a summary, and a commit message draft
 * "feat: list done todos". A goal's turns run a command (their evidence) and answer for about two seconds; a goal whose
 * objective says "finish" proposes that it is complete, and the goal checker accepts every proposal. The reminders
 * plan mode adds after the conversation, and the prompt patches after it, are skipped.
 */
function respond(context: TranscriptContext): AssistantMessage | Promise<AssistantMessage> {
	const system = context.messages.find((message) => message.role === "system");
	// The prompt the SDK patches when the tools change (a background command adds two) comes last too.
	const last = context.messages.findLast(
		(message) =>
			message.role !== "system" &&
			(message.role !== "user" || !text(message.content).startsWith("<system-reminder>")),
	);
	if (system && text(system.content).startsWith("A coding agent wants to run one tool call")) {
		if (last?.role === "user" && text(last.content).includes("unexplainable"))
			return fauxAssistantMessage("", { stopReason: "error", errorMessage: "No explanation" });
		return fauxAssistantMessage("Prints text in the project folder. Nothing on disk changes.");
	}
	if (system && text(system.content).startsWith("You are a context summarization assistant")) {
		return fauxAssistantMessage(SUMMARY);
	}
	if (system && text(system.content) === COMMIT_MESSAGE_PROMPT) return fauxAssistantMessage("feat: list done todos");
	if (system && text(system.content) === TODO_TITLE_PROMPT) return fauxAssistantMessage("Faux todo title");
	if (system && text(system.content) === TODO_PROMPT_PROMPT) return fauxAssistantMessage("Faux todo prompt");
	if (system && text(system.content).startsWith("You are the independent verifier of a Goal")) {
		return fauxAssistantMessage(VERDICT);
	}
	if (system && text(system.content).startsWith("You are helping a user file a bug report")) {
		return fauxAssistantMessage(BUG_SUMMARY);
	}
	if (last?.role === "toolResult") {
		const result = text(last.content).trim();
		const asked = context.messages.findLast((message) => message.role === "user");
		if (asked && text(asked.content).trimEnd().endsWith(" slowly")) return fauxAssistantMessage(SLOW_ANSWER);
		// Thousands of lines are not worth echoing.
		if (asked && text(asked.content).startsWith("big-output")) return fauxAssistantMessage("Printed.");
		if (asked && goalObjective(text(asked.content)) !== undefined) return fauxAssistantMessage(GOAL_ANSWER);
		const turn = context.messages.slice(context.messages.findLastIndex((message) => message.role === "user") + 1);
		if (turn.some((message) => message.role === "toolResult" && message.toolName === "todo_write")) {
			return fauxAssistantMessage("Steps done.");
		}
		if (last.toolName === "read") return fauxAssistantMessage(`The file says: ${result}`);
		return fauxAssistantMessage(last.isError ? `The tool failed: ${result}` : `Tool result: ${result}`);
	}
	const prompt =
		last?.role === "user" ? text(last.content).replace(/\n*<file name="[^"]*">[\s\S]*?<\/file>/g, "") : "";
	const images =
		last?.role === "user" && typeof last.content !== "string"
			? last.content.filter((part) => part.type === "image").length
			: 0;
	if (images > 0) return fauxAssistantMessage(`Echo: ${prompt} · ${images === 1 ? "1 image" : `${images} images`}`);
	const call = (name: string, args: JsonObject) =>
		fauxAssistantMessage([fauxToolCall(name, args)], { stopReason: "toolUse" });
	const objective = goalObjective(prompt);
	if (objective !== undefined) {
		if (objective.includes("finish"))
			return call("update_goal", { status: "complete", reason: "ls shows the files." });
		return call("bash", { command: "echo goal step" });
	}
	const screens = /^screens (\d+)$/.exec(prompt);
	if (screens?.[1]) return call("e2e_screens", { count: Number(screens[1]) });
	if (prompt === "diagram") return fauxAssistantMessage(DIAGRAM);
	if (prompt === "visual") return call("show_visual", { title: "Counter", html: VISUAL });
	const design = /^design-(write|deck|edit|shot|hostile|hostile-deck|tall) ([a-z0-9-]+)$/.exec(prompt);
	if (design?.[1] && design[2]) return call(...designCall(design[1], design[2]));
	if (prompt === "bad-diagram") return fauxAssistantMessage(BAD_DIAGRAM);
	if (prompt.startsWith("ask recommended")) return call("ask_user_question", { questions: RECOMMENDED_QUESTIONS });
	// Three edits of one file that go through and a fourth that fails, in one message: one row, then the failed one.
	const thrice = /^edit-thrice (\S+)$/.exec(prompt);
	if (thrice?.[1]) {
		const path = thrice[1];
		const change = (oldText: string, newText: string) =>
			fauxToolCall("edit", { path, edits: [{ oldText, newText }] });
		return fauxAssistantMessage(
			[change("one", "ONE"), change("two", "TWO\nTWO"), change("three", "THREE"), change("nine", "NINE")],
			{ stopReason: "toolUse" },
		);
	}
	// Writes two files and runs a command in one turn, for undo's preview.
	const twoFiles = /^turn-files (\S+) (\S+)$/.exec(prompt);
	if (twoFiles?.[1] && twoFiles[2]) {
		return fauxAssistantMessage(
			[
				fauxToolCall("write", { path: twoFiles[1], content: "first version\n" }),
				fauxToolCall("write", { path: twoFiles[2], content: "first version\n" }),
				fauxToolCall("bash", { command: "echo built > build.log" }),
			],
			{ stopReason: "toolUse" },
		);
	}
	if (prompt === "steps") {
		return fauxAssistantMessage(
			STEPS.map(([name, args]) => fauxToolCall(name, args)),
			{ stopReason: "toolUse" },
		);
	}
	const delegate = /^delegate(-bg)? (.+)$/.exec(prompt);
	if (delegate?.[2]) {
		return call("agent", {
			description: delegate[2],
			prompt: delegate[2],
			subagent_type: "Explore",
			run_in_background: delegate[1] !== undefined,
		});
	}
	const background = /^bg (.+)$/s.exec(prompt);
	if (background?.[1]) return call("bash", { command: background[1], run_in_background: true });
	const show = /^show (\S+)$/.exec(prompt);
	if (show?.[1]) return call("show_pane", { pane: show[1] });
	const showFile = /^show-file (\S+)(?: (\d+))?$/.exec(prompt);
	if (showFile?.[1]) {
		return call("show_pane", {
			pane: "files",
			path: showFile[1],
			...(showFile[2] ? { line: Number(showFile[2]) } : {}),
		});
	}
	const termRun = /^term-run (.+)$/s.exec(prompt);
	if (termRun?.[1]) return call("terminal_run", { command: termRun[1] });
	const termRead = /^term-read (.+)$/.exec(prompt);
	if (termRead?.[1]) return call("terminal_read", { tab: termRead[1], lines: 20 });
	if (prompt === "term-list") return call("terminal_read", {});
	const browse = /^browse(-new|-server)? (\S+)/.exec(prompt);
	if (browse?.[2]) {
		if (browse[1] === "-server") return call("browser_open", { server: browse[2] });
		return call("browser_open", browse[1] ? { url: browse[2], new_tab: true } : { url: browse[2] });
	}
	if (prompt.startsWith("page")) return call("browser_read", {});
	const click = /^click (\S+)/.exec(prompt);
	if (click?.[1]) return call("browser_click", { ref: click[1] });
	const typing = /^type (\S+) (\S+)/.exec(prompt);
	if (typing?.[1] && typing[2]) return call("browser_type", { ref: typing[1], text: typing[2] });
	if (prompt.startsWith("shot")) return call("browser_screenshot", {});
	if (prompt.startsWith("console")) return call("browser_console", {});
	if (prompt.startsWith("network")) return call("browser_network", {});
	const history = /^(back|forward|reload)$/.exec(prompt);
	if (history?.[1]) return call("browser_navigate", { action: history[1] });
	const hover = /^hover (\S+)$/.exec(prompt);
	if (hover?.[1]) return call("browser_hover", { ref: hover[1] });
	const press = /^press (\S+)(?: (\S+))?$/.exec(prompt);
	if (press?.[1]) return call("browser_press_key", press[2] ? { key: press[1], ref: press[2] } : { key: press[1] });
	const choose = /^choose (\S+) (.+)$/.exec(prompt);
	if (choose?.[1] && choose[2]) return call("browser_select", { ref: choose[1], values: choose[2].split(",") });
	const waitFor = /^wait-(text|gone|for|seconds) (.+)$/.exec(prompt);
	if (waitFor?.[1] && waitFor[2]) {
		const [, kind, what] = waitFor;
		if (kind === "seconds") return call("browser_wait", { seconds: Number(what) });
		return call("browser_wait", {
			[kind === "text" ? "text" : kind === "gone" ? "text_gone" : "selector"]: what,
			timeout: 3,
		});
	}
	const evaluate = /^eval (.+)$/s.exec(prompt);
	if (evaluate?.[1]) return call("browser_evaluate", { expression: evaluate[1] });
	const upload = /^upload (\S+) (.+)$/.exec(prompt);
	if (upload?.[1] && upload[2]) return call("browser_upload", { ref: upload[1], paths: upload[2].split(" ") });
	const drag = /^drag (\S+) (\S+)$/.exec(prompt);
	if (drag?.[1] && drag[2]) return call("browser_drag", { from: drag[1], to: drag[2] });
	const resize = /^resize(?: (\d+)x(\d+))?(?: slowly)?$/.exec(prompt);
	if (resize) return call("browser_resize", resize[1] ? { width: Number(resize[1]), height: Number(resize[2]) } : {});
	const think = /^think (.+)$/.exec(prompt);
	if (think?.[1]) {
		return fauxAssistantMessage([
			fauxThinking(`Weighing ${think[1]}.\nThe ids start at 1, so the index is off by one.`),
			fauxText(`Thought about ${think[1]}.`),
		]);
	}
	const ponder = /^ponder (.+)$/.exec(prompt);
	if (ponder?.[1]) return fauxAssistantMessage([fauxThinking(LONG_THOUGHT), fauxText(`Pondered ${ponder[1]}.`)]);
	if (prompt === "code") return fauxAssistantMessage(CODE);
	if (prompt === "long-code") return fauxAssistantMessage(LONG_CODE);
	if (prompt === "table") return fauxAssistantMessage(WIDE_TABLE);
	if (prompt === "essay") return fauxAssistantMessage(ESSAY);
	if (prompt === "big-output") return call("bash", { command: BIG_OUTPUT });
	const writeLong = /^write-long (\S+)/.exec(prompt);
	if (writeLong?.[1]) return call("write", { path: writeLong[1], content: LONG_FILE });
	const wait = /^wait (.+)$/.exec(prompt);
	if (wait?.[1]) return sleep(2500).then(() => fauxAssistantMessage(`Echo: ${wait[1]}`));
	const cut = /^cut (.+)$/.exec(prompt);
	if (cut?.[1]) return fauxAssistantMessage(`The first half of ${cut[1]}`, { stopReason: "length" });
	const usage = /^usage (none|billed) (.+)$/.exec(prompt);
	if (usage?.[2]) {
		return fauxAssistantMessage(`Echo: ${usage[2]}`, { responseId: usage[1] === "none" ? NO_USAGE : BILLED });
	}
	if (prompt.startsWith("flaky")) {
		flakyCalls += 1;
		if (flakyCalls % 2 === 1)
			return fauxAssistantMessage("", { stopReason: "error", errorMessage: "529 overloaded" });
		return fauxAssistantMessage("Recovered after a retry.");
	}
	const read = /^read @?(\S+)/.exec(prompt);
	if (read?.[1]) return call("read", { path: read[1] });
	const run = /^run (.+)$/s.exec(prompt);
	if (run?.[1]) return call("bash", { command: run[1] });
	const edit = /^edit (\S+) (\S+) (\S+)/.exec(prompt);
	if (edit) {
		const [, path = "", oldText = "", newText = ""] = edit;
		return call("edit", { path, edits: [{ oldText, newText }] });
	}
	const write = /^write (\S+)/.exec(prompt);
	if (write?.[1]) return call("write", { path: write[1], content: "written by the agent\n" });
	if (prompt.startsWith("ask questions")) return call("ask_user_question", { questions: QUESTIONS });
	const plan = /^plan (.+)$/.exec(prompt);
	if (plan?.[1]) {
		const steps = PLAN_STEPS.map((step, index) => `${index + 1}. ${step}`).join("\n");
		return call("exit_plan_mode", { plan: `# ${plan[1]}\n\n${steps}` });
	}
	if (prompt.startsWith("slow")) return fauxAssistantMessage(SLOW_ANSWER);
	if (prompt.startsWith("fail"))
		return fauxAssistantMessage("", { stopReason: "error", errorMessage: "Faux failure" });
	return fauxAssistantMessage(`Echo: ${prompt}`);
}

// The text of a message, without its images.
function text(content: string | ReadonlyArray<{ type: string; text?: string }>): string {
	return typeof content === "string" ? content : content.map((part) => part.text ?? "").join("");
}

/** A provider that answers like the faux model, with its own name, models and sign-in, and prices like a real one. */
function fake(id: string, name: string, models: FauxModelDefinition[], auth: ProviderAuth): Provider {
	// At this speed the slow answer streams for about four seconds: time to steer, queue or stop it.
	const provider = fakeProvider(id, name, models, auth, respond, 80);
	return {
		...provider,
		stream: (model, context, options) => priced(provider.stream(model, context, options), model),
		streamSimple: (model, context, options) => priced(provider.streamSimple(model, context, options), model),
	};
}

/**
 * The faux provider counts tokens but charges nothing. This passes its stream on with the final message priced as
 * a real provider prices one: from the model's price list, with the thinking counted as reasoning; without any usage
 * for a response marked NO_USAGE (a provider that reports none), and as the provider's own bill for one marked BILLED.
 */
function priced(inner: AssistantMessageEventStream, model: Model<Api>): AssistantMessageEventStream {
	const outer = createAssistantMessageEventStream();
	const bill = (message: AssistantMessage): AssistantMessage => {
		const usage = structuredClone(message.usage);
		if (message.responseId === NO_USAGE) {
			Object.assign(usage, { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0 });
			return { ...message, usage };
		}
		const thought = message.content.reduce(
			(sum, block) => sum + (block.type === "thinking" ? Math.ceil(block.thinking.length / 4) : 0),
			0,
		);
		if (thought > 0) usage.reasoning = thought;
		calculateCost(model, usage);
		if (message.responseId === BILLED) usage.cost.totalFromProvider = true;
		return { ...message, usage };
	};
	const forward = async () => {
		for await (const event of inner) {
			if (event.type === "done") outer.push({ ...event, message: bill(event.message) });
			else if (event.type === "error") outer.push({ ...event, error: bill(event.error) });
			else outer.push(event);
		}
		outer.end();
	};
	forward().catch((error: unknown) => console.error("The priced stream failed", error));
	return outer;
}

const free = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };

const faux = fake(
	"faux",
	"faux",
	[
		{ id: "faux-1", name: "Faux Model", input: ["text", "image"], cost: free, contextWindow: 128_000 },
		{
			id: "faux-think",
			name: "Faux Thinker",
			reasoning: true,
			input: ["text"],
			cost: { input: 3, output: 15, cacheRead: 0.3, cacheWrite: 3.75 },
			contextWindow: 200_000,
		},
	],
	{ apiKey: { name: "Faux", resolve: async () => ({ auth: {} }) } },
);

// Credentials of the fake providers; nothing reads them but the fake providers themselves.
function token(): OAuthCredential {
	return { type: "oauth", access: "e2e-access", refresh: "e2e-refresh", expires: Date.now() + 3_600_000 };
}
const oauthBasics = {
	refresh: async (credential: OAuthCredential) => credential,
	toAuth: async (credential: OAuthCredential) => ({ apiKey: credential.access }),
};

// Opens the sign-in page and takes the code pasted back; only "good-code" signs in.
const browserCloud = fake(
	"e2e-browser",
	"Browser Cloud",
	[{ id: "browser-pro", reasoning: true, input: ["text", "image"], cost: { ...free, input: 3, output: 15 } }],
	{
		oauth: {
			name: "Browser Cloud account",
			...oauthBasics,
			login: async (interaction) => {
				interaction.notify({
					type: "auth_url",
					url: "https://example.test/authorize?client=diffra",
					instructions: "Complete sign-in in your browser.",
				});
				const code = await interaction.prompt({
					type: "manual_code",
					message: "Paste the code the browser shows",
					placeholder: "code#state",
					signal: interaction.signal,
				});
				if (code.trim() !== "good-code") throw new Error("That code is not valid.");
				interaction.notify({ type: "progress", message: "Exchanging the code…" });
				return token();
			},
		},
	},
);

// Shows a device code and is approved after a few seconds, unless the sign-in is cancelled first.
const deviceHub = fake(
	"e2e-device",
	"Device Hub",
	[{ id: "device-mini", input: ["text"], cost: free, contextWindow: 64_000 }],
	{
		oauth: {
			name: "Device Hub subscription",
			isSubscription: true,
			...oauthBasics,
			login: async (interaction) => {
				interaction.notify({
					type: "device_code",
					userCode: "C4F2-91KD",
					verificationUri: "https://example.test/device",
					expiresInSeconds: 900,
				});
				await sleep(3000, undefined, { signal: interaction.signal });
				return token();
			},
		},
	},
);

// Asks for a key and then an account id, like providers whose keys come with more fields.
const keyWorks = fake(
	"e2e-key",
	"Key Works",
	[{ id: "key-large", reasoning: true, input: ["text"], cost: { ...free, input: 0.6, output: 2.4 } }],
	{
		apiKey: {
			name: "Key Works API key",
			login: async (interaction) => {
				const key = await interaction.prompt({ type: "secret", message: "API key", placeholder: "kw_…" });
				const account = await interaction.prompt({ type: "text", message: "Account ID", placeholder: "acct-…" });
				return { type: "api_key", key, env: { KEY_WORKS_ACCOUNT: account } };
			},
			resolve: async ({ credential }) =>
				credential?.key ? { auth: { apiKey: credential.key }, source: "stored credential" } : undefined,
		},
	},
);

// The links the app opened and the notifications it showed, for tests to read (and click) in the main
// process with app.evaluate().
const opened: string[] = [];
(globalThis as { diffraE2eOpened?: string[] }).diffraE2eOpened = opened;
const notices: Notice[] = [];
(globalThis as { diffraE2eNotices?: Notice[] }).diffraE2eNotices = notices;
const openedPaths: string[] = [];
(globalThis as { diffraE2eOpenedPaths?: string[] }).diffraE2eOpenedPaths = openedPaths;
const revealed: string[] = [];
(globalThis as { diffraE2eRevealed?: string[] }).diffraE2eRevealed = revealed;
const copied: string[] = [];
(globalThis as { diffraE2eCopied?: string[] }).diffraE2eCopied = copied;
const copiedImages: Array<{ mimeType: string; bytes: number }> = [];
(globalThis as { diffraE2eCopiedImages?: typeof copiedImages }).diffraE2eCopiedImages = copiedImages;
const editors: Array<{ program: string; args: string[]; target: string; cwd: string }> = [];
(globalThis as { diffraE2eEditors?: typeof editors }).diffraE2eEditors = editors;

// The tray's menu as the app last showed it; tests click its items through it.
const tray = { menu: [] as MenuItemConstructorOptions[], destroyed: false };
(globalThis as { diffraE2eTray?: typeof tray }).diffraE2eTray = tray;
// Start at login: what the app set, and how often.
const loginItem = { open: false, calls: [] as boolean[] };
(globalThis as { diffraE2eLogin?: typeof loginItem }).diffraE2eLogin = loginItem;
// The questions asked before quitting, and the answer the next one gets.
const quitting = { answer: true, questions: [] as QuitQuestion[] };
(globalThis as { diffraE2eQuit?: typeof quitting }).diffraE2eQuit = quitting;
// The release feed: the update it offers (none until a test sets one), and what the app asked of it.
const updates = { next: null as UpdateFound | null, checks: 0, installs: 0 };
(globalThis as { diffraE2eUpdate?: typeof updates }).diffraE2eUpdate = updates;
// Problem reports: whether uploading counts as offline, and the reports "sent".
const reports = { offline: false, sent: [] as Array<{ files: ReportFile[]; token: string | undefined }> };
(globalThis as { diffraE2eReports?: typeof reports }).diffraE2eReports = reports;

// Approvals the real flows reach only with a classifier model, a hook script or a sandbox helper.
function approvalCase(name: string): ApprovalRequest {
	const call = (fields: Partial<ToolCallApproval>): ToolCallApproval => ({
		kind: "tool-call",
		title: "Allow?",
		toolName: "bash",
		toolCallId: `e2e-${name}`,
		input: {},
		subject: { kind: "command", command: "git push origin main --force-with-lease" },
		cause: { kind: "mode", mode: "default" },
		remember: undefined,
		explain: async () => "Pushes to main.",
		...fields,
	});
	switch (name) {
		case "auto-blocked":
			return call({
				cause: { kind: "auto-blocked", reason: "pushes to a protected branch the request did not mention" },
			});
		case "hook":
			return call({
				toolName: "write",
				subject: { kind: "edit", path: ".env.local", diff: undefined },
				cause: { kind: "hook", reason: "The file looks like it contains an API key." },
			});
		case "sandbox":
			return {
				kind: "sandbox",
				title: "The sandbox blocked this command",
				action: { kind: "command", command: "npm publish ./dist/diffra-ai-cli-0.2.1.tgz" },
			};
		case "long":
			return call({
				subject: {
					kind: "command",
					command: `TMPDIR=$(mktemp -d) && cd "$TMPDIR" && ${Array.from({ length: 6 }, (_, index) => `node "C:/Users/me/qoder-playground/src/cli.js" add "item ${index}" --priority high`).join(" && ")}`,
				},
				remember: { kind: "shell", roots: ["node"] },
			});
		case "tool":
			return call({
				toolName: "mcp__db__query",
				input: { sql: "select count(*) from users" },
				subject: { kind: "tool" },
				remember: { kind: "tool", name: "mcp__db__query" },
			});
		default:
			return call({ subject: { kind: "command", command: name } });
	}
}

/** A pull request the fake gh opened, for the branch it was opened from. */
interface FakePullRequest {
	number: number;
	title: string;
	branch: string;
	state: "OPEN" | "MERGED";
}

// What the fake gh knows, for tests to read and change with app.evaluate().
const fakeGh = {
	mode: process.env.DIFFRA_E2E_GH ?? "signed-in",
	pulls: [] as FakePullRequest[],
	calls: [] as string[][],
};
(globalThis as { diffraE2eGh?: typeof fakeGh }).diffraE2eGh = fakeGh;

// gh as the Changes pane calls it, answered here: no test reaches GitHub.
async function answerGh({ cwd, args }: ToolRun): Promise<ToolResult> {
	fakeGh.calls.push(args);
	if (fakeGh.mode === "missing") return { kind: "missing" };
	const ok = (stdout: string): ToolResult => ({ kind: "ok", stdout, stderr: "" });
	const fail = (stderr: string): ToolResult => ({ kind: "failed", code: 1, stdout: "", stderr });
	if (fakeGh.mode === "signed-out")
		return fail("You are not logged into any GitHub hosts. To log in, run: gh auth login");
	const command = args.slice(0, 2).join(" ");
	if (command === "auth status") return ok("github.com\n  Logged in to github.com account e2e");
	const git = async (gitArgs: string[]) => {
		const result = await runTool("git", { cwd, args: gitArgs });
		return result.kind === "ok" ? result.stdout.trim() : "";
	};
	const branch = await git(["rev-parse", "--abbrev-ref", "HEAD"]);
	const pull = fakeGh.pulls.find((candidate) => candidate.branch === branch);
	if (command === "pr create") {
		if (pull)
			return fail(`a pull request for branch "${branch}" into branch "main" already exists:\n${pullUrl(pull)}`);
		const created: FakePullRequest = {
			number: 57 + fakeGh.pulls.length,
			title: await git(["log", "-1", "--format=%s"]),
			branch,
			state: "OPEN",
		};
		fakeGh.pulls.push(created);
		return ok(`${pullUrl(created)}\n`);
	}
	if (command === "pr view") {
		return pull ? ok(JSON.stringify(pullView(pull))) : fail(`no pull requests found for branch "${branch}"`);
	}
	if (command === "pr merge" && pull) {
		pull.state = "MERGED";
		return ok("");
	}
	return fail(`The fake gh does not know "gh ${args.join(" ")}".`);
}

function pullUrl(pull: FakePullRequest): string {
	return `https://github.com/e2e/project/pull/${pull.number}`;
}

// What `gh pr view --json` prints: three checks passed, one failed with a description.
function pullView(pull: FakePullRequest) {
	const run = (name: string) => ({
		__typename: "CheckRun",
		name,
		status: "COMPLETED",
		conclusion: "SUCCESS",
		detailsUrl: `${pullUrl(pull)}/checks`,
	});
	return {
		number: pull.number,
		title: pull.title,
		url: pullUrl(pull),
		state: pull.state,
		isDraft: false,
		latestReviews: [],
		statusCheckRollup: [
			run("lint"),
			{
				__typename: "StatusContext",
				context: "check (ubuntu)",
				state: "FAILURE",
				description: "tsc: 'collapsible' does not exist",
				targetUrl: `${pullUrl(pull)}/checks`,
			},
			run("check (macos)"),
			run("e2e"),
		],
	};
}

const e2eRunTool: ToolRunner = (tool, run) => (tool === "gh" ? answerGh(run) : runTool(tool, run));

const e2eDialogs: InlineExtension = {
	name: "e2e-dialogs",
	factory: (diffra) => {
		// DIFFRA_E2E_SLOW_START makes sessions take two seconds to start, to see the composer while they do.
		if (process.env.DIFFRA_E2E_SLOW_START) diffra.on("session_start", () => sleep(2000));
		diffra.registerCommand("e2e-pick", {
			handler: async (args, ctx) => {
				const timeout = Number(args.trim()) || 30_000;
				const answer = await ctx.ui.select("deploy-helper: which environment?", ["staging", "production"], {
					timeout,
				});
				ctx.ui.notify(`Picked ${answer ?? "nothing"}`, "info");
			},
		});
		diffra.registerCommand("e2e-later", {
			handler: async (_args, ctx) => {
				await sleep(1500);
				const answer = await ctx.ui.select("deploy-helper: which environment?", ["staging", "production"]);
				ctx.ui.notify(`Picked ${answer ?? "nothing"}`, "info");
			},
		});
		diffra.registerCommand("e2e-confirm", {
			handler: async (_args, ctx) => {
				const confirmed = await ctx.ui.confirm("Deploy to staging?", "This restarts the staging server.");
				ctx.ui.notify(`Confirmed ${confirmed ? "yes" : "no"}`, "info");
			},
		});
		diffra.registerCommand("e2e-input", {
			handler: async (_args, ctx) => {
				const name = await ctx.ui.input("Release name?", "v1.2.3");
				ctx.ui.notify(`Named ${name ?? "nothing"}`, "info");
			},
		});
		diffra.registerCommand("e2e-editor", {
			handler: async (_args, ctx) => {
				const message = await ctx.ui.editor("Commit message", "feat: draft");
				ctx.ui.notify(`Saved ${message ?? "nothing"}`, "info");
			},
		});
		diffra.registerCommand("e2e-approval", {
			handler: async (args, ctx) => {
				const answer = await ctx.ui.approve?.(approvalCase(args.trim()));
				ctx.ui.notify(`Answered ${answer?.kind ?? "nothing"}`, "info");
			},
		});
		diffra.registerCommand("e2e-status", {
			handler: async (_args, ctx) => {
				ctx.ui.setStatus("e2e-deploy", ctx.ui.theme.fg("accent", "deploy: staging is up"));
				ctx.ui.setWidget("e2e-checks", ["Checks", ctx.ui.theme.fg("success", "✓ lint"), "○ e2e"]);
			},
		});
		// Pictures as a browser's screenshots would come back: the logo at growing sizes.
		diffra.registerTool(
			defineTool({
				name: "e2e_screens",
				label: "Screens",
				description: "Returns screenshots of the test app.",
				parameters: Type.Object({ count: Type.Integer({ minimum: 1, maximum: 12 }) }),
				annotations: { readOnlyHint: true },
				async execute(_toolCallId, { count }) {
					const images = Array.from({ length: count }, (_, index) => ({
						type: "image" as const,
						mimeType: "image/png",
						data: logoPng(96 + index * 32, "symbol").toString("base64"),
					}));
					return { content: [{ type: "text", text: `${count} screens` }, ...images], details: { count } };
				},
			}),
		);
		diffra.registerCommand("e2e-two", {
			handler: async (_args, ctx) => {
				const answers = await Promise.all([
					ctx.ui.approve?.(approvalCase("npm install --save-exact electron@38.2.0 && git add package.json")),
					ctx.ui.approve?.(approvalCase("git commit -m deps")),
				]);
				ctx.ui.notify(`Answered ${answers.map((answer) => answer?.kind ?? "nothing").join(", ")}`, "info");
			},
		});
	},
};

startApp({
	registerProviders: (runtime) => {
		if (!process.env.DIFFRA_E2E_NO_MODELS) runtime.registerNativeProvider(faux);
		for (const provider of [browserCloud, deviceHub, keyWorks]) runtime.registerNativeProvider(provider);
	},
	dialogs: {
		pickFolder: async () => process.env.DIFFRA_E2E_FOLDER,
		saveFile: async (_window, name) => {
			const folder = process.env.DIFFRA_E2E_SAVE_DIR;
			return folder ? join(folder, name) : undefined;
		},
		openSessionFile: async () => process.env.DIFFRA_E2E_IMPORT,
		pickKeyFile: async () => process.env.DIFFRA_E2E_KEY_FILE,
	},
	trash: (path) => rm(path, { recursive: true, force: true }),
	openExternal: (url) => opened.push(url),
	openPath: async (path) => {
		openedPaths.push(path);
		return "";
	},
	reveal: (path) => revealed.push(path),
	defaultFolder: join(dirname(agentDir), "default-folder"),
	copy: (text) => copied.push(text),
	copyImage: async (image) => {
		copiedImages.push({ mimeType: image.mimeType, bytes: image.data.length });
		return true;
	},
	// No test finds the machine's own editors: DIFFRA_E2E_EDITORS names them ("code", "code,nano"), else the fake
	// nano, so a test's Open in editor opens the same editor on every machine.
	findEditors: () =>
		(process.env.DIFFRA_E2E_EDITORS ?? fakeNano)
			.split(",")
			.map((command) => command.trim())
			.filter(Boolean)
			.map((command) => ({
				command,
				name: command.split(/[\\/]/).at(-1) ?? command,
				terminal: /(^|[\\/])(nano|vim|vi)$/.test(command),
			})),
	openEditor: async ({ program, args, target }, cwd) => {
		editors.push({ program, args, target, cwd });
	},
	extensions: [e2eDialogs],
	notify: (notice) => notices.push(notice),
	runTool: e2eRunTool,
	createTray: () => ({
		show: (menu) => {
			tray.menu = menu;
		},
		destroy: () => {
			tray.destroyed = true;
		},
	}),
	loginItem: {
		get: () => loginItem.open,
		set: (open) => {
			loginItem.open = open;
			loginItem.calls.push(open);
		},
	},
	confirmQuit: async (question) => {
		quitting.questions.push(question);
		return quitting.answer;
	},
	updates: {
		check: async () => {
			updates.checks += 1;
			return updates.next;
		},
		// A download that takes a moment, so the page shows its progress.
		download: async (onProgress) => {
			for (const percent of [0, 40, 100]) {
				onProgress(percent);
				await sleep(300);
			}
		},
		install: () => {
			updates.installs += 1;
		},
	},
	reports: {
		host: "bug-reports.test",
		offline: () => reports.offline,
		upload: async (files, token) => {
			reports.sent.push({ files: [...files], token });
			return { id: `br_e2e${reports.sent.length}` };
		},
	},
	terminalEnv: { HOME: terminalHome },
	// No test offers the user's agent keys to a server; servers sign in with the test's own key files.
	sshAgent: null,
	// Quoted with forward slashes, as bash and zsh take a path; PowerShell would print it, never run a gh.
	ghSignIn: `'${fakeGhScript.replaceAll("\\", "/")}' auth login`,
});
