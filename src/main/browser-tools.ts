// Diffra Desktop's browser tools, registered with its other desktop tools (desktop-tools.ts): Diffra opens pages in
// the session's Browser pane, where the user sees them, reads them, clicks, types, takes screenshots and reads the
// console and network (browser-service.ts does the work). The approval mode decides about them by their
// annotations: reading never asks; opening a page is read-only too, because the site approval asks before any
// site off this machine; clicking and typing change things, so the mode asks, as for any such tool. Opening,
// clicking and typing run one at a time, as they act on the same page. At a sign-in page a tool ends the run, so
// the user signs in; typing never reaches a password or code field.
import type { ExtensionAPI } from "@diffra-ai/cli";
import { defineTool } from "@diffra-ai/cli";
import { Type } from "typebox";
import type { ConsoleEntry, NetworkEntry } from "../shared/browser.ts";
import type { ActOutcome, BrowserService, OpenOutcome, PageState } from "./browser-service.ts";
import { type ElementName, elementText } from "./page-agent.ts";

export const BROWSER_OPEN_TOOL_NAME = "browser_open";
export const BROWSER_READ_TOOL_NAME = "browser_read";
export const BROWSER_CLICK_TOOL_NAME = "browser_click";
export const BROWSER_TYPE_TOOL_NAME = "browser_type";
export const BROWSER_SCREENSHOT_TOOL_NAME = "browser_screenshot";
export const BROWSER_CONSOLE_TOOL_NAME = "browser_console";
export const BROWSER_NETWORK_TOOL_NAME = "browser_network";

/** What the tools use of a session's browser. */
export type BrowserTools = Pick<
	BrowserService,
	"open" | "read" | "click" | "type" | "screenshot" | "consoleLog" | "networkLog" | "describeTabs"
>;

/** The session's browser, by the session's id; throws where there is none (a session without a desktop). */
export interface BrowserToolsHost {
	browser(sessionId: string): BrowserTools;
}

// How many of the latest console messages and requests the tools give Diffra.
const LOG_LINES = 100;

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
				"Read the page of a Browser pane tab as text: its title and address, its text, and the elements you can act on, each with a reference such as [e4] for browser_click and browser_type. References belong to this read: read again after the page changed. Password and one-time-code fields are marked; the user types those.",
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
				return actResult(outcome, element, (target) => `Clicked ${target}.`);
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
				return actResult(outcome, element, (target) => `Typed into ${target}${submit ? " and submitted it" : ""}.`);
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
			description: `Read the console of a Browser pane tab's page since it loaded: logs, warnings, errors and uncaught exceptions, with where they came from (the latest ${LOG_LINES}).`,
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
				return {
					content: [{ type: "text", text: `Console of tab ${log.tab}:\n${text}` }],
					details: { tab: log.tab },
				};
			},
		}),
	);
	diffra.registerTool(
		defineTool({
			name: BROWSER_NETWORK_TOOL_NAME,
			label: "Browser",
			description: `Read the network requests of a Browser pane tab's page since it loaded: method, address, status and time, or why one failed (the latest ${LOG_LINES}).`,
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
				return {
					content: [{ type: "text", text: `Requests of tab ${log.tab}:\n${text}` }],
					details: { tab: log.tab },
				};
			},
		}),
	);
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

function actResult(outcome: ActOutcome, element: string, done: (target: string) => string) {
	if (outcome.kind === "done") {
		const text = `${done(elementText(outcome.target))} The page is now “${outcome.page.title}” (${outcome.page.url}).${pageNotes(outcome.page)}`;
		return pageResult(text, outcome.page.signIn, { tab: outcome.tab, target: stepTarget(outcome.target) });
	}
	const refused = outcome.outcome;
	switch (refused.kind) {
		case "missing":
			return failure(
				`No element [${element}] on the page: it changed since you read it. Read it again with browser_read.`,
				{
					tab: outcome.tab,
				},
			);
		case "disabled":
			return failure(`${elementText(refused.target)} is disabled.`, {
				tab: outcome.tab,
				target: stepTarget(refused.target),
			});
		case "secret":
			return failure(
				`${elementText(refused.target)} is a password or one-time-code field. Diffra never types into those: ask the user to type it in the Browser pane.`,
				{ tab: outcome.tab, target: stepTarget(refused.target) },
			);
		case "not-editable":
			return failure(`${elementText(refused.target)} takes no typing.`, {
				tab: outcome.tab,
				target: stepTarget(refused.target),
			});
	}
}

// An element as its step names it, as the board does: “Sign in”, or its role when it has no name.
function stepTarget(element: ElementName): string {
	return element.name ? `“${element.name}”` : element.role;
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
