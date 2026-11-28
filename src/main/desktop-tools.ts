// The tools only Diffra Desktop gives its sessions, as an inline extension the session host adds to the CLI's
// built-in ones; the CLI does not have them. `show_pane` opens a pane of the session's right panel for the user,
// such as Changes after Diffra edited files, or Files at a file and line; it only changes what the user sees, so it
// needs no approval, and it never takes focus from another session or window (see panel.ts). `terminal_read` reads a
// tab of the Terminal pane (or lists them) and needs no approval either; `terminal_run` types a command into a tab,
// so the session's approval mode decides about it like about any tool that changes things (see terminal-service.ts).
// `show_visual` shows an HTML page the agent wrote (a diagram, an animation, an interactive explanation) as a card
// in the conversation, in a sandboxed frame that reaches neither the app nor the network (visuals.ts); it changes
// nothing, so it needs no approval either. The browser tools are in browser-tools.ts.
import { defineTool, type InlineExtension } from "@diffra-ai/cli";
import { Type } from "typebox";
import type { LineRange } from "../shared/files.ts";
import { AGENT_PANES, type AgentPane } from "../shared/panes.ts";
import { VISUAL_HTML_LIMIT } from "../shared/visual.ts";
import { type BrowserToolsHost, registerBrowserTools } from "./browser-tools.ts";
import type { RunEnd, RunResult } from "./terminal-service.ts";
import { SHOW_VISUAL_TOOL_NAME } from "./transcript-cards.ts";

/** The `show_pane` tool's name. */
export const SHOW_PANE_TOOL_NAME = "show_pane";
export const TERMINAL_READ_TOOL_NAME = "terminal_read";
export const TERMINAL_RUN_TOOL_NAME = "terminal_run";
/** How many of a tab's last lines `terminal_read` reads when the call does not say. */
export const TERMINAL_READ_LINES = 40;
// How long `terminal_run` waits for the prompt when the call does not say, in seconds.
const RUN_TIMEOUT_SECONDS = 30;

/** What the extension does in the session whose tool ran, by the session's id. */
export interface DesktopToolsHost extends BrowserToolsHost {
	showPane(sessionId: string, pane: AgentPane): void;
	/** Shows a file of the session's folder in the Files pane, at its lines; returns its path in the folder. */
	showFile(sessionId: string, path: string, lines: LineRange | null): string;
	/** A tab's last lines, or the list of tabs when `tab` is undefined. */
	readTerminal(sessionId: string, tab: string | undefined, lines: number): Promise<string>;
	/** Runs a command in the tab named, or in a new one, and shows the Terminal pane. */
	runInTerminal(
		sessionId: string,
		run: { command: string; tab: string | undefined; timeoutMs: number },
		signal: AbortSignal | undefined,
		onOutput: (tab: string, output: string) => void,
	): Promise<RunResult>;
}

const VISUAL_DESCRIPTION = [
	"Show the user a page you write as a card in the conversation: a diagram, an animation or an interactive explanation of an algorithm, an architecture, a design, a data flow. The card fits the page's height (up to a limit, then it scrolls), can be opened large, and stays in the conversation.",
	"The page runs in a sandboxed frame: inline <script> and <style> work (SVG, canvas, CSS animations, requestAnimationFrame, buttons, sliders, keyboard), but nothing loads from outside: no URLs, CDNs, fonts or fetch; images only as data: URLs. No alert, forms, pop-ups, storage that lasts or links that navigate.",
	"Write it self-contained, without libraries. The CSS variables --bg, --surface, --surface2, --text, --muted, --faint, --border, --accent, --accent-bg, --ok, --warn, --err, --info, --font and --mono follow the app's light and dark theme; use them so the page fits both. The body has 16px padding; size content to the width (around 600-900px) rather than fixed widths, and keep it under about 700px tall.",
	"For a step-by-step explanation, give controls (play/pause, step, reset) and label each step. Write the labels in the user's language.",
].join(" ");

const PANE_TEXT: Record<AgentPane, string> = {
	changes:
		"Changes (the uncommitted changes as diffs, to review, comment on, stage and commit; show it after editing files)",
	terminal: "Terminal (the session's terminal tabs; terminal_run shows it by itself)",
	browser: "Browser (the session's browser tabs; browser_open shows it by itself)",
	files: "Files (the session's folder and a read-only view of one file; give path, and line to point at a line)",
	design: "Design (the canvas of the session's designs; design_write and design_edit show it by themselves)",
};

/** The desktop's own tools for every session. */
export function desktopTools(host: DesktopToolsHost): InlineExtension {
	return {
		name: "desktop",
		hidden: true,
		factory: (diffra) => {
			diffra.registerTool(
				defineTool({
					name: SHOW_PANE_TOOL_NAME,
					label: "Show pane",
					description: `Show the user a pane of Diffra Desktop's side panel, next to the conversation: ${AGENT_PANES.map((pane) => PANE_TEXT[pane]).join("; ")}. The pane opens with a mark until the user looks at it; it does not replace a pane the user has on screen.`,
					promptSnippet: "Show the user a pane of the desktop's side panel",
					parameters: Type.Object({
						pane: Type.Enum([...AGENT_PANES], { description: "The pane to show" }),
						path: Type.Optional(
							Type.String({
								description: "With files: the file to show, relative to the session's folder",
							}),
						),
						line: Type.Optional(
							Type.Integer({ minimum: 1, description: "With files and path: the line to scroll to and mark" }),
						),
						end_line: Type.Optional(
							Type.Integer({ minimum: 1, description: "With files, path and line: the last line to mark" }),
						),
					}),
					annotations: { readOnlyHint: true },
					async execute(_toolCallId, { pane, path, line, end_line }, _signal, _onUpdate, ctx) {
						const sessionId = ctx.sessionManager.getSessionId();
						if (pane === "files" && path !== undefined) {
							const lines = line === undefined ? null : { start: line, end: Math.max(line, end_line ?? line) };
							const shown = host.showFile(sessionId, path, lines);
							const at =
								lines === null
									? ""
									: lines.end > lines.start
										? ` at lines ${lines.start}-${lines.end}`
										: ` at line ${lines.start}`;
							return {
								content: [
									{ type: "text", text: `The Files pane shows ${shown}${at} in the user's side panel.` },
								],
								details: { pane, path: shown, lines },
							};
						}
						host.showPane(sessionId, pane);
						return {
							content: [{ type: "text", text: `The ${pane} pane is open in the user's side panel.` }],
							details: { pane },
						};
					},
				}),
			);
			diffra.registerTool(
				defineTool({
					name: TERMINAL_READ_TOOL_NAME,
					label: "Read terminal",
					description:
						"Read the last lines of a tab of Diffra Desktop's Terminal pane, as the user sees them: the user's shells in the session's folder (and the ones terminal_run opened), and the read-only output of background commands. Without a tab, list the tabs with their shell and whether they still run.",
					promptSnippet: "Read a tab of the desktop's Terminal pane, or list its tabs",
					parameters: Type.Object({
						tab: Type.Optional(
							Type.String({
								description: 'The tab\'s name, such as "pwsh 1" or "bash 2"; leave it out to list the tabs',
							}),
						),
						lines: Type.Optional(
							Type.Integer({
								minimum: 1,
								maximum: 1000,
								description: `How many of the last lines to read (default ${TERMINAL_READ_LINES})`,
							}),
						),
					}),
					annotations: { readOnlyHint: true },
					async execute(_toolCallId, { tab, lines }, _signal, _onUpdate, ctx) {
						const count = lines ?? TERMINAL_READ_LINES;
						const text = await host.readTerminal(ctx.sessionManager.getSessionId(), tab, count);
						return {
							content: [{ type: "text", text: text === "" ? "(The tab shows nothing yet.)" : text }],
							details: { tab: tab ?? null, lines: count },
						};
					},
				}),
			);
			diffra.registerTool(
				defineTool({
					name: TERMINAL_RUN_TOOL_NAME,
					label: "Run in terminal",
					description: `Run a command in a tab of Diffra Desktop's Terminal pane, as if the user typed it: in the tab named, or in a new tab with the session's shell in the session's folder. The user sees it run and can take over. Waits until the shell shows its prompt again or \`timeout\` seconds pass (default ${RUN_TIMEOUT_SECONDS}), and returns what the command printed, without its exit code. A command still running then (a dev server, a prompt waiting for input) keeps running in its tab; read it later with terminal_read. Use bash or powershell for ordinary non-interactive commands, including tests, builds and Git; the user can see those commands and their output in Overview → Background without opening a terminal. Use terminal_run only when the user needs to interact with the command or explicitly asks to run it in the terminal.`,
					promptSnippet:
						"Run a command in the desktop's Terminal pane when the user needs to interact with it or asks to see it there",
					parameters: Type.Object({
						command: Type.String({
							description: "One command line to type into the tab; join several commands with && or ;",
						}),
						tab: Type.Optional(
							Type.String({ description: 'The tab\'s name, such as "pwsh 1"; leave it out to open a new tab' }),
						),
						timeout: Type.Optional(
							Type.Integer({
								minimum: 1,
								maximum: 600,
								description: `Seconds to wait for the prompt to come back (default ${RUN_TIMEOUT_SECONDS})`,
							}),
						),
					}),
					async execute(_toolCallId, { command, tab, timeout }, signal, onUpdate, ctx) {
						const result = await host.runInTerminal(
							ctx.sessionManager.getSessionId(),
							{ command, tab, timeoutMs: (timeout ?? RUN_TIMEOUT_SECONDS) * 1000 },
							signal,
							(name, output) =>
								onUpdate?.({
									content: [{ type: "text", text: output }],
									details: { tab: name, end: "running" },
								}),
						);
						return {
							content: [
								{ type: "text", text: `${endText(result.tab, result.end)}\n${result.output || "(no output)"}` },
							],
							details: { tab: result.tab, end: result.end.kind },
						};
					},
				}),
			);
			diffra.registerTool(
				defineTool({
					name: SHOW_VISUAL_TOOL_NAME,
					label: "Show visual",
					description: VISUAL_DESCRIPTION,
					promptSnippet:
						"Show a self-contained HTML page (diagram, animation, interactive explanation) as a card in the conversation",
					promptGuidelines: [
						"When an explanation is clearer drawn, animated or explored than written (how an algorithm runs step by step, a system's architecture, a data flow, a state machine, a comparison), show it with show_visual; for a plain flowchart a mermaid code block is enough.",
					],
					parameters: Type.Object({
						title: Type.String({ description: "A short title for the card, in the user's language" }),
						html: Type.String({
							minLength: 1,
							maxLength: VISUAL_HTML_LIMIT,
							description:
								"The page's body: HTML with inline <style> and <script>, self-contained (no external URLs)",
						}),
					}),
					annotations: { readOnlyHint: true },
					async execute(_toolCallId, { title }) {
						return {
							content: [{ type: "text", text: `The visual "${title}" is shown in the conversation as a card.` }],
							details: { shown: true },
						};
					},
				}),
			);
			registerBrowserTools(diffra, host);
		},
	};
}

// What the model reads before a command's output: how waiting for it ended.
function endText(tab: string, end: RunEnd): string {
	switch (end.kind) {
		case "prompt":
			return `Ran in ${tab}; the prompt is back. Output:`;
		case "exited":
			return `The shell of ${tab} exited with code ${end.code}. Output:`;
		case "timeout":
			return `Still running in ${tab} after ${end.seconds}s, or waiting for input; it keeps running. Output so far (terminal_read reads more later):`;
		case "stopped":
			return `Stopped waiting: the run was stopped. The command keeps running in ${tab}. Output so far:`;
	}
}
