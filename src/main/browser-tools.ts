// Diffra Desktop's browser tools, registered with its other desktop tools (desktop-tools.ts): Diffra opens pages in
// the session's Browser pane, where the user sees them, reads them, clicks, types, hovers, presses keys, chooses
// options, drags, uploads files of the session's folder, waits for the page, runs code on pages of this machine,
// resizes the viewport, takes screenshots and reads the console and network (browser-service.ts does the work).
// The approval mode decides about them by their annotations: reading, waiting, hovering and resizing never ask;
// opening a page is read-only too, because the site approval asks before any site off this machine; clicking,
// typing, keys, options, drags, uploads, code and history (a reload can send a form again) change things, so the
// mode asks, as for any such tool. Tools that act on the page run one at a time. At a sign-in page a tool ends the
// run, so the user signs in; typing and keys never reach a password or code field.
import { statSync } from "node:fs";
import type { ExtensionAPI } from "@diffra-ai/cli";
import { defineTool } from "@diffra-ai/cli";
import { Type } from "typebox";
import type { ConsoleEntry, NetworkEntry } from "../shared/browser.ts";
import { chordText, keyEvents, parseKeys } from "./browser-keys.ts";
import type {
	ActOutcome,
	BrowserService,
	DragOutcome,
	EvaluateOutcome,
	LogOutcome,
	NavigateOutcome,
	OpenOutcome,
	PageState,
	PressOutcome,
	SelectOptionOutcome,
	WaitFor,
	WaitOutcome,
} from "./browser-service.ts";
import { resolveInside } from "./file-service.ts";
import { type ElementName, elementText, type Refusal } from "./page-agent.ts";

export const BROWSER_OPEN_TOOL_NAME = "browser_open";
export const BROWSER_READ_TOOL_NAME = "browser_read";
export const BROWSER_CLICK_TOOL_NAME = "browser_click";
export const BROWSER_TYPE_TOOL_NAME = "browser_type";
export const BROWSER_SCREENSHOT_TOOL_NAME = "browser_screenshot";
export const BROWSER_CONSOLE_TOOL_NAME = "browser_console";
export const BROWSER_NETWORK_TOOL_NAME = "browser_network";
export const BROWSER_NAVIGATE_TOOL_NAME = "browser_navigate";
export const BROWSER_HOVER_TOOL_NAME = "browser_hover";
export const BROWSER_PRESS_KEY_TOOL_NAME = "browser_press_key";
export const BROWSER_SELECT_TOOL_NAME = "browser_select";
export const BROWSER_WAIT_TOOL_NAME = "browser_wait";
export const BROWSER_EVALUATE_TOOL_NAME = "browser_evaluate";
export const BROWSER_UPLOAD_TOOL_NAME = "browser_upload";
export const BROWSER_DRAG_TOOL_NAME = "browser_drag";
export const BROWSER_RESIZE_TOOL_NAME = "browser_resize";

/** What the tools use of a session's browser. */
export type BrowserTools = Pick<
	BrowserService,
	| "open"
	| "read"
	| "click"
	| "type"
	| "screenshot"
	| "consoleLog"
	| "networkLog"
	| "navigateHistory"
	| "hover"
	| "press"
	| "selectOption"
	| "wait"
	| "evaluate"
	| "upload"
	| "drag"
	| "resize"
	| "describeTabs"
>;

/** The session's browser, by the session's id; throws where there is none (a session without a desktop). */
export interface BrowserToolsHost {
	browser(sessionId: string): BrowserTools;
}

// How many of the latest console messages and requests the tools give Diffra.
const LOG_LINES = 100;
// How long `browser_wait` waits for a condition when the call does not say, and at most, in seconds.
const WAIT_SECONDS = 10;
const WAIT_MAX_SECONDS = 30;

const tab = Type.Optional(
	Type.String({
		description: 'The tab\'s id, such as "b2"; leave it out for your tab (the one you opened or used last)',
	}),
);
const ref = Type.String({ description: 'The element\'s reference from browser_read, such as "e4"' });

/** Registers the browser tools in the desktop's extension. */
export function registerBrowserTools(diffra: Pick<ExtensionAPI, "registerTool">, host: BrowserToolsHost): void {
	diffra.registerTool(
		defineTool({
			name: BROWSER_OPEN_TOOL_NAME,
			label: "Browser",
			description:
				"Open a page in Diffra Desktop's Browser pane, where the user sees it: a web address, or a dev server of the project's .diffra/launch.json by its name (started in a Terminal tab when it is not running; the page opens once its port answers). Pages on this machine (localhost) open at once; any other site asks the user first. It opens in your tab (the one you opened or used last) unless new_tab is true. Read the page with browser_read next. The browser keeps the user's own sign-ins; at a sign-in page you stop and the user signs in.",
			promptSnippet: "Open a page or a dev server in the desktop's Browser pane",
			parameters: Type.Object({
				url: Type.Optional(Type.String({ description: "The web address, such as localhost:5173/login" })),
				server: Type.Optional(
					Type.String({ description: "The name of a dev server in .diffra/launch.json, instead of url" }),
				),
				new_tab: Type.Optional(Type.Boolean({ description: "Open a new tab instead of using yours" })),
			}),
			annotations: { readOnlyHint: true },
			executionMode: "sequential",
			async execute(_toolCallId, { url, server, new_tab }, signal, _onUpdate, ctx) {
				if ((url === undefined) === (server === undefined)) throw new Error("Give either url or server.");
				const browser = host.browser(ctx.sessionManager.getSessionId());
				const outcome = await browser.open(
					url === undefined ? { kind: "server", name: server ?? "" } : { kind: "url", url },
					new_tab ?? false,
					signal,
				);
				return openResult(outcome, browser);
			},
		}),
	);
	diffra.registerTool(
		defineTool({
			name: BROWSER_READ_TOOL_NAME,
			label: "Browser",
			description:
				"Read the page of a Browser pane tab as text: its title and address, its text, and the elements you can act on, each with a reference such as [e4] for browser_click, browser_type and the other browser tools. References belong to this read: read again after the page changed. Password and one-time-code fields are marked; the user types those.",
			promptSnippet: "Read a Browser pane tab's page as text with references to its elements",
			parameters: Type.Object({ tab }),
			annotations: { readOnlyHint: true },
			async execute(_toolCallId, { tab: tabId }, signal, _onUpdate, ctx) {
				const browser = host.browser(ctx.sessionManager.getSessionId());
				const { tab: shown, read, signIn } = await browser.read(tabId, signal);
				const more = read.more > 0 ? `\n… ${read.more} more lines past what fits here.` : "";
				const text = `Tab ${shown} · ${read.title || "(no title)"}\n${read.url}\n\n${read.text || "(The page shows no text.)"}${more}`;
				return pageResult(text, signIn, { tab: shown, url: read.url });
			},
		}),
	);
	diffra.registerTool(
		defineTool({
			name: BROWSER_CLICK_TOOL_NAME,
			label: "Browser",
			description:
				"Click an element of a Browser pane tab's page by its reference from browser_read, such as a link or a button; the user sees where you clicked. Waits briefly for a page it opens. A page of a site the user has not allowed is not followed.",
			promptSnippet: "Click an element of a Browser pane tab's page",
			parameters: Type.Object({ ref, tab }),
			executionMode: "sequential",
			async execute(_toolCallId, { ref: element, tab: tabId }, signal, _onUpdate, ctx) {
				const outcome = await host.browser(ctx.sessionManager.getSessionId()).click(tabId, element, signal);
				return actResult(outcome, (target) => `Clicked ${target}.`);
			},
		}),
	);
	diffra.registerTool(
		defineTool({
			name: BROWSER_TYPE_TOOL_NAME,
			label: "Browser",
			description:
				"Type text into a field of a Browser pane tab's page by its reference from browser_read; the text replaces what the field holds. With submit, submit its form (or press Enter) afterwards. Never types into password or one-time-code fields: the user types those.",
			promptSnippet: "Type into a field of a Browser pane tab's page",
			parameters: Type.Object({
				ref,
				text: Type.String({ description: "The text to type" }),
				submit: Type.Optional(
					Type.Boolean({ description: "Submit the field's form, or press Enter, after typing" }),
				),
				tab,
			}),
			executionMode: "sequential",
			async execute(_toolCallId, { ref: element, text, submit, tab: tabId }, signal, _onUpdate, ctx) {
				const outcome = await host
					.browser(ctx.sessionManager.getSessionId())
					.type(tabId, { ref: element, text, submit: submit ?? false }, signal);
				return actResult(outcome, (target) => `Typed into ${target}${submit ? " and submitted it" : ""}.`);
			},
		}),
	);
	diffra.registerTool(
		defineTool({
			name: BROWSER_SCREENSHOT_TOOL_NAME,
			label: "Browser",
			description:
				"Take a screenshot of a Browser pane tab's page as the user sees it, for layout and visual checks; browser_read is cheaper for text.",
			promptSnippet: "Take a screenshot of a Browser pane tab",
			parameters: Type.Object({ tab }),
			annotations: { readOnlyHint: true },
			async execute(_toolCallId, { tab: tabId }, signal, _onUpdate, ctx) {
				const shot = await host.browser(ctx.sessionManager.getSessionId()).screenshot(tabId, signal);
				return {
					content: [
						{ type: "text", text: `Screenshot of tab ${shot.tab}.` },
						{ type: "image", data: shot.png, mimeType: "image/png" },
					],
					details: { tab: shot.tab },
				};
			},
		}),
	);
	diffra.registerTool(
		defineTool({
			name: BROWSER_CONSOLE_TOOL_NAME,
			label: "Browser",
			description: `Read the console of a Browser pane tab's page since it loaded: logs, warnings, errors and uncaught exceptions, with where they came from (the latest ${LOG_LINES}). It keeps recording while the user has DevTools open on the tab.`,
			promptSnippet: "Read a Browser pane tab's console",
			parameters: Type.Object({
				tab,
				errors: Type.Optional(Type.Boolean({ description: "Only errors and warnings" })),
			}),
			annotations: { readOnlyHint: true },
			async execute(_toolCallId, { tab: tabId, errors }, signal, _onUpdate, ctx) {
				const log = await host.browser(ctx.sessionManager.getSessionId()).consoleLog(tabId, signal);
				const entries = errors
					? log.entries.filter((entry) => entry.level === "error" || entry.level === "warning")
					: log.entries;
				const text =
					entries.length === 0
						? "Nothing was logged since the page loaded."
						: entries.slice(-LOG_LINES).map(consoleLine).join("\n");
				return logResult(log, `Console of tab ${log.tab}:\n${text}`);
			},
		}),
	);
	diffra.registerTool(
		defineTool({
			name: BROWSER_NETWORK_TOOL_NAME,
			label: "Browser",
			description: `Read the network requests of a Browser pane tab's page since it loaded: method, address, status and time, or why one failed (the latest ${LOG_LINES}). It keeps recording while the user has DevTools open on the tab.`,
			promptSnippet: "Read a Browser pane tab's network requests",
			parameters: Type.Object({
				tab,
				filter: Type.Optional(Type.String({ description: "Only requests whose address contains this text" })),
			}),
			annotations: { readOnlyHint: true },
			async execute(_toolCallId, { tab: tabId, filter }, signal, _onUpdate, ctx) {
				const log = await host.browser(ctx.sessionManager.getSessionId()).networkLog(tabId, signal);
				const entries = filter ? log.entries.filter((entry) => entry.url.includes(filter)) : log.entries;
				const text =
					entries.length === 0
						? "No requests since the page loaded."
						: entries.slice(-LOG_LINES).map(networkLine).join("\n");
				return logResult(log, `Requests of tab ${log.tab}:\n${text}`);
			},
		}),
	);
	diffra.registerTool(
		defineTool({
			name: BROWSER_NAVIGATE_TOOL_NAME,
			label: "Browser",
			description:
				"Go back or forward in a Browser pane tab's history, or reload its page, as the pane's buttons do. Going to a page of a site the user has not allowed asks first. A reload sends a form again when the page came from one. To open an address, use browser_open.",
			promptSnippet: "Go back, forward or reload in a Browser pane tab",
			parameters: Type.Object({
				action: Type.Union([Type.Literal("back"), Type.Literal("forward"), Type.Literal("reload")], {
					description: "back, forward or reload",
				}),
				tab,
			}),
			executionMode: "sequential",
			async execute(_toolCallId, { action, tab: tabId }, signal, _onUpdate, ctx) {
				const outcome = await host
					.browser(ctx.sessionManager.getSessionId())
					.navigateHistory(tabId, action, signal);
				return navigateResult(outcome, action);
			},
		}),
	);
	diffra.registerTool(
		defineTool({
			name: BROWSER_HOVER_TOOL_NAME,
			label: "Browser",
			description:
				"Move the pointer over an element of a Browser pane tab's page by its reference from browser_read, as the user's mouse would: for menus, tooltips and hover styles. Read the page again to see what showed.",
			promptSnippet: "Hover over an element of a Browser pane tab's page",
			parameters: Type.Object({ ref, tab }),
			annotations: { readOnlyHint: true },
			executionMode: "sequential",
			async execute(_toolCallId, { ref: element, tab: tabId }, signal, _onUpdate, ctx) {
				const outcome = await host.browser(ctx.sessionManager.getSessionId()).hover(tabId, element, signal);
				return actResult(outcome, (target) => `Hovered over ${target}.`);
			},
		}),
	);
	diffra.registerTool(
		defineTool({
			name: BROWSER_PRESS_KEY_TOOL_NAME,
			label: "Browser",
			description:
				'Press a key or a combination in a Browser pane tab\'s page as real key events: on the element named by its reference from browser_read (focused first), or on what has the focus. Keys such as "Enter", "Escape", "Tab", "ArrowDown", "PageDown", "F5", one character, or a combination such as "Control+A", "Shift+Tab" or "ControlOrMeta+A" (Meta on macOS, Control elsewhere). Never reaches a password or one-time-code field. The tab must be on screen in the Browser pane. Use browser_type for text.',
			promptSnippet: "Press a key or a key combination in a Browser pane tab's page",
			parameters: Type.Object({
				key: Type.String({
					minLength: 1,
					maxLength: 60,
					description: 'The key or combination, such as "Enter" or "Control+A"',
				}),
				ref: Type.Optional(
					Type.String({
						description: "The element's reference from browser_read; leave it out for what has the focus",
					}),
				),
				tab,
			}),
			executionMode: "sequential",
			async execute(_toolCallId, { key, ref: element, tab: tabId }, signal, _onUpdate, ctx) {
				const chord = parseKeys(key, process.platform);
				const keys = chordText(chord);
				const outcome = await host
					.browser(ctx.sessionManager.getSessionId())
					.press(tabId, { keys, events: keyEvents(chord, process.platform), ref: element }, signal);
				return pressResult(outcome, keys);
			},
		}),
	);
	diffra.registerTool(
		defineTool({
			name: BROWSER_SELECT_TOOL_NAME,
			label: "Browser",
			description:
				"Choose options of a <select> on a Browser pane tab's page by its reference from browser_read: each option by its value or by the label the user sees. Several only where the select takes several; the others are no longer chosen. For a menu that is not a <select>, click it and then its option.",
			promptSnippet: "Choose options of a select in a Browser pane tab's page",
			parameters: Type.Object({
				ref,
				values: Type.Array(Type.String(), {
					minItems: 1,
					maxItems: 50,
					description: "The options to choose, by value or label",
				}),
				tab,
			}),
			executionMode: "sequential",
			async execute(_toolCallId, { ref: element, values, tab: tabId }, signal, _onUpdate, ctx) {
				const outcome = await host
					.browser(ctx.sessionManager.getSessionId())
					.selectOption(tabId, element, values, signal);
				return selectResult(outcome);
			},
		}),
	);
	diffra.registerTool(
		defineTool({
			name: BROWSER_WAIT_TOOL_NAME,
			label: "Browser",
			description: `Wait in a Browser pane tab until its page shows a text, stops showing one, or shows an element (a CSS selector), looking four times a second for up to timeout seconds (default ${WAIT_SECONDS}, at most ${WAIT_MAX_SECONDS}); or wait a number of seconds. Give one of text, text_gone, selector and seconds.`,
			promptSnippet: "Wait for text or an element in a Browser pane tab's page, or for some seconds",
			parameters: Type.Object({
				text: Type.Optional(Type.String({ minLength: 1, description: "Wait until the page shows this text" })),
				text_gone: Type.Optional(
					Type.String({ minLength: 1, description: "Wait until the page no longer shows this text" }),
				),
				selector: Type.Optional(
					Type.String({ minLength: 1, description: "Wait until an element matching this CSS selector shows" }),
				),
				seconds: Type.Optional(
					Type.Number({ minimum: 0.1, maximum: WAIT_MAX_SECONDS, description: "Just wait this many seconds" }),
				),
				timeout: Type.Optional(
					Type.Integer({
						minimum: 1,
						maximum: WAIT_MAX_SECONDS,
						description: `How long to wait for text, text_gone or selector, in seconds (default ${WAIT_SECONDS})`,
					}),
				),
				tab,
			}),
			annotations: { readOnlyHint: true },
			executionMode: "sequential",
			async execute(
				_toolCallId,
				{ text, text_gone, selector, seconds, timeout, tab: tabId },
				signal,
				_onUpdate,
				ctx,
			) {
				const waits: WaitFor[] = [
					...(text === undefined ? [] : [{ kind: "text", text } as const]),
					...(text_gone === undefined ? [] : [{ kind: "text-gone", text: text_gone } as const]),
					...(selector === undefined ? [] : [{ kind: "selector", selector } as const]),
					...(seconds === undefined ? [] : [{ kind: "seconds", seconds } as const]),
				];
				const [wait] = waits;
				if (!wait || waits.length > 1) throw new Error("Give one of text, text_gone, selector and seconds.");
				const outcome = await host
					.browser(ctx.sessionManager.getSessionId())
					.wait(tabId, { for: wait, timeoutSeconds: timeout ?? WAIT_SECONDS }, signal);
				return waitResult(outcome, wait);
			},
		}),
	);
	diffra.registerTool(
		defineTool({
			name: BROWSER_EVALUATE_TOOL_NAME,
			label: "Browser",
			description:
				"Run a JavaScript expression in the page of a Browser pane tab, in the page's own world (its globals, such as an app's state, are there), and get its value as JSON; a promise is awaited. Only on pages of this machine (localhost and the loopback addresses), never on other sites, and never on a sign-in page. The value must be JSON data: return a node's text or attributes, not the node. Runs for at most 10 seconds.",
			promptSnippet: "Run JavaScript in a local page of the Browser pane and get its value",
			parameters: Type.Object({
				expression: Type.String({
					minLength: 1,
					maxLength: 20_000,
					description: "The expression, such as document.title or (() => { …; return value; })()",
				}),
				tab,
			}),
			executionMode: "sequential",
			async execute(_toolCallId, { expression, tab: tabId }, signal, _onUpdate, ctx) {
				const outcome = await host.browser(ctx.sessionManager.getSessionId()).evaluate(tabId, expression, signal);
				return evaluateResult(outcome);
			},
		}),
	);
	diffra.registerTool(
		defineTool({
			name: BROWSER_UPLOAD_TOOL_NAME,
			label: "Browser",
			description:
				"Put files into a file input of a Browser pane tab's page by its reference from browser_read, as if the user picked them. Only files inside the session's folder, named relative to it.",
			promptSnippet: "Upload files of the session's folder into a file input",
			parameters: Type.Object({
				ref,
				paths: Type.Array(Type.String({ minLength: 1, maxLength: 4096 }), {
					minItems: 1,
					maxItems: 20,
					description: "The files, relative to the session's folder",
				}),
				tab,
			}),
			executionMode: "sequential",
			async execute(_toolCallId, { ref: element, paths, tab: tabId }, signal, _onUpdate, ctx) {
				const files = sessionFiles(ctx.cwd, paths);
				const outcome = await host.browser(ctx.sessionManager.getSessionId()).upload(
					tabId,
					element,
					files.map((file) => file.full),
					signal,
				);
				const names = files.map((file) => file.path).join(", ");
				return actResult(outcome, (target) => `Put ${names} into ${target}.`);
			},
		}),
	);
	diffra.registerTool(
		defineTool({
			name: BROWSER_DRAG_TOOL_NAME,
			label: "Browser",
			description:
				"Drag an element of a Browser pane tab's page onto another with the pointer, both by their references from browser_read: draggable items, sortable lists, sliders. The tab must be on screen in the Browser pane.",
			promptSnippet: "Drag an element onto another in a Browser pane tab's page",
			parameters: Type.Object({
				from: Type.String({ description: 'The reference of the element to drag, such as "e4"' }),
				to: Type.String({ description: "The reference of the element to drop it on" }),
				tab,
			}),
			executionMode: "sequential",
			async execute(_toolCallId, { from, to, tab: tabId }, signal, _onUpdate, ctx) {
				const outcome = await host.browser(ctx.sessionManager.getSessionId()).drag(tabId, { from, to }, signal);
				return dragResult(outcome);
			},
		}),
	);
	diffra.registerTool(
		defineTool({
			name: BROWSER_RESIZE_TOOL_NAME,
			label: "Browser",
			description:
				"Give the page of a Browser pane tab a viewport of another size, for a responsive check: it lays out as on a screen that wide (not a phone: no touch, no mobile user agent). Without width and height it follows the pane's size again; it does too when your run ends.",
			promptSnippet: "Resize a Browser pane tab's viewport for a responsive check",
			parameters: Type.Object({
				width: Type.Optional(Type.Integer({ minimum: 240, maximum: 3840, description: "Width in CSS pixels" })),
				height: Type.Optional(Type.Integer({ minimum: 240, maximum: 2160, description: "Height in CSS pixels" })),
				tab,
			}),
			annotations: { readOnlyHint: true },
			executionMode: "sequential",
			async execute(_toolCallId, { width, height, tab: tabId }, signal, _onUpdate, ctx) {
				if ((width === undefined) !== (height === undefined))
					throw new Error("Give both width and height, or neither.");
				const size = width === undefined || height === undefined ? null : { width, height };
				const outcome = await host.browser(ctx.sessionManager.getSessionId()).resize(tabId, size, signal);
				const pane = `${outcome.pane.width}×${outcome.pane.height}`;
				const text = outcome.viewport
					? `The page in tab ${outcome.tab} now lays out at ${outcome.viewport.width}×${outcome.viewport.height} pixels (the pane is ${pane}); browser_screenshot shows it at that size. Resize without a size to go back.`
					: `The page in tab ${outcome.tab} follows the pane's size again (${pane}).`;
				return { content: [{ type: "text", text }], details: { tab: outcome.tab } };
			},
		}),
	);
}

/**
 * Trust boundary (a model's argument): the files an upload names, each inside the session's folder (resolved through
 * links, as the Files pane resolves them) and a file, not a folder.
 */
export function sessionFiles(folder: string, paths: readonly string[]): Array<{ full: string; path: string }> {
	return paths.map((path) => {
		const found = resolveInside(folder, path);
		if (!statSync(found.full).isFile()) throw new Error(`${found.path || path} is a folder, not a file.`);
		return found;
	});
}

function openResult(outcome: OpenOutcome, browser: BrowserTools) {
	switch (outcome.kind) {
		case "opened": {
			const server = outcome.server;
			const started = server ? `The dev server ${server.name} answers on port ${server.port}. ` : "";
			return pageResult(
				`${started}Opened ${outcome.page.url} in tab ${outcome.tab}: “${outcome.page.title}”.${pageNotes(outcome.page)}`,
				outcome.page.signIn,
				server
					? { tab: outcome.tab, url: outcome.page.url, command: server.command, port: String(server.port) }
					: { tab: outcome.tab, url: outcome.page.url },
			);
		}
		case "denied":
			return failure(`The user did not allow opening ${outcome.url}. Do not try to reach it another way.`, {
				url: outcome.url,
			});
		case "server-failed": {
			const { name, status } = outcome.server;
			const end =
				status.kind === "exited"
					? `exited with code ${status.code}${status.line ? `: ${status.line}` : ""}`
					: "was stopped";
			return failure(
				`The dev server ${name} ${end}. Its output is in the Terminal tab "${name}"; read it with terminal_read.\n${browser.describeTabs()}`,
				{ server: name },
			);
		}
		case "server-silent": {
			const { name, port } = outcome.server;
			return failure(
				`The dev server ${name} runs, but nothing answers on port ${port} after ${outcome.seconds}s. Check its Terminal tab "${name}" with terminal_read.`,
				{ server: name },
			);
		}
	}
}

function actResult(outcome: ActOutcome, done: (target: string) => string) {
	if (outcome.kind === "refused") return refusedResult(outcome);
	const text = `${done(elementText(outcome.target))} ${pageLine(outcome.page)}`;
	return pageResult(text, outcome.page.signIn, { tab: outcome.tab, target: stepTarget(outcome.target) });
}

function navigateResult(outcome: NavigateOutcome, action: "back" | "forward" | "reload") {
	switch (outcome.kind) {
		case "done": {
			const did = action === "back" ? "Went back." : action === "forward" ? "Went forward." : "Reloaded the page.";
			return pageResult(`${did} ${pageLine(outcome.page)}`, outcome.page.signIn, {
				tab: outcome.tab,
				url: outcome.page.url,
			});
		}
		case "no-history":
			return failure(`Tab ${outcome.tab} has no page to go ${action} to.`, { tab: outcome.tab });
		case "denied":
			return failure(`The user did not allow opening ${outcome.url}. Do not try to reach it another way.`, {
				tab: outcome.tab,
				url: outcome.url,
			});
	}
}

function pressResult(outcome: PressOutcome, keys: string) {
	if (outcome.kind === "refused") return refusedResult(outcome);
	const on = outcome.target ? elementText(outcome.target) : "the page";
	const blocked = outcome.blocked
		? "\nThe page moved the focus to a password or one-time-code field while the keys arrived; Diffra stopped them there. The user types into those."
		: "";
	return pageResult(
		`Pressed ${keys} on ${on}. ${pageLine(outcome.page)}${blocked}`,
		outcome.page.signIn,
		outcome.target ? { tab: outcome.tab, target: stepTarget(outcome.target) } : { tab: outcome.tab },
	);
}

function selectResult(outcome: SelectOptionOutcome) {
	if (outcome.kind === "refused") return refusedResult(outcome);
	const chosen = outcome.chosen.map((label) => `“${label}”`).join(", ");
	return pageResult(
		`Selected ${chosen} in ${elementText(outcome.target)}. ${pageLine(outcome.page)}`,
		outcome.page.signIn,
		{ tab: outcome.tab, target: stepTarget(outcome.target) },
	);
}

function dragResult(outcome: DragOutcome) {
	if (outcome.kind === "refused") return refusedResult(outcome);
	return pageResult(
		`Dragged ${elementText(outcome.from)} onto ${elementText(outcome.to)}. ${pageLine(outcome.page)}`,
		outcome.page.signIn,
		{ tab: outcome.tab, target: `${stepTarget(outcome.from)} → ${stepTarget(outcome.to)}` },
	);
}

function waitResult(outcome: WaitOutcome, wait: WaitFor) {
	if (outcome.kind === "bad-selector") {
		return failure(
			`The page cannot use "${wait.kind === "selector" ? wait.selector : ""}" as a CSS selector: ${outcome.error}`,
			{
				tab: outcome.tab,
			},
		);
	}
	const met = outcome.kind === "met";
	const what =
		wait.kind === "seconds"
			? `Waited ${wait.seconds}s.`
			: wait.kind === "text"
				? met
					? `“${wait.text}” showed after ${outcome.seconds}s.`
					: `“${wait.text}” did not show within ${outcome.seconds}s.`
				: wait.kind === "text-gone"
					? met
						? `“${wait.text}” was gone after ${outcome.seconds}s.`
						: `“${wait.text}” still shows after ${outcome.seconds}s.`
					: met
						? `An element matching ${wait.selector} showed after ${outcome.seconds}s.`
						: `No element matching ${wait.selector} showed within ${outcome.seconds}s.`;
	const text = `${what} ${pageLine(outcome.page)}`;
	if (!met) return failure(text, { tab: outcome.tab });
	return pageResult(text, outcome.page.signIn, { tab: outcome.tab });
}

function evaluateResult(outcome: EvaluateOutcome) {
	switch (outcome.kind) {
		case "value": {
			const more = outcome.more > 0 ? `\n… ${outcome.more} more characters past what fits here.` : "";
			return pageResult(
				`Value in tab ${outcome.tab}:\n${outcome.json}${more}${pageNotes(outcome.page)}`,
				outcome.page.signIn,
				{ tab: outcome.tab },
			);
		}
		case "threw":
			return failure(`The code threw: ${outcome.error}`, { tab: outcome.tab });
		case "not-local":
			return failure(
				`browser_evaluate runs code only on pages of this machine (localhost and the loopback addresses); ${outcome.url} is not one. On other sites the page holds the user's sign-ins: read it with browser_read instead.`,
				{ tab: outcome.tab },
			);
		case "sign-in":
			return failure(
				`${outcome.url} is a sign-in page: it asks for a password or a one-time code, and Diffra runs no code on it. Ask the user to sign in in the Browser pane and then tell you to go on.`,
				{ tab: outcome.tab },
			);
	}
}

// Why a tool did not act on an element.
function refusedResult(outcome: { tab: string; ref: string; refusal: Refusal }) {
	const refusal = outcome.refusal;
	if (refusal.kind === "missing") {
		return failure(
			`No element [${outcome.ref}] on the page: it changed since you read it. Read it again with browser_read.`,
			{ tab: outcome.tab },
		);
	}
	const element = elementText(refusal.target);
	const details = { tab: outcome.tab, target: stepTarget(refusal.target) };
	switch (refusal.kind) {
		case "disabled":
			return failure(`${element} is disabled.`, details);
		case "secret":
			return failure(
				`${element} is a password or one-time-code field. Diffra never types into those: ask the user to type it in the Browser pane.`,
				details,
			);
		case "not-editable":
			return failure(`${element} takes no typing.`, details);
		case "hidden":
			return failure(
				`${element} has no size on the page: it is hidden. Read the page again with browser_read.`,
				details,
			);
		case "covered":
			return failure(
				`${elementText(refusal.by)} covers the middle of ${element}, so the pointer would reach it instead. Close or move what covers it first.`,
				details,
			);
		case "not-focusable":
			return failure(
				`${element} takes no keyboard focus. Press keys on a field, or on the page without a reference.`,
				details,
			);
		case "frame":
			return failure(
				`The focus is inside ${element}, a frame Diffra does not read. Press keys on an element of the page instead.`,
				details,
			);
		case "not-select":
			return failure(`${element} is not a <select>: click it with browser_click, then click its option.`, details);
		case "no-option":
			return failure(
				`${element} has no option “${refusal.value}”. Its options: ${refusal.options.map((option) => `“${option}”`).join(", ")}.`,
				details,
			);
		case "one-option":
			return failure(`${element} takes one option only.`, details);
		case "not-file":
			return failure(`${element} is not a file input.`, details);
		case "one-file":
			return failure(`${element} takes one file only.`, details);
	}
}

// An element as its step names it, as the board does: “Sign in”, or its role when it has no name.
function stepTarget(element: ElementName): string {
	return element.name ? `“${element.name}”` : element.role;
}

// Where the page stands after an action, with what the model should know about it.
function pageLine(page: PageState): string {
	return `The page is now “${page.title}” (${page.url}).${pageNotes(page)}`;
}

// What the model reads after an action: how the page ended up.
function pageNotes(page: PageState): string {
	const notes: string[] = [];
	if (page.failed) notes.push(`The page failed to load: ${page.failed}.`);
	else if (page.loading) notes.push("The page is still loading.");
	if (page.blocked) {
		notes.push(
			`The page tried to go to ${page.blocked}, a site the user has not allowed, and stayed here. Open it with browser_open to ask the user.`,
		);
	}
	return notes.map((note) => `\n${note}`).join("");
}

// A sign-in page ends the run: the user signs in, then tells Diffra to go on.
function pageResult(text: string, signIn: boolean, details: Record<string, string>) {
	if (!signIn) return { content: [{ type: "text" as const, text }], details };
	return {
		content: [
			{
				type: "text" as const,
				text: `${text}\nThis is a sign-in page: it asks for a password or a one-time code. Stop here and ask the user to sign in in the Browser pane and then tell you to go on. Never ask for their password or code.`,
			},
		],
		details: { ...details, signIn: "stopped" },
		terminate: true,
	};
}

// A log read: what the debugger recorded, and that it stopped recording if it let go of the page.
function logResult(log: LogOutcome<unknown>, text: string) {
	const stopped = log.stopped
		? `\nDiffra stopped recording this tab when its debugger let go of the page (${log.stopped}); nothing after that is here. Open the page again with browser_open and new_tab to record it.`
		: "";
	return { content: [{ type: "text" as const, text: `${text}${stopped}` }], details: { tab: log.tab } };
}

function failure(text: string, details: Record<string, string>) {
	return { content: [{ type: "text" as const, text }], details, isError: true };
}

function consoleLine(entry: ConsoleEntry): string {
	return `[${entry.level}] ${entry.text}${entry.source ? ` (${entry.source})` : ""}`;
}

function networkLine(entry: NetworkEntry): string {
	const end =
		entry.failed !== null
			? `failed: ${entry.failed}`
			: entry.status === null
				? "pending"
				: `${entry.status}${entry.statusText ? ` ${entry.statusText}` : ""}`;
	return `${entry.method} ${entry.url} → ${end}${entry.ms === null ? "" : ` · ${entry.ms} ms`}`;
}
