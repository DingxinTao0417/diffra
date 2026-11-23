// The Browser pane of one session: its tabs (pages in the browser's own profile, or a new tab's start page), who
// drives each tab (the user, or Diffra with what it does, or the user who took it over), and the dev servers of
// the session folder's `.diffra/launch.json`. Main keeps them per session and sends them in the session stream;
// each tab's console messages and network requests have a stream of their own.

/** Who drives a tab: the user, Diffra (saying what it does now), or the user who took the tab over from Diffra. */
export type TabControl = { kind: "user" } | { kind: "diffra"; activity: string } | { kind: "taken-over" };

/** A browser tab; a null `url` is a new tab's start page. */
export interface BrowserTab {
	id: string;
	url: string | null;
	title: string;
	loading: boolean;
	canGoBack: boolean;
	canGoForward: boolean;
	control: TabControl;
	/** Diffra stopped at this page because it asks for a password or a code; cleared when the tab navigates. */
	signIn: boolean;
}

/** Where a dev server stands; `line` is the last line it printed before it exited. */
export type DevServerStatus =
	| { kind: "stopped" }
	| { kind: "starting" }
	| { kind: "running" }
	| { kind: "exited"; code: number; line: string | null };

/** A dev server of `.diffra/launch.json`: a command the session's shell runs, and the port it answers on. */
export interface DevServer {
	name: string;
	command: string;
	port: number;
	/** The page to open on the port, such as `/` or `/login`. */
	path: string;
	status: DevServerStatus;
}

/** What `.diffra/launch.json` held when it was last read. */
export type LaunchFile = { kind: "missing" } | { kind: "invalid"; error: string } | { kind: "loaded" };

/** A session's browser tabs in their order, the one the pane shows, and its dev servers. */
export interface BrowserState {
	tabs: BrowserTab[];
	active: string | null;
	servers: DevServer[];
	launch: LaunchFile;
}

/** The size and place of the pane's page area in a window, in CSS pixels. */
export interface PageBounds {
	x: number;
	y: number;
	width: number;
	height: number;
}

/** A console message of a tab's page. */
export interface ConsoleEntry {
	id: number;
	level: "error" | "warning" | "info" | "log" | "debug";
	text: string;
	/** Where it came from, such as `login.tsx:42`; null when the page did not say. */
	source: string | null;
}

/** A network request of a tab's page; `status` and `ms` are null until it ends, `failed` says why it failed. */
export interface NetworkEntry {
	id: number;
	method: string;
	url: string;
	status: number | null;
	statusText: string;
	failed: string | null;
	ms: number | null;
}

/** What a tab's page logged and requested since it loaded, oldest first. */
export interface BrowserLog {
	console: ConsoleEntry[];
	network: NetworkEntry[];
}

/** A change to a tab's log: a message, a request added or changed (by id), or a new page that starts empty. */
export type BrowserLogEvent =
	| { kind: "console"; entry: ConsoleEntry }
	| { kind: "network"; entry: NetworkEntry }
	| { kind: "clear" };

/** How many console messages and requests a tab's log keeps, each. */
export const BROWSER_LOG_LIMIT = 500;

/** Returns the log after `event`; never changes the log it is given. */
export function applyBrowserLogEvent(log: BrowserLog, event: BrowserLogEvent): BrowserLog {
	switch (event.kind) {
		case "console":
			return { ...log, console: [...log.console, event.entry].slice(-BROWSER_LOG_LIMIT) };
		case "network": {
			const known = log.network.some((entry) => entry.id === event.entry.id);
			const network = known
				? log.network.map((entry) => (entry.id === event.entry.id ? event.entry : entry))
				: [...log.network, event.entry].slice(-BROWSER_LOG_LIMIT);
			return { ...log, network };
		}
		case "clear":
			return { console: [], network: [] };
	}
}
