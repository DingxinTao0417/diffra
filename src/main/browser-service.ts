// The Browser pane's tabs of one session (the BrowserService of design §3): each page is a WebContentsView in the
// browser's own profile (the `persist:browser` partition, apart from the app's session), placed over the pane's
// page area in the window that shows the pane, or kept off every window while none does. Each tab's debugger
// (the Chrome DevTools Protocol) records its console and network for Diffra's tools and carries the key presses,
// drags, evaluations and viewport sizes they send. Inspect (or F12 on the page) opens the tab's own DevTools docked
// beside its page: a second view the pane places next to the page's, given to the page with
// `setDevToolsWebContents`. In Electron 45 they share the page with that debugger (measured: it stays attached, its
// events keep coming and its commands work while they are open), so Diffra's tools go on meanwhile; only a page
// their debugger paused does not answer the page agent, and the tools say so.
// It carries out Diffra's browser tools: while one works on a tab the tab is Diffra's ("Diffra is using this
// tab") until the run ends; the user may take it over, and Diffra's next tool waits until it is handed back. Diffra
// opens pages of other sites than this machine's only after the user allowed them (site-approval.ts), is kept from
// following a page to such a site, never types into password or code fields, and stops at sign-in pages
// (page-agent.ts). The session's dev servers (dev-servers.ts) open here too.
import { randomUUID } from "node:crypto";
import { type BrowserWindow, WebContentsView } from "electron";
import type {
	BrowserState,
	BrowserTab,
	ConsoleEntry,
	DevServer,
	NetworkEntry,
	PageBounds,
	PaneBounds,
} from "../shared/browser.ts";
import type { StringKey } from "../shared/strings.ts";
import type { KeyEvent } from "./browser-keys.ts";
import { BrowserLogRecorder } from "./browser-log.ts";
import type { DevServers } from "./dev-servers.ts";
import {
	AGENT_WORLD,
	agentScript,
	type ElementName,
	elementText,
	isSignInPage,
	type PageAgent,
	type PageRead,
	type Refusal,
	silentPage,
	UPLOAD_MARKER,
	type WaitCondition,
} from "./page-agent.ts";
import { isLocalPage, needsApproval, siteOf, webAddress } from "./site-approval.ts";
import { field, stringField } from "./transcript-steps.ts";

/** What a session gives its browser. */
export interface BrowserSessionContext {
	workspaceId: string;
	t: (key: StringKey, values?: Record<string, string>) => string;
	devServers: DevServers;
	/** Asks the user in the decision area whether Diffra may open a page of a site the workspace has not allowed. */
	askSite(url: string, site: string, signal: AbortSignal | undefined): Promise<"once" | "always" | "deny">;
	/** Diffra shows a tab in the panel, as `show_pane` does: behind the tab on screen, with a dot. */
	showTab(tabId: string): void;
	/** Shows a terminal tab in the panel, such as a dev server's. */
	showTerminalTab(tabId: string): void;
	/** Whether the user has a browser tab on screen: a tab Diffra opens then waits behind the one shown. */
	watching(): boolean;
	onChange(state: BrowserState): void;
}

/** What the app gives every session's browser. */
export interface BrowserAppContext {
	/** The browser's own profile. */
	partition: string;
	openExternal(url: string): void;
	/** The sites a workspace allows always. */
	allowedSites(workspaceId: string): readonly string[];
	allowSite(workspaceId: string, site: string): void;
}

/** What a browser tool targets: a web address, or a dev server of launch.json by its name. */
export type OpenTarget = { kind: "url"; url: string } | { kind: "server"; name: string };

/** What `browser_open` did; `server` is the dev server it opened, if it opened one. */
export type OpenOutcome =
	| { kind: "opened"; tab: string; page: PageState; server: DevServer | null }
	| { kind: "denied"; url: string }
	| { kind: "server-failed"; server: DevServer }
	| { kind: "server-silent"; server: DevServer; seconds: number };

/** Where a tab's page stands after a tool acted on it. */
export interface PageState {
	url: string;
	title: string;
	/** The page did not finish loading in time. */
	loading: boolean;
	/** Why the page failed to load: Chromium's error. */
	failed: string | null;
	/** A page of another site the tab was kept from, because it needs the user's approval. */
	blocked: string | null;
	/** Diffra stops here: the page asks for a password or a code. */
	signIn: boolean;
}

/** What `browser_read` read. */
export interface ReadOutcome {
	tab: string;
	read: PageRead;
	signIn: boolean;
}

/** What a tool's action on an element did, and where the page then stands; `refused` names the element's ref. */
export type ActOutcome =
	| { kind: "done"; tab: string; target: ElementName; page: PageState }
	| { kind: "refused"; tab: string; ref: string; refusal: Refusal };

/** What `browser_navigate` did: the page it went to, nothing to go back or forward to, or the user's refusal. */
export type NavigateOutcome =
	| { kind: "done"; tab: string; page: PageState }
	| { kind: "no-history"; tab: string }
	| { kind: "denied"; tab: string; url: string };

/** What `browser_press_key` did: the element the keys went to (null: the page), and whether the guard stopped one. */
export type PressOutcome =
	| { kind: "pressed"; tab: string; target: ElementName | null; blocked: boolean; page: PageState }
	| { kind: "refused"; tab: string; ref: string; refusal: Refusal };

/** What `browser_select` chose. */
export type SelectOptionOutcome =
	| { kind: "selected"; tab: string; target: ElementName; chosen: string[]; page: PageState }
	| { kind: "refused"; tab: string; ref: string; refusal: Refusal };

/** What `browser_drag` did. */
export type DragOutcome =
	| { kind: "dragged"; tab: string; from: ElementName; to: ElementName; page: PageState }
	| { kind: "refused"; tab: string; ref: string; refusal: Refusal };

/** What `browser_wait` waits for: a condition on the page, or a number of seconds. */
export type WaitFor = WaitCondition | { kind: "seconds"; seconds: number };

/** How `browser_wait` ended, after how many seconds. */
export type WaitOutcome =
	| { kind: "met"; tab: string; seconds: number; page: PageState }
	| { kind: "timeout"; tab: string; seconds: number; page: PageState }
	| { kind: "bad-selector"; tab: string; error: string };

/** What `browser_evaluate` returned: its value as JSON (cut at the limit), what it threw, or why it did not run. */
export type EvaluateOutcome =
	| { kind: "value"; tab: string; json: string; more: number; page: PageState }
	| { kind: "threw"; tab: string; error: string }
	| { kind: "not-local"; tab: string; url: string }
	| { kind: "sign-in"; tab: string; url: string };

/** A page's viewport in CSS pixels. */
export interface ViewportSize {
	width: number;
	height: number;
}

/** What `browser_resize` set: the viewport Diffra chose (null: the pane's again), and the pane's own size. */
export interface ResizeOutcome {
	tab: string;
	viewport: ViewportSize | null;
	pane: ViewportSize;
}

/** A tab's console messages or requests; `stopped` says why its debugger let go of the page, if it did. */
export interface LogOutcome<Entry> {
	tab: string;
	entries: Entry[];
	stopped: string | null;
}

/** One tab: its state as windows see it, its page (once it has one), and what Diffra's tools keep about it. */
interface Tab {
	state: BrowserTab;
	view: WebContentsView | null;
	/** Settles once the view's debugger records the console and network. */
	ready: Promise<void>;
	/** The window the view is placed in, if any. */
	window: BrowserWindow | null;
	recorder: BrowserLogRecorder;
	/** Diffra's tool calls waiting for the user to hand the tab back. */
	handBack: Set<() => void>;
	/** What Diffra did last, shown again when the user hands the tab back. */
	activity: string;
	/** The sign-in page Diffra stopped at; it goes on there once the user tells it to. */
	stoppedAt: string | null;
	/** A page Diffra's navigation was kept from, until a tool reports it. */
	blocked: string | null;
	/** Why the page failed to load (Chromium's error), until the tab navigates again. */
	failed: string | null;
	/** Sites the user allowed once for this tab during the run, so their redirects within the site go through. */
	onceSites: Set<string>;
	/** Whether the first real page replaced the blank page the view starts with, which history then drops. */
	started: boolean;
	/** Why the debugger let go of the page while the tab lives; nothing is recorded or sent through it since. */
	detached: string | null;
	/** The viewport `browser_resize` set, until it sets the pane's again or the run ends. */
	viewport: ViewportSize | null;
	/** What a drag the page started carries, as the debugger intercepted it. */
	dragData: unknown;
	/** The tab's DevTools while they are open: their own view, and the window it is placed in, if any. */
	devtools: { view: WebContentsView; window: BrowserWindow | null } | null;
}

// The size a tab's page has while no window shows it: the pane's last size, or this.
const DEFAULT_SIZE = { width: 1024, height: 768 };
// How long `browser_open` waits for a dev server's port to answer.
const SERVER_TIMEOUT_SECONDS = 60;
// How long a page may take to load before a tool reports it as still loading.
const LOAD_TIMEOUT_MS = 30_000;
// After a click or typing, how long the page has to start navigating, and to finish.
const NAVIGATION_START_MS = 400;
const NAVIGATION_TIMEOUT_MS = 10_000;
// How much of a page `browser_read` gives Diffra, in characters.
const READ_LIMIT = 12_000;
// How long the page agent may take to answer. A page paused in DevTools' debugger never answers.
const AGENT_TIMEOUT_MS = 15_000;
// How often `browser_wait` looks at the page.
const WAIT_POLL_MS = 250;
// How long a page's code may run for `browser_evaluate`, and how much of its value Diffra reads, in characters.
const EVALUATE_TIMEOUT_MS = 10_000;
const EVALUATE_LIMIT = 10_000;
// A drag's pointer moves to its target in this many steps, as a hand moves it.
const DRAG_STEPS = 5;
// Screenshots wider than this are scaled down: enough to read a page, far fewer image tokens.
const SCREENSHOT_WIDTH = 1280;

/** The browser tabs of one session. */
export class BrowserService {
	private readonly session: BrowserSessionContext;
	private readonly app: BrowserAppContext;
	private tabs: Tab[] = [];
	private active: string | null = null;
	// The tab Diffra opened or used last: its tools work there unless they name another.
	private diffraTab: string | null = null;
	private placement: { window: BrowserWindow; bounds: PaneBounds } | null = null;
	private size = DEFAULT_SIZE;
	// Windows whose closing this service follows.
	private readonly watched = new WeakSet<BrowserWindow>();
	private opened = 0;

	constructor(session: BrowserSessionContext, app: BrowserAppContext) {
		this.session = session;
		this.app = app;
	}

	/** The tabs, the one shown and the dev servers, as the session snapshot carries them. */
	state(): BrowserState {
		return {
			tabs: this.tabs.map((tab) => tab.state),
			active: this.active,
			servers: this.session.devServers.list(),
			launch: this.session.devServers.file(),
		};
	}

	/**
	 * Places the shown tab over the pane's page area in `window`, and its DevTools beside it while they are open, or
	 * takes them off that window with null.
	 */
	place(window: BrowserWindow, bounds: PaneBounds | null): void {
		if (bounds) {
			this.placement = { window, bounds };
			const { page } = bounds;
			if (page.width > 0 && page.height > 0) this.size = { width: page.width, height: page.height };
			if (!this.watched.has(window)) {
				this.watched.add(window);
				// Views leave a window before it goes; the pane in another window places them again.
				window.once("close", () => {
					for (const tab of this.tabs) if (tab.window === window) this.detach(tab);
					if (this.placement?.window === window) this.placement = null;
				});
			}
		} else if (this.placement?.window === window) {
			this.placement = null;
		}
		this.layout();
	}

	/** Opens a new tab at its start page and shows it. */
	newTab(): string {
		const tab = this.createTab();
		this.active = tab.state.id;
		this.layout();
		this.changed();
		return tab.state.id;
	}

	/** Shows a tab. */
	select(tabId: string): void {
		this.require(tabId);
		this.active = tabId;
		this.layout();
		this.changed();
	}

	/** Closes a tab and its page; the tab after it shows, or the one before. */
	close(tabId: string): void {
		const index = this.tabs.findIndex((tab) => tab.state.id === tabId);
		const tab = this.tabs[index];
		if (!tab) throw new Error(`No browser tab ${tabId}.`);
		this.destroy(tab);
		this.tabs = this.tabs.filter((other) => other !== tab);
		if (this.active === tabId) this.active = (this.tabs[index] ?? this.tabs[index - 1])?.state.id ?? null;
		if (this.diffraTab === tabId) this.diffraTab = null;
		this.layout();
		this.changed();
	}

	/** Opens what the user typed into the address bar. */
	async navigate(tabId: string, address: string): Promise<void> {
		const tab = this.require(tabId);
		await this.load(tab, webAddress(address).href);
	}

	/** Back, forward or reload, as the pane's buttons do. */
	go(tabId: string, action: "back" | "forward" | "reload"): void {
		const contents = this.require(tabId).view?.webContents;
		if (!contents) return;
		if (action === "back" && contents.navigationHistory.canGoBack()) contents.navigationHistory.goBack();
		if (action === "forward" && contents.navigationHistory.canGoForward()) contents.navigationHistory.goForward();
		if (action === "reload") contents.reload();
	}

	/** Opens a tab's page in the system browser. */
	openOutside(tabId: string): void {
		const url = this.require(tabId).state.url;
		if (url) this.app.openExternal(url);
	}

	/** Opens the tab's DevTools docked beside its page in the pane, or closes them while they are open. */
	inspect(tabId: string): void {
		const tab = this.require(tabId);
		if (tab.devtools) {
			this.closeDevtools(tab);
			return;
		}
		const contents = this.contents(tab);
		// A new view each time: the one given to setDevToolsWebContents must not have navigated before.
		const view = new WebContentsView();
		view.webContents.on("before-input-event", (event, input) => {
			if (!devtoolsKey(input)) return;
			event.preventDefault();
			this.closeDevtools(tab);
		});
		contents.setDevToolsWebContents(view.webContents);
		// With a view of ours no window opens; "detach" tells DevTools they cannot dock (`can_dock` off), which hides
		// their own dock-side menu, as the pane docks them (both measured).
		contents.openDevTools({ mode: "detach", activate: true });
		tab.devtools = { view, window: null };
		this.setTab(tab, { devtools: true });
		this.layout();
	}

	/** The user takes a tab over from Diffra; Diffra's next tool on it waits until it is handed back. */
	takeOver(tabId: string): void {
		const tab = this.require(tabId);
		if (tab.state.control.kind !== "diffra") return;
		this.setTab(tab, { control: { kind: "taken-over" } });
	}

	/** The user hands a tab back to Diffra, whose tools go on. */
	handBack(tabId: string): void {
		const tab = this.require(tabId);
		if (tab.state.control.kind !== "taken-over") return;
		this.setTab(tab, { control: { kind: "diffra", activity: tab.activity } });
		for (const resume of [...tab.handBack]) resume();
	}

	/** Opens a running dev server's page in the tab shown (a new one when none is), as the user's Open does. */
	async openServer(name: string): Promise<void> {
		const server = this.session.devServers.list().find((candidate) => candidate.name === name);
		if (!server) throw new Error(`No dev server ${name}.`);
		const shown = this.tabs.find((tab) => tab.state.id === this.active);
		const tab = shown ?? this.createTab();
		this.active = tab.state.id;
		this.changed();
		await this.load(tab, this.session.devServers.url(server));
	}

	/** Opens the Terminal pane at a dev server's tab. */
	serverOutput(name: string): void {
		this.session.showTerminalTab(this.session.devServers.tabOf(name));
	}

	/** Reads launch.json again, for the start page. */
	readServers(): Promise<void> {
		return this.session.devServers.reload();
	}

	/** The user starts a dev server; it shows its progress in the state. */
	async startServer(name: string): Promise<void> {
		await this.session.devServers.start(name, "user");
	}

	/** The user stops a dev server. */
	stopServer(name: string): void {
		this.session.devServers.stop(name);
	}

	/**
	 * The run ended: Diffra's tabs, and the ones the user took over from it, are the user's again, at the pane's
	 * size: a viewport Diffra set for a check goes with the run.
	 */
	runEnded(): void {
		for (const tab of this.tabs) {
			tab.onceSites.clear();
			if (tab.state.control.kind !== "user") this.setTab(tab, { control: { kind: "user" } });
			if (tab.viewport) {
				tab.viewport = null;
				// A page whose debugger let go keeps no override to clear.
				this.cdp(tab, "Emulation.clearDeviceMetricsOverride").catch(() => {});
			}
		}
	}

	/** Closes every tab's page; the session ends. */
	dispose(): void {
		for (const tab of this.tabs) this.destroy(tab);
		this.tabs = [];
	}

	/**
	 * `browser_open`: opens a web address, or a dev server (started first when it is not running, and opened once its
	 * port answers), in Diffra's tab or a new one, after asking the user about a site the workspace does not allow.
	 */
	async open(target: OpenTarget, newTab: boolean, signal: AbortSignal | undefined): Promise<OpenOutcome> {
		const t = this.session.t;
		let url: URL;
		let server: DevServer | null = null;
		if (target.kind === "server") {
			await this.session.devServers.start(target.name, "diffra");
			server = await this.session.devServers.settled(target.name, SERVER_TIMEOUT_SECONDS * 1000, signal);
			if (server.status.kind === "starting")
				return { kind: "server-silent", server, seconds: SERVER_TIMEOUT_SECONDS };
			if (server.status.kind !== "running") return { kind: "server-failed", server };
			url = new URL(this.session.devServers.url(server));
		} else {
			url = webAddress(target.url);
		}
		const answer = await this.approve(url, [], signal);
		if (answer === "deny") return { kind: "denied", url: url.href };
		const known = newTab ? undefined : this.tabs.find((tab) => tab.state.id === this.diffraTab);
		const tab = known ?? this.createTab();
		if (answer === "once") tab.onceSites.add(siteOf(url));
		await this.use(tab, t("browser.activity.open", { url: url.host + url.pathname }), signal);
		// Diffra's tab shows unless the user has another tab of the pane on screen.
		if (this.active === null || !this.session.watching()) this.active = tab.state.id;
		this.session.showTab(tab.state.id);
		this.layout();
		this.changed();
		const finished = await this.load(tab, url.href);
		return { kind: "opened", tab: tab.state.id, page: await this.pageState(tab, finished), server };
	}

	/** `browser_read`: the page as text, with references to what Diffra can click and type into. */
	async read(tabId: string | undefined, signal: AbortSignal | undefined): Promise<ReadOutcome> {
		const tab = await this.use(this.target(tabId), this.session.t("browser.activity.read"), signal);
		const read = await this.agent(tab, "read", [READ_LIMIT]);
		return { tab: tab.state.id, read, signIn: this.stopAtSignIn(tab, read.url, isSignInPage(read.fields)) };
	}

	/** `browser_click`: clicks an element the last read numbered. */
	async click(tabId: string | undefined, ref: string, signal: AbortSignal | undefined): Promise<ActOutcome> {
		const t = this.session.t;
		const tab = await this.use(this.target(tabId), t("browser.activity.click"), signal);
		const outcome = await this.agent(tab, "click", [ref, t("browser.mark.click")]);
		if (outcome.kind !== "clicked") return { kind: "refused", tab: tab.state.id, ref, refusal: outcome };
		this.setTab(tab, {
			control: { kind: "diffra", activity: t("browser.activity.clicked", { target: elementText(outcome.target) }) },
		});
		const finished = await this.settle(tab);
		return { kind: "done", tab: tab.state.id, target: outcome.target, page: await this.pageState(tab, finished) };
	}

	/** `browser_type`: types into a field the last read numbered, never a password or code field. */
	async type(
		tabId: string | undefined,
		input: { ref: string; text: string; submit: boolean },
		signal: AbortSignal | undefined,
	): Promise<ActOutcome> {
		const t = this.session.t;
		const tab = await this.use(this.target(tabId), t("browser.activity.type"), signal);
		const outcome = await this.agent(tab, "type", [input.ref, input.text, input.submit, t("browser.mark.type")]);
		if (outcome.kind !== "typed") return { kind: "refused", tab: tab.state.id, ref: input.ref, refusal: outcome };
		this.setTab(tab, {
			control: { kind: "diffra", activity: t("browser.activity.typed", { target: elementText(outcome.target) }) },
		});
		const finished = input.submit ? await this.settle(tab) : true;
		return { kind: "done", tab: tab.state.id, target: outcome.target, page: await this.pageState(tab, finished) };
	}

	/** `browser_screenshot`: the tab's page as a PNG, scaled down to a readable width. */
	async screenshot(tabId: string | undefined, signal: AbortSignal | undefined): Promise<{ tab: string; png: string }> {
		const tab = await this.use(this.target(tabId), this.session.t("browser.activity.screenshot"), signal);
		const contents = this.contents(tab);
		let image: Electron.NativeImage;
		try {
			image = await contents.capturePage();
		} catch {
			// Chromium draws a page only once it was on screen; before that there is nothing to capture.
			throw new Error(
				"The tab has not been on screen yet, so there is nothing drawn to capture. Ask the user to show it in the Browser pane, or read it with browser_read.",
			);
		}
		const { width } = image.getSize();
		const scaled = width > SCREENSHOT_WIDTH ? image.resize({ width: SCREENSHOT_WIDTH }) : image;
		return { tab: tab.state.id, png: scaled.toPNG().toString("base64") };
	}

	/** `browser_console`: the console messages of the tab's page since it loaded. */
	async consoleLog(tabId: string | undefined, signal: AbortSignal | undefined): Promise<LogOutcome<ConsoleEntry>> {
		const tab = await this.use(this.target(tabId), this.session.t("browser.activity.console"), signal);
		return { tab: tab.state.id, entries: tab.recorder.current().console, stopped: tab.detached };
	}

	/** `browser_network`: the requests of the tab's page since it loaded. */
	async networkLog(tabId: string | undefined, signal: AbortSignal | undefined): Promise<LogOutcome<NetworkEntry>> {
		const tab = await this.use(this.target(tabId), this.session.t("browser.activity.network"), signal);
		return { tab: tab.state.id, entries: tab.recorder.current().network, stopped: tab.detached };
	}

	/**
	 * `browser_navigate`: back, forward or reload, as the pane's buttons do. History is not a link, so the tab's
	 * navigation guard does not see it: a page of a site the workspace does not allow asks first here.
	 */
	async navigateHistory(
		tabId: string | undefined,
		action: "back" | "forward" | "reload",
		signal: AbortSignal | undefined,
	): Promise<NavigateOutcome> {
		const tab = await this.use(this.target(tabId), this.session.t(`browser.activity.${action}`), signal);
		const contents = this.contents(tab);
		const history = contents.navigationHistory;
		if (action === "reload") {
			contents.reload();
		} else {
			if (action === "back" ? !history.canGoBack() : !history.canGoForward()) {
				return { kind: "no-history", tab: tab.state.id };
			}
			const entry = history.getEntryAtIndex(history.getActiveIndex() + (action === "back" ? -1 : 1));
			const url = URL.canParse(entry.url) ? new URL(entry.url) : null;
			if (url && (url.protocol === "http:" || url.protocol === "https:")) {
				const answer = await this.approve(url, tab.onceSites, signal);
				if (answer === "deny") return { kind: "denied", tab: tab.state.id, url: url.href };
				if (answer === "once") tab.onceSites.add(siteOf(url));
			}
			if (action === "back") history.goBack();
			else history.goForward();
		}
		const finished = await this.settle(tab);
		return { kind: "done", tab: tab.state.id, page: await this.pageState(tab, finished) };
	}

	/** `browser_hover`: moves the pointer over an element the last read numbered. */
	async hover(tabId: string | undefined, ref: string, signal: AbortSignal | undefined): Promise<ActOutcome> {
		const t = this.session.t;
		const tab = await this.use(this.target(tabId), t("browser.activity.hover"), signal);
		const point = await this.agent(tab, "point", [ref, t("browser.mark.hover")]);
		if (point.kind !== "point") return { kind: "refused", tab: tab.state.id, ref, refusal: point };
		await this.cdp(tab, "Input.dispatchMouseEvent", { type: "mouseMoved", x: point.x, y: point.y });
		const finished = await this.settle(tab);
		return { kind: "done", tab: tab.state.id, target: point.target, page: await this.pageState(tab, finished) };
	}

	/**
	 * `browser_press_key`: presses a key or a combination on the element named (focused first) or on what has the
	 * focus, as real key events. The page agent guards the page while they arrive, so none reaches a password or code
	 * field, even one the page moves the focus to meanwhile.
	 */
	async press(
		tabId: string | undefined,
		input: { keys: string; events: KeyEvent[]; ref: string | undefined },
		signal: AbortSignal | undefined,
	): Promise<PressOutcome> {
		const t = this.session.t;
		const tab = await this.use(this.target(tabId), t("browser.activity.press", { keys: input.keys }), signal);
		this.requireOnScreen(tab, "key presses");
		const ready = await this.agent(tab, "keys", [input.ref ?? null, t("browser.mark.press")]);
		if (ready.kind !== "ready") return { kind: "refused", tab: tab.state.id, ref: input.ref ?? "", refusal: ready };
		let blocked = false;
		try {
			for (const event of input.events) await this.cdp(tab, "Input.dispatchKeyEvent", { ...event });
		} finally {
			// A key that opened another page took the guard away with the old one; the new page has none to end.
			blocked = (await this.agent(tab, "keysDone", []).catch(() => ({ blocked: false }))).blocked;
		}
		const finished = await this.settle(tab);
		const page = await this.pageState(tab, finished);
		return { kind: "pressed", tab: tab.state.id, target: ready.target, blocked, page };
	}

	/** `browser_select`: chooses options of a `<select>` the last read numbered, by their value or label. */
	async selectOption(
		tabId: string | undefined,
		ref: string,
		values: string[],
		signal: AbortSignal | undefined,
	): Promise<SelectOptionOutcome> {
		const t = this.session.t;
		const tab = await this.use(this.target(tabId), t("browser.activity.select"), signal);
		const outcome = await this.agent(tab, "select", [ref, values, t("browser.mark.select")]);
		if (outcome.kind !== "selected") return { kind: "refused", tab: tab.state.id, ref, refusal: outcome };
		const finished = await this.settle(tab);
		const page = await this.pageState(tab, finished);
		return { kind: "selected", tab: tab.state.id, target: outcome.target, chosen: outcome.chosen, page };
	}

	/**
	 * `browser_wait`: waits a number of seconds, or until the page shows a text, stops showing one, or shows an
	 * element, looking every quarter of a second for at most `timeoutSeconds`.
	 */
	async wait(
		tabId: string | undefined,
		input: { for: WaitFor; timeoutSeconds: number },
		signal: AbortSignal | undefined,
	): Promise<WaitOutcome> {
		const condition = input.for;
		const what =
			condition.kind === "seconds"
				? `${condition.seconds}s`
				: condition.kind === "selector"
					? condition.selector
					: condition.text;
		const tab = await this.use(this.target(tabId), this.session.t("browser.activity.wait", { what }), signal);
		const started = Date.now();
		const seconds = () => Math.round((Date.now() - started) / 100) / 10;
		if (condition.kind === "seconds") {
			await pause(condition.seconds * 1000, signal);
			return { kind: "met", tab: tab.state.id, seconds: condition.seconds, page: await this.pageState(tab, true) };
		}
		const deadline = started + input.timeoutSeconds * 1000;
		for (;;) {
			// A page that navigates meanwhile has no agent for a moment; the next look finds the new page.
			const check = await this.agent(tab, "check", [condition]).catch((error: unknown) => {
				if (error instanceof SilentPage) throw error;
				return { kind: "unmet" } as const;
			});
			if (check.kind === "bad-selector") return { kind: "bad-selector", tab: tab.state.id, error: check.error };
			if (check.kind === "met")
				return { kind: "met", tab: tab.state.id, seconds: seconds(), page: await this.pageState(tab, true) };
			if (Date.now() >= deadline)
				return { kind: "timeout", tab: tab.state.id, seconds: seconds(), page: await this.pageState(tab, true) };
			await pause(WAIT_POLL_MS, signal);
		}
	}

	/**
	 * `browser_evaluate`: runs a JavaScript expression in the page's own world and returns its value as JSON. Only on
	 * pages of this machine, which are the user's own apps: on other sites the page's world holds the user's
	 * sign-ins, which Diffra reads nothing of. Never on a sign-in page, where code could fill the password field the
	 * typing rule keeps Diffra out of. Not in the agent's isolated world, where code could change the agent itself.
	 */
	async evaluate(
		tabId: string | undefined,
		expression: string,
		signal: AbortSignal | undefined,
	): Promise<EvaluateOutcome> {
		const tab = await this.use(this.target(tabId), this.session.t("browser.activity.evaluate"), signal);
		const url = this.contents(tab).getURL();
		if (!URL.canParse(url) || !isLocalPage(new URL(url))) return { kind: "not-local", tab: tab.state.id, url };
		if (isSignInPage(await this.agent(tab, "fields", []))) return { kind: "sign-in", tab: tab.state.id, url };
		let answer: unknown;
		try {
			answer = await this.withTimeout(
				tab,
				this.cdp(tab, "Runtime.evaluate", {
					expression,
					returnByValue: true,
					awaitPromise: true,
					timeout: EVALUATE_TIMEOUT_MS,
				}),
			);
		} catch (error) {
			if (error instanceof SilentPage) throw error;
			// The protocol refuses values it cannot copy, such as a DOM node or a function.
			return {
				kind: "threw",
				tab: tab.state.id,
				error: `${error instanceof Error ? error.message : String(error)}. Return JSON data, such as a node's text or attributes.`,
			};
		}
		// Trust boundary: the protocol's answer is typed `any`.
		const details = field(answer, "exceptionDetails");
		if (details !== undefined) {
			const exception = stringField(field(details, "exception"), "description") ?? stringField(details, "text");
			return { kind: "threw", tab: tab.state.id, error: exception ?? "The code threw." };
		}
		const result = field(answer, "result");
		const value = field(result, "value");
		const json =
			stringField(result, "unserializableValue") ??
			(value === undefined ? (stringField(result, "type") ?? "undefined") : JSON.stringify(value, null, 2));
		const finished = await this.settle(tab);
		const page = await this.pageState(tab, finished);
		return {
			kind: "value",
			tab: tab.state.id,
			json: json.slice(0, EVALUATE_LIMIT),
			more: Math.max(0, json.length - EVALUATE_LIMIT),
			page,
		};
	}

	/** `browser_upload`: puts files (absolute paths main checked) into a file input the last read numbered. */
	async upload(
		tabId: string | undefined,
		ref: string,
		files: string[],
		signal: AbortSignal | undefined,
	): Promise<ActOutcome> {
		const t = this.session.t;
		const tab = await this.use(this.target(tabId), t("browser.activity.upload"), signal);
		const nonce = randomUUID();
		const outcome = await this.agent(tab, "fileInput", [ref, files.length, nonce, t("browser.mark.upload")]);
		if (outcome.kind !== "marked") return { kind: "refused", tab: tab.state.id, ref, refusal: outcome };
		// The page's world finds the input the agent marked (shadow roots too) and hands it to the protocol, which takes
		// a node, not the agent's reference.
		const found = await this.cdp(tab, "Runtime.evaluate", {
			expression: `(() => {
	const find = (root) => root.querySelector('[${UPLOAD_MARKER}="${nonce}"]') ??
		[...root.querySelectorAll("*")].map((each) => each.shadowRoot && find(each.shadowRoot)).find(Boolean) ?? null;
	const input = find(document);
	input?.removeAttribute("${UPLOAD_MARKER}");
	return input;
})()`,
			objectGroup: "diffra-upload",
		});
		const objectId = stringField(field(found, "result"), "objectId");
		if (!objectId) return { kind: "refused", tab: tab.state.id, ref, refusal: { kind: "missing" } };
		try {
			await this.cdp(tab, "DOM.setFileInputFiles", { files, objectId });
		} finally {
			await this.cdp(tab, "Runtime.releaseObjectGroup", { objectGroup: "diffra-upload" });
		}
		const finished = await this.settle(tab);
		return { kind: "done", tab: tab.state.id, target: outcome.target, page: await this.pageState(tab, finished) };
	}

	/**
	 * `browser_drag`: drags one element the last read numbered onto another with the pointer. A page's own drag
	 * and drop (draggable elements) would start the system's drag loop, so the debugger intercepts it and drops its
	 * data on the target itself, as Playwright does; pointer-driven drags (sliders, sortable lists) just follow the
	 * pointer.
	 */
	async drag(
		tabId: string | undefined,
		input: { from: string; to: string },
		signal: AbortSignal | undefined,
	): Promise<DragOutcome> {
		const t = this.session.t;
		const tab = await this.use(this.target(tabId), t("browser.activity.drag"), signal);
		this.requireOnScreen(tab, "drags");
		const from = await this.agent(tab, "point", [input.from, t("browser.mark.drag")]);
		if (from.kind !== "point") return { kind: "refused", tab: tab.state.id, ref: input.from, refusal: from };
		const mouse = (type: string, x: number, y: number, extra: Record<string, unknown> = {}) =>
			this.cdp(tab, "Input.dispatchMouseEvent", { type, x, y, button: "left", ...extra });
		tab.dragData = null;
		await this.cdp(tab, "Input.setInterceptDrags", { enabled: true });
		try {
			await mouse("mouseMoved", from.x, from.y, { button: "none" });
			await mouse("mousePressed", from.x, from.y, { clickCount: 1, buttons: 1 });
			// The target is measured once the drag started: a page may move things as it does.
			await mouse("mouseMoved", from.x + 5, from.y + 5, { buttons: 1 });
			const to = await this.agent(tab, "point", [input.to, t("browser.mark.drop")]);
			if (to.kind !== "point") {
				if (tab.dragData !== null) {
					await this.cdp(tab, "Input.dispatchDragEvent", {
						type: "dragCancel",
						x: from.x,
						y: from.y,
						data: tab.dragData,
					});
				}
				await mouse("mouseReleased", from.x, from.y, { clickCount: 1 });
				return { kind: "refused", tab: tab.state.id, ref: input.to, refusal: to };
			}
			for (let step = 1; step <= DRAG_STEPS; step += 1) {
				const x = from.x + ((to.x - from.x) * step) / DRAG_STEPS;
				const y = from.y + ((to.y - from.y) * step) / DRAG_STEPS;
				await mouse("mouseMoved", x, y, { buttons: 1 });
			}
			// The intercepted drag comes as an event of its own, after the moves that started it.
			await pause(100, signal);
			if (tab.dragData !== null) {
				for (const type of ["dragEnter", "dragOver", "drop"]) {
					await this.cdp(tab, "Input.dispatchDragEvent", { type, x: to.x, y: to.y, data: tab.dragData });
				}
			}
			await mouse("mouseReleased", to.x, to.y, { clickCount: 1 });
			const finished = await this.settle(tab);
			return {
				kind: "dragged",
				tab: tab.state.id,
				from: from.target,
				to: to.target,
				page: await this.pageState(tab, finished),
			};
		} finally {
			tab.dragData = null;
			await this.cdp(tab, "Input.setInterceptDrags", { enabled: false });
		}
	}

	/**
	 * `browser_resize`: gives the page a viewport of its own size, for a responsive check, or the pane's again
	 * with null. The view keeps its place in the pane; the page lays out at the size set, as on a screen that wide.
	 */
	async resize(
		tabId: string | undefined,
		size: ViewportSize | null,
		signal: AbortSignal | undefined,
	): Promise<ResizeOutcome> {
		const what = size ? `${size.width}×${size.height}` : "";
		const t = this.session.t;
		const tab = await this.use(
			this.target(tabId),
			size ? t("browser.activity.resize", { size: what }) : t("browser.activity.unresize"),
			signal,
		);
		if (size) {
			// Not a phone: `mobile` would also lay pages without a viewport tag out 980 pixels wide (measured).
			await this.cdp(tab, "Emulation.setDeviceMetricsOverride", { ...size, deviceScaleFactor: 0, mobile: false });
		} else {
			await this.cdp(tab, "Emulation.clearDeviceMetricsOverride");
		}
		tab.viewport = size;
		return { tab: tab.state.id, viewport: size, pane: this.size };
	}

	/** The tabs as Diffra reads them: their ids, pages, who drives them and which one is shown. */
	describeTabs(): string {
		if (this.tabs.length === 0) return "No browser tabs are open.";
		const lines = this.tabs.map((tab) => {
			const page = tab.state.url
				? `${tab.state.title || "(no title)"} · ${tab.state.url}`
				: "a new tab's start page";
			const marks = [tab.state.id === this.active ? "shown" : "", tab.state.id === this.diffraTab ? "yours" : ""];
			return `- ${tab.state.id}: ${page}${marks.some(Boolean) ? ` (${marks.filter(Boolean).join(", ")})` : ""}`;
		});
		return `Browser tabs:\n${lines.join("\n")}`;
	}

	private createTab(): Tab {
		this.opened += 1;
		const tab: Tab = {
			state: {
				id: `b${this.opened}`,
				url: null,
				title: this.session.t("browser.newTab"),
				loading: false,
				canGoBack: false,
				canGoForward: false,
				control: { kind: "user" },
				signIn: false,
				devtools: false,
			},
			view: null,
			ready: Promise.resolve(),
			window: null,
			recorder: new BrowserLogRecorder(),
			handBack: new Set(),
			activity: "",
			stoppedAt: null,
			blocked: null,
			failed: null,
			onceSites: new Set(),
			started: false,
			detached: null,
			viewport: null,
			dragData: null,
			devtools: null,
		};
		this.tabs = [...this.tabs, tab];
		return tab;
	}

	// The tab a tool names, or Diffra's, or the one shown.
	private target(tabId: string | undefined): Tab {
		const tab = tabId
			? this.tabs.find((candidate) => candidate.state.id === tabId)
			: (this.tabs.find((candidate) => candidate.state.id === this.diffraTab) ??
				this.tabs.find((candidate) => candidate.state.id === this.active));
		if (tab) return tab;
		if (tabId) throw new Error(`No browser tab "${tabId}". ${this.describeTabs()}`);
		throw new Error("No browser tab is open. Open a page with browser_open first.");
	}

	// Diffra starts working on a tab: it waits while the user has the tab, then the tab is Diffra's.
	private async use(tab: Tab, activity: string, signal: AbortSignal | undefined): Promise<Tab> {
		while (tab.state.control.kind === "taken-over") {
			await new Promise<void>((resolve, reject) => {
				const resume = () => {
					tab.handBack.delete(resume);
					signal?.removeEventListener("abort", stop);
					resolve();
				};
				const stop = () => {
					tab.handBack.delete(resume);
					reject(new Error("The run was stopped while the user had the tab."));
				};
				if (signal?.aborted) return stop();
				tab.handBack.add(resume);
				signal?.addEventListener("abort", stop, { once: true });
			});
		}
		if (!this.tabs.includes(tab)) throw new Error(`The user closed browser tab ${tab.state.id}.`);
		this.diffraTab = tab.state.id;
		tab.activity = activity;
		this.setTab(tab, { control: { kind: "diffra", activity }, signIn: false });
		return tab;
	}

	// Asks the user before Diffra goes to a page of a site that neither the workspace nor `once` allows; "allowed"
	// when it need not ask, or the user allowed the site always.
	private async approve(
		url: URL,
		once: Iterable<string>,
		signal: AbortSignal | undefined,
	): Promise<"allowed" | "once" | "deny"> {
		if (!needsApproval(url, [...this.app.allowedSites(this.session.workspaceId), ...once])) return "allowed";
		const answer = await this.session.askSite(url.href, siteOf(url), signal);
		if (answer !== "always") return answer;
		this.app.allowSite(this.session.workspaceId, siteOf(url));
		return "allowed";
	}

	// Key presses and drags reach a page only while a window shows it (measured: off every window they are dropped,
	// while the pointer's moves still arrive).
	private requireOnScreen(tab: Tab, what: string): void {
		if (tab.window) return;
		throw new Error(
			`Tab ${tab.state.id} is not on screen: ${what} reach a page only while it shows in the Browser pane. Ask the user to show it there, or use browser_click and browser_type, which work on any tab.`,
		);
	}

	// Sends a protocol command to the tab's page through its debugger.
	private async cdp(tab: Tab, method: string, params?: Record<string, unknown>): Promise<unknown> {
		const contents = this.contents(tab);
		await tab.ready;
		if (tab.detached !== null) {
			throw new Error(
				`The debugger of tab ${tab.state.id} let go of its page (${tab.detached}), so Diffra cannot send it key presses, drags, code or a viewport. Open the page again with browser_open and new_tab.`,
			);
		}
		return contents.debugger.sendCommand(method, params);
	}

	// Waits for a call into the page as long as the page agent may take; a page that does not answer is said to be
	// paused in DevTools while they are open on the tab, and busy otherwise.
	private async withTimeout<T>(tab: Tab, call: Promise<T>): Promise<T> {
		let timer: ReturnType<typeof setTimeout> | undefined;
		const silent = new Promise<never>((_resolve, reject) => {
			timer = setTimeout(() => {
				reject(new SilentPage(silentPage(tab.state.id, AGENT_TIMEOUT_MS / 1000, tab.devtools !== null)));
			}, AGENT_TIMEOUT_MS);
		});
		try {
			return await Promise.race([call, silent]);
		} finally {
			clearTimeout(timer);
		}
	}

	// Loads a page in a tab, making its view first; resolves once it loaded or failed (true) or took too long (false).
	private async load(tab: Tab, url: string): Promise<boolean> {
		this.ensureView(tab);
		await tab.ready;
		this.setTab(tab, { url, loading: true });
		this.layout();
		// loadURL rejects when the load fails or another navigation replaces it; the tab's events say how it went.
		return Promise.race([
			this.contents(tab)
				.loadURL(url)
				.then(
					() => true,
					() => true,
				),
			new Promise<boolean>((resolve) => setTimeout(() => resolve(false), LOAD_TIMEOUT_MS)),
		]);
	}

	private ensureView(tab: Tab): void {
		if (tab.view) return;
		const view = new WebContentsView({
			webPreferences: {
				partition: this.app.partition,
				sandbox: true,
				contextIsolation: true,
				nodeIntegration: false,
			},
		});
		tab.view = view;
		view.setBounds({ x: 0, y: 0, ...this.size });
		this.follow(tab, view.webContents);
		tab.ready = this.startDebugger(tab, view.webContents);
	}

	// The debugger's commands wait for a document, so the view starts at a blank page, which history drops later.
	private async startDebugger(tab: Tab, contents: Electron.WebContents): Promise<void> {
		await contents.loadURL("about:blank");
		contents.debugger.attach("1.3");
		contents.debugger.on("message", (_event, method: string, params: unknown) => {
			if (method === "Input.dragIntercepted") tab.dragData = field(params, "data") ?? null;
			else tab.recorder.handle(method, params);
		});
		await Promise.all(
			["Runtime.enable", "Log.enable", "Network.enable"].map((command) => contents.debugger.sendCommand(command)),
		);
	}

	// Keeps the tab's state with its page, and its rules: popups open as tabs, and Diffra's tab is kept from
	// following a page to a site that needs the user's approval.
	private follow(tab: Tab, contents: Electron.WebContents): void {
		const history = () => ({
			url: contents.getURL(),
			canGoBack: contents.navigationHistory.canGoBack(),
			canGoForward: contents.navigationHistory.canGoForward(),
		});
		// F12, and Ctrl Shift I (Cmd Option I on macOS), on the page toggle its DevTools, as in Chrome; the app's own
		// DevTools keep their menu item, whose shortcut the page's never reaches.
		contents.on("before-input-event", (event, input) => {
			if (!devtoolsKey(input)) return;
			event.preventDefault();
			this.inspect(tab.state.id);
		});
		contents.on("did-start-loading", () => this.setTab(tab, { loading: true }));
		contents.on("did-stop-loading", () => this.setTab(tab, { loading: false, ...history() }));
		contents.on("did-start-navigation", (details) => {
			if (!details.isMainFrame || details.isSameDocument || !tab.started) return;
			tab.failed = null;
			tab.recorder.clear();
			this.setTab(tab, { signIn: false });
		});
		contents.on("did-navigate", (_event, url) => {
			if (url === "about:blank" && !tab.started) return;
			if (!tab.started) {
				tab.started = true;
				// The blank page the view started at is no page of the user's.
				if (contents.navigationHistory.getActiveIndex() > 0) contents.navigationHistory.removeEntryAtIndex(0);
			}
			this.setTab(tab, { title: url, ...history() });
		});
		contents.on("did-navigate-in-page", (_event, _url, isMainFrame) => {
			if (isMainFrame) this.setTab(tab, history());
		});
		contents.on("page-title-updated", (_event, title) => this.setTab(tab, { title }));
		contents.on("did-fail-load", (_event, code, description, url, isMainFrame) => {
			// -3 is a load another navigation replaced, not a failure.
			if (!isMainFrame || code === -3) return;
			tab.failed = description;
			this.setTab(tab, { title: description, url, loading: false });
		});
		contents.setWindowOpenHandler(({ url }) => {
			if (url.startsWith("http://") || url.startsWith("https://")) {
				const opened = this.createTab();
				this.active = opened.state.id;
				this.changed();
				void this.load(opened, url);
			}
			return { action: "deny" };
		});
		const guard = (event: Electron.Event, url: string, isMainFrame: boolean) => {
			if (!isMainFrame || tab.state.control.kind !== "diffra") return;
			let target: URL;
			try {
				target = new URL(url);
			} catch {
				return;
			}
			const allowed = [...this.app.allowedSites(this.session.workspaceId), ...tab.onceSites];
			if ((target.protocol === "http:" || target.protocol === "https:") && needsApproval(target, allowed)) {
				event.preventDefault();
				tab.blocked = target.href;
			}
		};
		contents.on("will-navigate", (details) => guard(details, details.url, details.isMainFrame));
		contents.on("will-redirect", (details) => guard(details, details.url, details.isMainFrame));
		// DevTools opened on the tab do not take the debugger (measured); it lets go when the page's contents close,
		// and if it ever did while the tab lives, the tools say so instead of reading a log that stopped.
		contents.debugger.on("detach", (_event, reason) => {
			if (!contents.isDestroyed()) tab.detached = reason;
		});
	}

	// After a click or typing: waits briefly for a navigation it started to finish (false when it took too long).
	private async settle(tab: Tab): Promise<boolean> {
		await new Promise((resolve) => setTimeout(resolve, NAVIGATION_START_MS));
		const contents = this.contents(tab);
		if (!contents.isLoading()) return true;
		return new Promise<boolean>((resolve) => {
			const done = (finished: boolean) => {
				clearTimeout(timer);
				contents.off("did-stop-loading", stopped);
				resolve(finished);
			};
			const stopped = () => done(true);
			const timer = setTimeout(() => done(false), NAVIGATION_TIMEOUT_MS);
			contents.on("did-stop-loading", stopped);
		});
	}

	// Where the tab's page stands once it loaded (or `finished` says it did not in time), and whether Diffra stops.
	private async pageState(tab: Tab, finished: boolean): Promise<PageState> {
		const contents = this.contents(tab);
		const blocked = tab.blocked;
		tab.blocked = null;
		// A page that navigates meanwhile has no fields to tell yet.
		const fields = tab.failed ? [] : await this.agent(tab, "fields", []).catch(() => []);
		const url = contents.getURL();
		return {
			url,
			title: contents.getTitle(),
			loading: !finished,
			failed: tab.failed,
			blocked,
			signIn: this.stopAtSignIn(tab, url, isSignInPage(fields)),
		};
	}

	// Diffra stops once at a sign-in page: the tab is the user's, with a note, until it navigates.
	private stopAtSignIn(tab: Tab, url: string, signIn: boolean): boolean {
		if (!signIn || tab.stoppedAt === url) return false;
		tab.stoppedAt = url;
		this.setTab(tab, { control: { kind: "user" }, signIn: true });
		return true;
	}

	// Calls the page agent in the tab's isolated world. Its result is the agent's own: page scripts cannot reach it.
	private async agent<M extends keyof PageAgent>(
		tab: Tab,
		method: M,
		args: Parameters<PageAgent[M]>,
	): Promise<ReturnType<PageAgent[M]>> {
		if (!tab.state.url) throw new Error(`Browser tab ${tab.state.id} shows no page yet. Open one with browser_open.`);
		const call = this.contents(tab).executeJavaScriptInIsolatedWorld(AGENT_WORLD, [
			{ code: agentScript(method, args) },
		]);
		return this.withTimeout(tab, call);
	}

	private contents(tab: Tab): Electron.WebContents {
		if (!tab.view) throw new Error(`Browser tab ${tab.state.id} shows no page yet. Open one with browser_open.`);
		return tab.view.webContents;
	}

	// Puts the shown tab's page over the pane's area in the window that placed it, and its DevTools beside it where
	// the pane leaves them room; every other page and DevTools leave their window. Each tab keeps its DevTools open
	// or closed while it does not show.
	private layout(): void {
		const shown = this.placement
			? this.tabs.find((tab) => tab.state.id === this.active && tab.state.url !== null)
			: undefined;
		for (const tab of this.tabs) {
			if (tab !== shown) this.detach(tab);
		}
		if (!shown?.view || !this.placement) return;
		const { window, bounds } = this.placement;
		if (window.isDestroyed() || window.webContents.isDestroyed()) return;
		if (shown.window !== window) {
			this.detach(shown);
			window.contentView.addChildView(shown.view);
			shown.window = window;
		}
		// The renderer measures in CSS pixels; the window's views are placed in its zoomed pixels.
		const zoom = window.webContents.getZoomFactor();
		const zoomed = (area: PageBounds) => ({
			x: Math.round(area.x * zoom),
			y: Math.round(area.y * zoom),
			width: Math.round(area.width * zoom),
			height: Math.round(area.height * zoom),
		});
		shown.view.setBounds(zoomed(bounds.page));
		const devtools = shown.devtools;
		if (!devtools) return;
		if (!bounds.devtools) {
			this.detachDevtools(devtools);
		} else {
			if (devtools.window !== window) {
				this.detachDevtools(devtools);
				window.contentView.addChildView(devtools.view);
				devtools.window = window;
			}
			devtools.view.setBounds(zoomed(bounds.devtools));
		}
	}

	private detach(tab: Tab): void {
		if (tab.devtools) this.detachDevtools(tab.devtools);
		if (!tab.view || !tab.window) return;
		if (!tab.window.isDestroyed()) tab.window.contentView.removeChildView(tab.view);
		tab.window = null;
		// Off every window the page keeps a size, so it lays out as it would show.
		tab.view.setBounds({ x: 0, y: 0, ...this.size });
	}

	private detachDevtools(devtools: { view: WebContentsView; window: BrowserWindow | null }): void {
		if (devtools.window && !devtools.window.isDestroyed()) devtools.window.contentView.removeChildView(devtools.view);
		devtools.window = null;
	}

	private closeDevtools(tab: Tab): void {
		this.endDevtools(tab);
		this.setTab(tab, { devtools: false });
		this.layout();
	}

	// Closing DevTools alone leaves their session on the page (measured: a debugger statement still paused it), so
	// their view goes too, which ends it; the next Inspect makes a new one.
	private endDevtools(tab: Tab): void {
		const devtools = tab.devtools;
		if (!devtools) return;
		tab.devtools = null;
		this.detachDevtools(devtools);
		if (tab.view && !tab.view.webContents.isDestroyed()) tab.view.webContents.closeDevTools();
		if (!devtools.view.webContents.isDestroyed()) devtools.view.webContents.close();
	}

	private destroy(tab: Tab): void {
		this.endDevtools(tab);
		this.detach(tab);
		for (const resume of tab.handBack) resume();
		if (tab.view && !tab.view.webContents.isDestroyed()) tab.view.webContents.close();
	}

	private require(tabId: string): Tab {
		const tab = this.tabs.find((candidate) => candidate.state.id === tabId);
		if (!tab) throw new Error(`No browser tab ${tabId}.`);
		return tab;
	}

	private setTab(tab: Tab, change: Partial<BrowserTab>): void {
		tab.state = { ...tab.state, ...change };
		this.changed();
	}

	private changed(): void {
		this.session.onChange(this.state());
	}
}

// A page that did not answer the page agent in time: a wait stops at it instead of looking again.
class SilentPage extends Error {}

// F12, or Ctrl Shift I (Cmd Option I on macOS): Chrome's keys for its DevTools.
function devtoolsKey(input: Electron.Input): boolean {
	if (input.type !== "keyDown" || input.isAutoRepeat) return false;
	if (input.key === "F12") return true;
	if (input.code !== "KeyI") return false;
	return process.platform === "darwin"
		? input.meta && input.alt && !input.control
		: input.control && input.shift && !input.alt && !input.meta;
}

// Waits `ms`, or rejects once the run is stopped.
function pause(ms: number, signal: AbortSignal | undefined): Promise<void> {
	return new Promise((resolve, reject) => {
		const stop = () => {
			clearTimeout(timer);
			reject(new Error("The run was stopped."));
		};
		const timer = setTimeout(() => {
			signal?.removeEventListener("abort", stop);
			resolve();
		}, ms);
		if (signal?.aborted) stop();
		else signal?.addEventListener("abort", stop, { once: true });
	});
}
