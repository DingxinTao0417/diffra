// The Browser pane's tabs of one session (the BrowserService of design §3): each page is a WebContentsView in the
// browser's own profile (the `persist:browser` partition, apart from the app's session), placed over the pane's
// page area in the window that shows the pane, or kept off every window while none does. Each tab's debugger
// (the Chrome DevTools Protocol) records its console and network for the pane's panels and Diffra's tools.
// It carries out Diffra's browser tools: while one works on a tab the tab is Diffra's ("Diffra is using this
// tab") until the run ends; the user may take it over, and Diffra's next tool waits until it is handed back. Diffra
// opens pages of other sites than this machine's only after the user allowed them (site-approval.ts), is kept from
// following a page to such a site, never types into password or code fields, and stops at sign-in pages
// (page-agent.ts). The session's dev servers (dev-servers.ts) open here too.
import { type BrowserWindow, WebContentsView } from "electron";
import type {
	BrowserLog,
	BrowserLogEvent,
	BrowserState,
	BrowserTab,
	ConsoleEntry,
	DevServer,
	NetworkEntry,
	PageBounds,
} from "../shared/browser.ts";
import type { StringKey } from "../shared/strings.ts";
import { BrowserLogRecorder } from "./browser-log.ts";
import type { DevServers } from "./dev-servers.ts";
import {
	AGENT_WORLD,
	agentScript,
	type ClickOutcome,
	type ElementName,
	elementText,
	isSignInPage,
	type PageAgent,
	type PageRead,
	type TypeOutcome,
} from "./page-agent.ts";
import { needsApproval, siteOf, webAddress } from "./site-approval.ts";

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
	onLog(tabId: string, event: BrowserLogEvent): void;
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

/** What `browser_click` or `browser_type` did, and where the page then stands. */
export type ActOutcome =
	| { kind: "done"; tab: string; target: ElementName; page: PageState }
	| { kind: "refused"; tab: string; outcome: Exclude<ClickOutcome | TypeOutcome, { kind: "clicked" | "typed" }> };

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
	private placement: { window: BrowserWindow; bounds: PageBounds } | null = null;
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

	/** A tab's console messages and requests since its page loaded; undefined for a tab that does not exist. */
	log(tabId: string): BrowserLog | undefined {
		return this.tabs.find((tab) => tab.state.id === tabId)?.recorder.current();
	}

	/** Places the shown tab over the pane's page area in `window`, or takes it off that window with null. */
	place(window: BrowserWindow, bounds: PageBounds | null): void {
		if (bounds) {
			this.placement = { window, bounds };
			if (bounds.width > 0 && bounds.height > 0) this.size = { width: bounds.width, height: bounds.height };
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

	/** The run ended: Diffra's tabs, and the ones the user took over from it, are the user's again. */
	runEnded(): void {
		for (const tab of this.tabs) {
			tab.onceSites.clear();
			if (tab.state.control.kind !== "user") this.setTab(tab, { control: { kind: "user" } });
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
		let once = false;
		if (needsApproval(url, this.app.allowedSites(this.session.workspaceId))) {
			const answer = await this.session.askSite(url.href, siteOf(url), signal);
			if (answer === "deny") return { kind: "denied", url: url.href };
			if (answer === "always") this.app.allowSite(this.session.workspaceId, siteOf(url));
			once = answer === "once";
		}
		const known = newTab ? undefined : this.tabs.find((tab) => tab.state.id === this.diffraTab);
		const tab = known ?? this.createTab();
		if (once) tab.onceSites.add(siteOf(url));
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
		if (outcome.kind !== "clicked") return { kind: "refused", tab: tab.state.id, outcome };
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
		if (outcome.kind !== "typed") return { kind: "refused", tab: tab.state.id, outcome };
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
	async consoleLog(
		tabId: string | undefined,
		signal: AbortSignal | undefined,
	): Promise<{ tab: string; entries: ConsoleEntry[] }> {
		const tab = await this.use(this.target(tabId), this.session.t("browser.activity.console"), signal);
		return { tab: tab.state.id, entries: tab.recorder.current().console };
	}

	/** `browser_network`: the requests of the tab's page since it loaded. */
	async networkLog(
		tabId: string | undefined,
		signal: AbortSignal | undefined,
	): Promise<{ tab: string; entries: NetworkEntry[] }> {
		const tab = await this.use(this.target(tabId), this.session.t("browser.activity.network"), signal);
		return { tab: tab.state.id, entries: tab.recorder.current().network };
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
			for (const event of tab.recorder.handle(method, params)) this.session.onLog(tab.state.id, event);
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
		contents.on("did-start-loading", () => this.setTab(tab, { loading: true }));
		contents.on("did-stop-loading", () => this.setTab(tab, { loading: false, ...history() }));
		contents.on("did-start-navigation", (details) => {
			if (!details.isMainFrame || details.isSameDocument || !tab.started) return;
			tab.failed = null;
			this.session.onLog(tab.state.id, tab.recorder.clear());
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
		contents.debugger.on("detach", () => {
			// DevTools opened on the tab took the debugger; the console and network go on once they close.
			contents.once("devtools-closed", () => {
				if (contents.isDestroyed()) return;
				contents.debugger.attach("1.3");
				for (const command of ["Runtime.enable", "Log.enable", "Network.enable"]) {
					contents.debugger.sendCommand(command).catch(() => {});
				}
			});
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
		return this.contents(tab).executeJavaScriptInIsolatedWorld(AGENT_WORLD, [{ code: agentScript(method, args) }]);
	}

	private contents(tab: Tab): Electron.WebContents {
		if (!tab.view) throw new Error(`Browser tab ${tab.state.id} shows no page yet. Open one with browser_open.`);
		return tab.view.webContents;
	}

	// Puts the shown tab's page over the pane's area in the window that placed it; every other page leaves its window.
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
		shown.view.setBounds({
			x: Math.round(bounds.x * zoom),
			y: Math.round(bounds.y * zoom),
			width: Math.round(bounds.width * zoom),
			height: Math.round(bounds.height * zoom),
		});
	}

	private detach(tab: Tab): void {
		if (!tab.view || !tab.window) return;
		if (!tab.window.isDestroyed()) tab.window.contentView.removeChildView(tab.view);
		tab.window = null;
		// Off every window the page keeps a size, so it lays out as it would show.
		tab.view.setBounds({ x: 0, y: 0, ...this.size });
	}

	private destroy(tab: Tab): void {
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
