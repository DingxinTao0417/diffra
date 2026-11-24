// The panel's browser tabs end to end, with pages from a server the test starts on 127.0.0.1 (a random port): the
// shortcut, browsing with back, forward and reload, a second tab, Open outside, Clear browsing data; Inspect, which
// docks the tab's own DevTools beside its page (right or bottom, a divider, F12 on the page, each tab its own; no
// drawer under the page), while Diffra's console and network keep recording and a page their debugger paused is
// named as such; Diffra's browser_open (banner, the overview card's row), browser_read, browser_type and
// browser_click, taking over and handing back; its hover, keys, options, waits, code, uploads, drags, viewport sizes
// and history, which asks before a site the user has not allowed; a site approval
// for a site off this machine (the test entry resolves `*.test` names to the test's server, and no other name, so no
// page leaves this machine); the stop at a local sign-in page, with no typing into its password and code fields; and
// dev servers from a test `.diffra/launch.json`, run by a small Node server in the project.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { type ElectronApplication, expect, type Page, test } from "@playwright/test";
import {
	launch,
	openedLinks,
	openOverview,
	openPane,
	overview,
	send,
	startSession,
	titleButton,
	transcript,
} from "./helpers.ts";

const panel = (page: Page) => page.getByRole("region", { name: "Side panel" });
const browser = (page: Page) => panel(page).getByRole("tabpanel", { name: "Browser" });
const tabs = (page: Page) => panel(page).getByRole("tablist", { name: "Tabs" });
const address = (page: Page) => browser(page).getByRole("textbox", { name: "Address" });
const shortcut = process.platform === "darwin" ? "Meta+Shift+B" : "Control+Shift+B";

const PAGES: Record<string, { status?: number; cookie?: string; body: string }> = {
	"/": {
		cookie: "visited=1; Path=/",
		body: '<title>Home</title><h1>Local home</h1><a href="/two">Second page</a> <a href="http://elsewhere.test:{port}/two">Elsewhere</a>',
	},
	"/two": { body: "<title>Second</title><h1>Second page</h1>" },
	"/app": {
		body: `<title>App</title><h1>Todo app</h1>
<label>Name <input id="name"></label>
<button onclick="document.title = 'Saved ' + document.getElementById('name').value">Save</button>
<script>console.log("hello from the page"); console.error("broken widget"); fetch("/api/session", { method: "POST" });</script>`,
	},
	"/api/session": { status: 409, body: "conflict" },
	"/tools": {
		body: `<title>Tools</title><h1>Tools</h1>
<style>[role=button] { display: inline-block; padding: 8px; border: 1px solid #888; margin: 4px; }
@media (max-width: 500px) { h1 { color: rgb(255, 0, 0); } }</style>
<button onmouseenter="document.getElementById('menu').hidden = false">Account</button>
<p id="menu" hidden>Profile settings</p>
<form onsubmit="event.preventDefault(); document.title = 'Searched ' + document.getElementById('q').value">
<label>Search <input id="q"></label></form>
<label for="size">Size</label> <select id="size" onchange="document.title = 'Size ' + this.value"><option value="s">Small</option><option value="l">Large</option></select>
<button onclick="setTimeout(() => { const late = document.createElement('p'); late.id = 'late'; late.textContent = 'Loaded later'; document.body.append(late); }, 1000)">Load later</button>
<label>Avatar <input type="file" onchange="document.title = 'Files ' + [...this.files].map((file) => file.name + ':' + file.size).join(',')"></label>
<div role="button" draggable="true" ondragstart="event.dataTransfer.setData('text/plain', 'card')">Card</div>
<div role="button" ondragover="event.preventDefault()" ondrop="event.preventDefault(); document.title = 'Dropped ' + event.dataTransfer.getData('text/plain')">Done column</div>
<script>window.app = { user: "Ada", todos: 3 };</script>`,
	},
	"/login": {
		body: `<title>Sign in</title><h1>Sign in to your lists</h1><form onsubmit="event.preventDefault()">
<label>Email <input name="email" type="email"></label>
<label>Password <input name="password" type="password"></label>
<label>Code <input name="code" autocomplete="one-time-code"></label>
<button>Sign in</button></form>`,
	},
};

interface Site {
	port: number;
	close(): Promise<void>;
}

// Serves the pages above on 127.0.0.1 only.
async function serve(): Promise<Site> {
	const server: Server = createServer((request, response) => {
		const path = new URL(request.url ?? "/", "http://localhost").pathname;
		const found = PAGES[path];
		if (!found) {
			response.writeHead(404);
			response.end("not found");
			return;
		}
		response.writeHead(found.status ?? 200, {
			"content-type": "text/html; charset=utf-8",
			...(found.cookie ? { "set-cookie": found.cookie } : {}),
		});
		response.end(found.body.replaceAll("{port}", String((server.address() as AddressInfo).port)));
	});
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	return {
		port: (server.address() as AddressInfo).port,
		close: () => new Promise((resolve) => server.close(() => resolve())),
	};
}

// What a tab's page shows and holds, read in main through the page's own view.
function inPage(app: ElectronApplication, urlPart: string, script: string): Promise<unknown> {
	return app.evaluate(
		async ({ webContents }, [part, code]) => {
			const contents = webContents.getAllWebContents().find((each) => each.getURL().includes(part ?? ""));
			return contents ? contents.executeJavaScript(code ?? "") : null;
		},
		[urlPart, script],
	);
}

// Where main placed the browser's pages: how many views each app window shows, and whether it is a popped-out panel.
function placed(app: ElectronApplication): Promise<Array<{ panel: boolean; views: number }>> {
	return app.evaluate(({ BrowserWindow }) =>
		BrowserWindow.getAllWindows()
			.filter((window) => !window.isDestroyed() && !window.webContents.isDestroyed())
			.map((window) => ({
				panel: window.webContents.getURL().includes("#panel="),
				views: window.contentView.children.length,
			})),
	);
}

interface Placed {
	url: string;
	x: number;
	y: number;
	width: number;
	height: number;
}

// The views main placed in the app's main window, each with what it shows, and how many DevTools exist anywhere:
// docked DevTools are a view of the window, never a window of their own.
function docked(
	app: ElectronApplication,
): Promise<{ views: Placed[]; devtools: number; windows: number; own: boolean }> {
	return app.evaluate(({ BrowserWindow, WebContentsView, webContents }) => {
		const windows = BrowserWindow.getAllWindows().filter((each) => !each.isDestroyed());
		const main = windows.find((each) => !each.webContents.getURL().includes("#panel="));
		const views = (main?.contentView.children ?? []).map((view) => ({
			url: view instanceof WebContentsView ? view.webContents.getURL() : "",
			...view.getBounds(),
		}));
		return {
			views,
			devtools: webContents.getAllWebContents().filter((each) => each.getURL().startsWith("devtools://")).length,
			windows: windows.length,
			// The app's own DevTools, which the page's keys must not open.
			own: main?.webContents.isDevToolsOpened() ?? false,
		};
	});
}

// The page's view and the DevTools view among the placed views.
async function split(app: ElectronApplication): Promise<{ page: Placed | undefined; tools: Placed | undefined }> {
	const { views } = await docked(app);
	return {
		page: views.find((view) => view.url.startsWith("http")),
		tools: views.find((view) => view.url.startsWith("devtools://")),
	};
}

// Presses a key in the view of the page whose address holds `urlPart`, as the user's keyboard would reach it.
function pressInPage(app: ElectronApplication, urlPart: string, keyCode: string, modifiers: string[] = []) {
	return app.evaluate(
		({ webContents }, [part, key, held]) => {
			const contents = webContents
				.getAllWebContents()
				.find((each) => !each.getURL().startsWith("devtools://") && each.getURL().includes(part as string));
			contents?.focus();
			const mods = held as Array<"control" | "shift" | "alt" | "meta">;
			contents?.sendInputEvent({ type: "keyDown", keyCode: key as string, modifiers: mods });
			contents?.sendInputEvent({ type: "keyUp", keyCode: key as string, modifiers: mods });
		},
		[urlPart, keyCode, modifiers] as const,
	);
}

// A free port on this machine, for a dev server to listen on.
async function freePort(): Promise<number> {
	const server = createServer();
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	const { port } = server.address() as AddressInfo;
	await new Promise((resolve) => server.close(resolve));
	return port;
}

// The reply that says what a tool returned; a long result runs over several paragraphs.
const toolResult = (page: Page, text: string | RegExp) =>
	transcript(page)
		.locator(".narr")
		.filter({ hasText: typeof text === "string" ? `Tool result: ${text}` : text });

test("browses local pages: shortcut, address bar, back, forward, reload, a second tab, Open outside, Clear", async () => {
	const site = await serve();
	const { app, page, errors, close } = await launch();
	await startSession(page, "hello");
	await expect(transcript(page).getByText("Echo: hello")).toBeVisible();
	await page.keyboard.press(shortcut);
	// The shortcut opens a new tab at its start page: browsing data, and no dev servers without a launch.json.
	await expect(tabs(page).getByRole("tab", { selected: true })).toHaveText("New tab");
	await expect(browser(page).getByRole("region", { name: "Dev servers" })).toHaveCount(0);
	await expect(browser(page).getByRole("region", { name: "Browsing data" })).toContainText("0 sites with cookies");

	await address(page).fill(`127.0.0.1:${site.port}/`);
	await address(page).press("Enter");
	const first = tabs(page).getByRole("tab", { selected: true });
	// The tab is named after the page; its address shows when it is pointed at.
	await expect(first).toHaveText("Home");
	await expect(first).toHaveAttribute("title", `127.0.0.1:${site.port}`);
	await expect(address(page)).toHaveValue(`http://127.0.0.1:${site.port}/`);
	expect(await inPage(app, `:${site.port}/`, "document.querySelector('h1').textContent")).toBe("Local home");
	// Sites see a browser's user agent, without Electron or the app in it.
	expect(await inPage(app, `:${site.port}/`, "navigator.userAgent")).toMatch(/Chrome\/[\d.]+ Safari/);
	expect(await inPage(app, `:${site.port}/`, "navigator.userAgent")).not.toMatch(/Electron|diffra/i);
	// The blank page a tab starts at is not in its history.
	await expect(browser(page).getByRole("button", { name: "Back" })).toBeDisabled();

	await address(page).fill(`127.0.0.1:${site.port}/two`);
	await address(page).press("Enter");
	await expect(first).toHaveText("Second");
	await browser(page).getByRole("button", { name: "Back" }).click();
	await expect(first).toHaveText("Home");
	await expect(browser(page).getByRole("button", { name: "Forward" })).toBeEnabled();
	await browser(page).getByRole("button", { name: "Forward" }).click();
	await expect(first).toHaveText("Second");
	await inPage(app, "/two", "document.title = 'Changed'");
	await expect(first).toHaveText("Changed");
	await browser(page).getByRole("button", { name: "Reload" }).click();
	await expect(first).toHaveText("Second");

	// The page is a view over the pane: a menu over it takes it off the window, and a popped-out panel shows it.
	await expect.poll(() => placed(app)).toEqual([{ panel: false, views: 1 }]);
	await panel(page).getByRole("button", { name: "Open a tab" }).click();
	await expect.poll(() => placed(app)).toEqual([{ panel: false, views: 0 }]);
	await page.keyboard.press("Escape");
	await expect.poll(() => placed(app)).toEqual([{ panel: false, views: 1 }]);
	const [popped] = await Promise.all([
		app.waitForEvent("window"),
		panel(page).getByRole("button", { name: "Open the panel in a new window" }).click(),
	]);
	await expect.poll(() => placed(app)).toContainEqual({ panel: true, views: 1 });
	await expect.poll(() => placed(app)).toContainEqual({ panel: false, views: 0 });
	await popped.close();
	await expect.poll(() => placed(app)).toEqual([{ panel: false, views: 1 }]);

	// A second tab starts at its start page, which now counts the site that set a cookie.
	await openPane(page, "Browser");
	await expect(tabs(page).getByRole("tab")).toHaveCount(2);
	await expect(tabs(page).getByRole("tab", { selected: true })).toHaveText("New tab");
	const data = browser(page).getByRole("region", { name: "Browsing data" });
	await expect(data).toContainText("1 site with cookies");
	await data.getByRole("button", { name: "Clear…" }).click();
	const dialog = page.getByRole("dialog", { name: "Clear browsing data?" });
	await dialog.getByRole("button", { name: "Clear", exact: true }).click();
	await expect(dialog).toBeHidden();
	await expect(data).toContainText("0 sites with cookies");

	await tabs(page).getByRole("tab", { name: "Second" }).click();
	await browser(page).getByRole("button", { name: "Open in your system browser" }).click();
	await expect.poll(() => openedLinks(app)).toContain(`http://127.0.0.1:${site.port}/two`);
	await tabs(page)
		.getByRole("button", { name: `Close 127.0.0.1:${site.port}/two` })
		.click();
	await expect(tabs(page).getByRole("tab")).toHaveCount(1);
	expect(errors).toEqual([]);
	await close();
	await site.close();
});

test("Diffra opens a local page, reads it, types and clicks; the banner offers Take over and Hand back", async () => {
	const site = await serve();
	const { page, errors, close } = await launch();
	const url = `http://127.0.0.1:${site.port}/app`;
	// The slow answer after the page opened keeps the run going: the tab is Diffra's meanwhile.
	await startSession(page, `browse 127.0.0.1:${site.port}/app slowly`);
	// No pane was on screen, so the Browser pane shows; the overview card lists the tab Diffra drives.
	await expect(tabs(page).getByRole("tab", { selected: true })).toHaveAttribute("title", `127.0.0.1:${site.port}/app`);
	// The card needs the conversation's room, which the panel has while it shows.
	await titleButton(page, "Panel").click();
	await openOverview(page);
	const row = overview(page).getByRole("region", { name: "Background" });
	await expect(row).toContainText(`127.0.0.1:${site.port}/app`);
	await expect(row).toContainText("Diffra is using it");
	await titleButton(page, "Panel").click();
	const banner = browser(page).locator(".bbanner");
	await expect(banner).toContainText(`Diffra is using this tab · opening 127.0.0.1:${site.port}/app`);
	await expect(tabs(page).getByRole("img", { name: "Diffra is using this tab" })).toBeVisible();

	// Taken over, Diffra's next tool waits until the tab is handed back.
	await banner.getByRole("button", { name: "Take over" }).click();
	const control = browser(page).getByText("You have control.");
	await expect(control).toBeVisible();
	await send(page, "page");
	await page.waitForTimeout(5000);
	await expect(control).toBeVisible();
	await expect(toolResult(page, /^Tool result: Tab b1 · App/)).toHaveCount(0);
	await browser(page).getByRole("button", { name: "Hand back" }).click();
	const read = toolResult(page, /^Tool result: Tab b1 · App/);
	await expect(read).toBeVisible({ timeout: 15_000 });
	await expect(read).toContainText(url);
	await expect(read).toContainText("[e1] textbox “Name”");
	await expect(read).toContainText("[e2] button “Save”");
	// The run ended: the tab is the user's again, and the page Diffra opened is one of the session's sources.
	await expect(banner).toBeHidden();
	await titleButton(page, "Panel").click();
	await expect(row).toBeVisible();
	await expect(row).not.toContainText("Diffra is using it");
	await expect(
		overview(page)
			.getByRole("region", { name: "Sources" })
			.getByRole("button", { name: `Open 127.0.0.1:${site.port}/app` }),
	).toBeVisible();
	await titleButton(page, "Panel").click();

	await send(page, "type e1 Ada");
	await expect(toolResult(page, `Typed into textbox “Name”. The page is now “App” (${url}).`)).toBeVisible();
	await send(page, "click e2");
	await expect(toolResult(page, `Clicked button “Save”. The page is now “Saved Ada” (${url}).`)).toBeVisible();
	await expect(tabs(page).getByRole("tab", { selected: true })).toHaveText("Saved Ada");
	await transcript(page).getByRole("button", { name: "Used the browser 1 time" }).last().click();
	await expect(transcript(page).getByRole("button", { name: /^Browser\s*click “Save”/ })).toBeVisible();
	expect(errors).toEqual([]);
	await close();
	await site.close();
});

test("asks before Diffra opens a site off this machine, and allows it always for the workspace", async () => {
	const site = await serve();
	const { page, errors, close } = await launch();
	await startSession(page, `browse http://docs.test:${site.port}/two`);
	const ask = page.getByRole("region", { name: "Diffra wants to open a new site" });
	await expect(ask.locator(".pre")).toHaveText(`http://docs.test:${site.port}/two`);
	await expect(ask).toContainText("localhost and this session's dev servers never ask.");
	await expect(ask.getByRole("button", { name: "Allow once" })).toBeVisible();
	await ask.getByRole("button", { name: "Always for docs.test" }).click();
	await expect(toolResult(page, `Opened http://docs.test:${site.port}/two in tab b1: “Second”.`)).toBeVisible();

	// The workspace allows docs.test now; another site still asks, and Deny keeps Diffra off it.
	await send(page, `browse http://docs.test:${site.port}/`);
	await expect(toolResult(page, `Opened http://docs.test:${site.port}/ in tab b1: “Home”.`)).toBeVisible();
	// A link to a site the workspace does not allow is not followed; one on the site is.
	await send(page, "page");
	await expect(toolResult(page, /^Tool result: Tab b1 · Home/)).toContainText("[e2] link “Elsewhere”");
	await send(page, "click e2");
	await expect(
		toolResult(
			page,
			`Clicked link “Elsewhere”. The page is now “Home” (http://docs.test:${site.port}/).\nThe page tried to go to http://elsewhere.test:${site.port}/two, a site the user has not allowed, and stayed here.`,
		),
	).toBeVisible();
	await send(page, "click e1");
	await expect(
		toolResult(page, `Clicked link “Second page”. The page is now “Second” (http://docs.test:${site.port}/two).`),
	).toBeVisible();
	await send(page, `browse http://other.test:${site.port}/`);
	await ask.getByRole("button", { name: "Deny" }).click();
	await expect(
		transcript(page).getByText(`The tool failed: The user did not allow opening http://other.test:${site.port}/.`, {
			exact: false,
		}),
	).toBeVisible();
	expect(errors).toEqual([]);
	await close();
	await site.close();
});

test("stops at a local sign-in page and never types into its password or code fields", async () => {
	const site = await serve();
	const { app, page, errors, close } = await launch();
	await startSession(page, `browse 127.0.0.1:${site.port}/login`);
	// The run ends at the sign-in page: no answer follows the tool's result.
	await transcript(page).getByRole("button", { name: "Used the browser 1 time" }).click();
	const step = transcript(page).getByRole("button", { name: /^Browser\s*open 127\.0\.0\.1/ });
	await expect(step).toBeVisible();
	await expect(page.locator(".cbar .btn.danger")).toBeHidden();
	await tabs(page).getByRole("tab", { selected: true }).click();
	await expect(browser(page).getByText("Sign-in page.")).toBeVisible();
	await expect(browser(page)).toContainText("Diffra stopped: it never types passwords or codes.");

	// Told to go on, Diffra reads the page; the secret fields are marked and refuse typing.
	await send(page, "page");
	const read = toolResult(page, /^Tool result: Tab b1 · Sign in/);
	await expect(read).toBeVisible();
	await expect(read).toContainText(
		"[e2] password “Password” (a password or code field: the user types it, never Diffra)",
	);
	await expect(read).toContainText("[e3] textbox “Code” (a password or code field: the user types it, never Diffra)");
	await send(page, "type e2 hunter2");
	await expect(
		transcript(page).getByText(
			"The tool failed: password “Password” is a password or one-time-code field. Diffra never types into those",
			{ exact: false },
		),
	).toBeVisible();
	await send(page, "type e3 123456");
	await expect(
		transcript(page).getByText("The tool failed: textbox “Code” is a password", { exact: false }),
	).toBeVisible();
	await send(page, "type e1 me@example.com");
	await expect(toolResult(page, /^Tool result: Typed into textbox “Email”\./)).toBeVisible();
	expect(await inPage(app, "/login", "[...document.querySelectorAll('input')].map((input) => input.value)")).toEqual([
		"me@example.com",
		"",
		"",
	]);
	expect(errors).toEqual([]);
	await close();
	await site.close();
});

test("Inspect docks the tab's own DevTools beside the page, at the right or the bottom, with a divider", async () => {
	const site = await serve();
	const { app, page, errors, close, dir } = await launch();
	await startSession(page, "hello");
	await expect(transcript(page).getByText("Echo: hello")).toBeVisible();
	await page.keyboard.press(shortcut);
	const inspect = browser(page).getByRole("button", { name: "Inspect" });
	// A start page has nothing to inspect.
	await expect(inspect).toBeDisabled();
	await address(page).fill(`127.0.0.1:${site.port}/app`);
	await address(page).press("Enter");
	await expect(tabs(page).getByRole("tab", { selected: true })).toHaveText("App");
	// No console and network drawer under the page: the pane is its address row and the page.
	await expect(browser(page).getByRole("tablist")).toHaveCount(0);
	await expect(browser(page).getByRole("log")).toHaveCount(0);
	await expect(inspect).toHaveAttribute("aria-pressed", "false");

	// Docked at the right of the page, in the pane's page area: a view of the window, no window of their own.
	await inspect.click();
	await expect(inspect).toHaveAttribute("aria-pressed", "true");
	await expect.poll(async () => (await docked(app)).views.length).toBe(2);
	await expect.poll(() => docked(app)).toMatchObject({ devtools: 1, windows: 1, own: false });
	let { page: shown, tools } = await split(app);
	if (!shown || !tools) throw new Error("The page and DevTools are not both placed.");
	expect(tools.x).toBeGreaterThan(shown.x + shown.width);
	expect(tools.y).toBe(shown.y);
	expect(tools.height).toBe(shown.height);
	// The default split leaves DevTools about two fifths of the area.
	expect(tools.width / (shown.width + tools.width)).toBeGreaterThan(0.3);
	expect(tools.width / (shown.width + tools.width)).toBeLessThan(0.5);

	// The divider takes arrow keys and drags; the size stays for that side.
	const divider = browser(page).getByRole("separator", { name: "Resize DevTools" });
	await expect(divider).toHaveAttribute("aria-orientation", "vertical");
	const before = tools.width;
	await divider.focus();
	await page.keyboard.press("ArrowLeft");
	await expect.poll(async () => (await split(app)).tools?.width).toBeGreaterThan(before);
	const box = await divider.boundingBox();
	if (!box) throw new Error("The divider has no box.");
	await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
	await page.mouse.down();
	await page.mouse.move(box.x + box.width / 2 + 120, box.y + box.height / 2, { steps: 6 });
	await page.mouse.up();
	await expect.poll(async () => (await split(app)).tools?.width).toBeLessThan(before);
	const narrowed = (await split(app)).tools?.width ?? 0;
	await expect(divider).toHaveAttribute("aria-valuenow", /^\d+$/);

	// Diffra's tools go on beside docked DevTools, and a screenshot of the page holds the page alone.
	await inPage(app, "/app", "console.warn('logged while DevTools are open'); fetch('/two')");
	await send(page, "console");
	const consoleLog = toolResult(page, /^Tool result: Console of tab b1:/);
	await expect(consoleLog).toContainText("[error] broken widget");
	await expect(consoleLog).toContainText("[warning] logged while DevTools are open");
	await send(page, "network");
	await expect(toolResult(page, /^Tool result: Requests of tab b1:/)).toContainText(
		`GET http://127.0.0.1:${site.port}/two → 200 OK`,
	);
	await send(page, "shot");
	await expect(toolResult(page, "Screenshot of tab b1.")).toBeVisible();
	({ page: shown, tools } = await split(app));
	const captured = await app.evaluate(async ({ webContents }) => {
		const contents = webContents.getAllWebContents().find((each) => each.getURL().includes("/app"));
		return (await contents?.capturePage())?.getSize();
	});
	if (!shown || !captured) throw new Error("No page to capture.");
	expect(Math.abs(captured.width / captured.height - shown.width / shown.height)).toBeLessThan(0.03);

	// At the bottom: under the page, as wide as it; the choice is kept in the desktop store.
	await browser(page).getByRole("button", { name: "Dock to bottom" }).click();
	await expect(divider).toHaveAttribute("aria-orientation", "horizontal");
	await expect
		.poll(async () => {
			const placed = await split(app);
			return placed.page && placed.tools && placed.tools.y > placed.page.y + placed.page.height;
		})
		.toBe(true);
	({ page: shown, tools } = await split(app));
	expect(tools?.x).toBe(shown?.x);
	expect(tools?.width).toBe(shown?.width);
	await expect
		.poll(() => JSON.parse(readFileSync(join(dir, "desktop-state.json"), "utf8")).panel?.devtools)
		.toMatchObject({ side: "bottom", width: narrowed });
	await divider.focus();
	await page.keyboard.press("ArrowUp");
	await expect
		.poll(() => JSON.parse(readFileSync(join(dir, "desktop-state.json"), "utf8")).panel?.devtools.height)
		.toBeGreaterThan(0);
	await browser(page).getByRole("button", { name: "Dock to right" }).click();
	await expect.poll(async () => (await split(app)).tools?.width).toBe(narrowed);

	// F12 and Ctrl Shift I (Cmd Option I on macOS) on the page toggle its DevTools, never the app's own.
	await pressInPage(app, "/app", "F12");
	await expect(inspect).toHaveAttribute("aria-pressed", "false");
	await expect
		.poll(() => docked(app))
		.toMatchObject({ views: [{ url: expect.stringContaining("/app") }], devtools: 0 });
	const chord = process.platform === "darwin" ? ["meta", "alt"] : ["control", "shift"];
	await pressInPage(app, "/app", "I", chord);
	await expect(inspect).toHaveAttribute("aria-pressed", "true");
	await expect.poll(async () => (await docked(app)).views.length).toBe(2);
	await expect.poll(() => docked(app)).toMatchObject({ devtools: 1, windows: 1, own: false });

	// Each tab keeps its own DevTools: a second tab has none, and the first shows its own again.
	await openPane(page, "Browser");
	await address(page).fill(`127.0.0.1:${site.port}/two`);
	await address(page).press("Enter");
	await expect(tabs(page).getByRole("tab", { selected: true })).toHaveText("Second");
	await expect(inspect).toHaveAttribute("aria-pressed", "false");
	await expect
		.poll(() => docked(app))
		.toMatchObject({ views: [{ url: expect.stringContaining("/two") }], devtools: 1 });
	await tabs(page).getByRole("tab", { name: "App" }).click();
	await expect(inspect).toHaveAttribute("aria-pressed", "true");
	await expect.poll(async () => (await split(app)).tools?.url).toMatch(/^devtools:/);

	// Closing the tab closes its DevTools.
	await tabs(page)
		.getByRole("button", { name: `Close 127.0.0.1:${site.port}/app` })
		.click();
	await expect.poll(async () => (await docked(app)).devtools).toBe(0);
	expect(errors).toEqual([]);
	await close();
	await site.close();
});

test("a page held at a breakpoint while DevTools are docked is named as such, and Diffra reads it once it goes on", async () => {
	// The paused page answers no tool until the page agent's limit (15 s) runs out.
	test.setTimeout(120_000);
	const site = await serve();
	const { app, page, errors, close } = await launch();
	await startSession(page, "hello");
	await expect(transcript(page).getByText("Echo: hello")).toBeVisible();
	await page.keyboard.press(shortcut);
	await address(page).fill(`127.0.0.1:${site.port}/app`);
	await address(page).press("Enter");
	await expect(tabs(page).getByRole("tab", { selected: true })).toHaveText("App");
	await browser(page).getByRole("button", { name: "Inspect" }).click();
	await expect.poll(async () => (await docked(app)).devtools).toBe(1);
	// A page held at a breakpoint runs none of its scripts, Diffra's page agent included: the read says so instead of
	// hanging. Outside the tests a debugger statement pauses the page in DevTools (measured); here Playwright's own
	// connection to the app's pages keeps it from pausing, so the test holds the page through the tab's debugger.
	const pausing = (method: "pause" | "resume") =>
		app.evaluate(
			async ({ webContents }, [part, command]) => {
				const contents = webContents
					.getAllWebContents()
					.find((each) => !each.getURL().startsWith("devtools://") && each.getURL().includes(part ?? ""));
				if (command === "pause") await contents?.debugger.sendCommand("Debugger.enable");
				await contents?.debugger.sendCommand(`Debugger.${command}`);
				if (command === "resume") await contents?.debugger.sendCommand("Debugger.disable");
			},
			["/app", method],
		);
	await pausing("pause");
	await send(page, "page");
	await expect(
		transcript(page).getByText(
			"The tool failed: The page in tab b1 does not answer: DevTools are open on this tab, and their debugger may have paused it",
			{ exact: false },
		),
	).toBeVisible({ timeout: 30_000 });
	await pausing("resume");
	await send(page, "page");
	await expect(toolResult(page, /^Tool result: Tab b1 · App/)).toBeVisible();
	// Closed with Inspect, DevTools end their session; the recording goes on as it was.
	await browser(page).getByRole("button", { name: "Inspect" }).click();
	await expect.poll(async () => (await docked(app)).devtools).toBe(0);
	await inPage(app, "/app", "console.info('logged after DevTools closed'); 0");
	await send(page, "console");
	await expect(toolResult(page, /\[info\] logged after DevTools closed/)).toContainText("[error] broken widget");
	expect(errors).toEqual([]);
	await close();
	await site.close();
});

test("Diffra hovers, presses keys, chooses options, waits and runs code on a local page", async () => {
	const site = await serve();
	const { app, page, errors, close } = await launch();
	const url = `http://127.0.0.1:${site.port}/tools`;
	await startSession(page, `browse 127.0.0.1:${site.port}/tools`);
	await expect(toolResult(page, `Opened ${url} in tab b1: “Tools”.`)).toBeVisible();
	await send(page, "page");
	const read = toolResult(page, /^Tool result: Tab b1 · Tools/);
	await expect(read).toContainText("[e1] button “Account”");
	await expect(read).toContainText("[e2] textbox “Search”");
	await expect(read).toContainText("[e3] combobox “Size” = “Small”");
	await expect(read).toContainText("[e4] button “Load later”");
	await expect(read).toContainText("[e5] file “Avatar”");
	await expect(read).toContainText("[e6] button “Card”");
	await expect(read).toContainText("[e7] button “Done column”");

	await send(page, "hover e1");
	await expect(toolResult(page, `Hovered over button “Account”. The page is now “Tools” (${url}).`)).toBeVisible();
	expect(await inPage(app, "/tools", "document.getElementById('menu').hidden")).toBe(false);

	await send(page, "type e2 hello");
	await expect(toolResult(page, /^Tool result: Typed into textbox “Search”\./)).toBeVisible();
	await send(page, "press Enter e2");
	await expect(
		toolResult(page, `Pressed Enter on textbox “Search”. The page is now “Searched hello” (${url}).`),
	).toBeVisible();
	await send(page, "press ControlOrMeta+A e2");
	await expect(toolResult(page, /^Tool result: Pressed (Control|Meta)\+A on textbox “Search”\./)).toBeVisible();
	// Without a reference the keys go to what has the focus.
	await send(page, "press Backspace");
	await expect(toolResult(page, /^Tool result: Pressed Backspace on textbox “Search”\./)).toBeVisible();
	expect(await inPage(app, "/tools", "document.getElementById('q').value")).toBe("");
	await send(page, "press Hyper+A");
	await expect(
		transcript(page).getByText('The tool failed: "Hyper" in "Hyper+A" is not a modifier', { exact: false }),
	).toBeVisible();

	await send(page, "choose e3 Large");
	await expect(
		toolResult(page, `Selected “Large” in combobox “Size”. The page is now “Size l” (${url}).`),
	).toBeVisible();
	await send(page, "choose e3 Huge");
	await expect(
		transcript(page).getByText(
			"The tool failed: combobox “Size” has no option “Huge”. Its options: “Small”, “Large”.",
			{ exact: false },
		),
	).toBeVisible();

	await send(page, "click e4");
	await expect(toolResult(page, /^Tool result: Clicked button “Load later”\./)).toBeVisible();
	await send(page, "wait-text Loaded later");
	await expect(toolResult(page, /^Tool result: “Loaded later” showed after [\d.]+s\./)).toBeVisible();
	await send(page, "wait-for #late");
	await expect(toolResult(page, /^Tool result: An element matching #late showed after [\d.]+s\./)).toBeVisible();
	await send(page, "wait-gone Loaded later");
	await expect(
		transcript(page).getByText(/The tool failed: “Loaded later” still shows after 3(\.\d)?s\./),
	).toBeVisible();
	await send(page, "wait-seconds 1");
	await expect(toolResult(page, /^Tool result: Waited 1s\./)).toBeVisible();

	// Code runs in the page's own world, where the app keeps its state.
	await send(page, "eval window.app");
	const value = toolResult(page, /^Tool result: Value in tab b1:/);
	await expect(value).toContainText('"user": "Ada"');
	await expect(value).toContainText('"todos": 3');
	await send(page, "eval missingThing.value");
	await expect(
		transcript(page).getByText("The tool failed: The code threw: ReferenceError: missingThing is not defined", {
			exact: false,
		}),
	).toBeVisible();
	expect(errors).toEqual([]);
	await close();
	await site.close();
});

test("Diffra uploads files of the session's folder, drags, resizes the viewport and goes through history", async () => {
	const site = await serve();
	const { app, page, errors, close, project, dir } = await launch();
	writeFileSync(join(project, "avatar.png"), "png!");
	writeFileSync(join(dir, "outside.txt"), "not the session's");
	const url = `http://127.0.0.1:${site.port}/tools`;
	await startSession(page, `browse 127.0.0.1:${site.port}/tools`);
	await expect(toolResult(page, `Opened ${url} in tab b1: “Tools”.`)).toBeVisible();
	await send(page, "page");
	await expect(toolResult(page, /^Tool result: Tab b1 · Tools/)).toContainText("[e5] file “Avatar”");

	await send(page, "upload e5 avatar.png");
	await expect(
		toolResult(page, `Put avatar.png into file “Avatar”. The page is now “Files avatar.png:4” (${url}).`),
	).toBeVisible();
	await send(page, "upload e5 ../outside.txt");
	await expect(
		transcript(page).getByText("The tool failed: ../outside.txt is outside the session's folder.", { exact: false }),
	).toBeVisible();
	await send(page, "upload e3 avatar.png");
	await expect(
		transcript(page).getByText("The tool failed: combobox “Size” is not a file input.", { exact: false }),
	).toBeVisible();

	await send(page, "drag e6 e7");
	await expect(
		toolResult(page, `Dragged button “Card” onto button “Done column”. The page is now “Dropped card” (${url}).`),
	).toBeVisible();

	// The slow answer keeps the run going while the test looks at the page; the run's end gives the pane's size back.
	await send(page, "resize 400x700 slowly");
	await expect(transcript(page).getByText("Line 1 of a slow answer.")).toBeVisible();
	expect(await inPage(app, "/tools", "innerWidth")).toBe(400);
	expect(await inPage(app, "/tools", "getComputedStyle(document.querySelector('h1')).color")).toBe("rgb(255, 0, 0)");
	await expect(transcript(page).getByText("Line 60 of a slow answer.")).toBeVisible({ timeout: 30_000 });
	await expect.poll(() => inPage(app, "/tools", "innerWidth")).not.toBe(400);
	await send(page, "resize 420x700");
	await expect(toolResult(page, /^Tool result: The page in tab b1 now lays out at 420×700 pixels/)).toBeVisible();
	await send(page, "resize");
	await expect(toolResult(page, /^Tool result: The page in tab b1 follows the pane's size again/)).toBeVisible();
	expect(await inPage(app, "/tools", "innerWidth")).not.toBe(420);

	// History: a page of this machine opens at once; a site the user allowed once asks again in a later run.
	await send(page, `browse http://docs.test:${site.port}/two`);
	await page
		.getByRole("region", { name: "Diffra wants to open a new site" })
		.getByRole("button", { name: "Allow once" })
		.click();
	await expect(toolResult(page, `Opened http://docs.test:${site.port}/two in tab b1: “Second”.`)).toBeVisible();
	await send(page, "back");
	await expect(toolResult(page, `Went back. The page is now “Tools” (${url}).`)).toBeVisible();
	await send(page, "reload");
	await expect(toolResult(page, `Reloaded the page. The page is now “Tools” (${url}).`)).toBeVisible();
	await send(page, "forward");
	const ask = page.getByRole("region", { name: "Diffra wants to open a new site" });
	await expect(ask.locator(".pre")).toHaveText(`http://docs.test:${site.port}/two`);
	await ask.getByRole("button", { name: "Deny" }).click();
	await expect(
		transcript(page).getByText(`The tool failed: The user did not allow opening http://docs.test:${site.port}/two.`, {
			exact: false,
		}),
	).toBeVisible();
	// The tab stayed at the page it was on.
	await expect(tabs(page).getByRole("tab", { selected: true })).toHaveAttribute(
		"title",
		`127.0.0.1:${site.port}/tools`,
	);
	expect(errors).toEqual([]);
	await close();
	await site.close();
});

test("runs dev servers from .diffra/launch.json: start, open, stop, a failure with its output, and browser_open", async () => {
	const { page, errors, close, project } = await launch();
	const port = await freePort();
	writeFileSync(
		join(project, "server.cjs"),
		`require("node:http").createServer((request, response) => {
	response.setHeader("content-type", "text/html");
	response.end("<title>Dev page</title><h1>Served by the dev server</h1>");
}).listen(${port}, "127.0.0.1", () => console.log("ready on :${port}"));\n`,
	);
	writeFileSync(join(project, "fail.cjs"), 'console.error("port 8080 in use");\nprocess.exit(1);\n');
	mkdirSync(join(project, ".diffra"));
	writeFileSync(
		join(project, ".diffra", "launch.json"),
		JSON.stringify({
			servers: [
				{ name: "web", command: "node server.cjs", port },
				{ name: "api", command: "node fail.cjs", port: 8080 },
			],
		}),
	);
	await startSession(page, "hello");
	await expect(transcript(page).getByText("Echo: hello")).toBeVisible();
	await page.keyboard.press(shortcut);
	const servers = browser(page).getByRole("region", { name: "Dev servers" });
	await expect(servers).toContainText(`node server.cjs · :${port}`);
	await servers.getByRole("button", { name: "Start web" }).click();
	await expect(servers.getByRole("button", { name: "Stop web" })).toBeVisible({ timeout: 30_000 });
	await expect(servers.getByRole("button", { name: "Open web" })).toBeVisible({ timeout: 30_000 });
	await servers.getByRole("button", { name: "Open web" }).click();
	await expect(tabs(page).getByRole("tab", { selected: true })).toHaveText("Dev page");

	await openPane(page, "Browser");
	await servers.getByRole("button", { name: "Stop web" }).click();
	await expect(servers.getByRole("button", { name: "Start web" })).toBeVisible({ timeout: 15_000 });

	// A server that exits says how, and its output opens in its terminal tab.
	await servers.getByRole("button", { name: "Start api" }).click();
	await expect(servers).toContainText("exited with code 1 · port 8080 in use", { timeout: 30_000 });
	await expect(servers.getByRole("button", { name: "Retry api" })).toBeVisible();
	await servers.getByRole("button", { name: "Output api" }).click();
	await expect(tabs(page).getByRole("tab", { selected: true })).toHaveAccessibleName(/^api/);
	await expect(panel(page).getByRole("tabpanel", { name: "Terminal" })).toContainText("port 8080 in use");

	// Diffra starts a dev server itself and opens its page once the port answers.
	await send(page, "browse-server web");
	await expect(
		toolResult(
			page,
			`The dev server web answers on port ${port}. Opened http://localhost:${port}/ in tab b3: “Dev page”.`,
		),
	).toBeVisible({ timeout: 60_000 });
	await transcript(page).getByRole("button", { name: "Used the browser 1 time" }).last().click();
	await expect(
		transcript(page).getByRole("button", {
			name: new RegExp(`^Dev server\\s*web\\s*node server\\.cjs · ready on :${port}`),
		}),
	).toBeVisible();
	await tabs(page).getByRole("tab", { name: "New tab" }).click();
	await servers.getByRole("button", { name: "Stop web" }).click();
	await expect(servers.getByRole("button", { name: "Start web" })).toBeVisible({ timeout: 15_000 });
	expect(errors).toEqual([]);
	await close();
});
