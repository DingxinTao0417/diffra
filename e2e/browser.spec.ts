// The panel's browser tabs end to end, with pages from a server the test starts on 127.0.0.1 (a random port): the
// shortcut, browsing with back, forward and reload, a second tab, Open outside, Clear browsing data, the console and network
// panels; Diffra's browser_open (banner, the overview card's row), browser_read, browser_type and browser_click, taking
// over and handing back; a site approval for a site off this machine (the test entry resolves `*.test` names to
// the test's server, and no other name, so no page leaves this machine); the stop at a local sign-in page, with no
// typing into its password and code fields; and dev servers from a test `.diffra/launch.json`, run by a small Node
// server in the project.
import { mkdirSync, writeFileSync } from "node:fs";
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
	// The shortcut opens a new tab at its start page: dev servers and browsing data.
	await expect(tabs(page).getByRole("tab", { selected: true })).toHaveText("New tab");
	const devServers = browser(page).getByRole("region", { name: "Dev servers" });
	await expect(devServers).toContainText("This folder has no .diffra/launch.json.");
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

test("the console and network panels show the page's log and requests, which Diffra reads too", async () => {
	const site = await serve();
	const { page, errors, close } = await launch();
	await startSession(page, "hello");
	await expect(transcript(page).getByText("Echo: hello")).toBeVisible();
	await page.keyboard.press(shortcut);
	await address(page).fill(`127.0.0.1:${site.port}/app`);
	await address(page).press("Enter");
	const panels = browser(page).getByRole("tablist", { name: "Console and network" });
	await expect(panels.getByRole("img", { name: "2 errors" })).toBeVisible();
	const consoleLog = browser(page).getByRole("log", { name: "Console" });
	await expect(consoleLog).toContainText("hello from the page");
	await expect(consoleLog).toContainText("✕ broken widget");
	await expect(consoleLog).toContainText(`✕ POST http://127.0.0.1:${site.port}/api/session 409 (Conflict)`);
	await panels.getByRole("tab", { name: /^Network/ }).click();
	const network = browser(page).getByRole("log", { name: "Network" });
	await expect(network).toContainText("GET /app 200");
	await expect(network).toContainText("POST /api/session 409");
	await panels.getByRole("button", { name: "Hide" }).click();
	await expect(network).toBeHidden();

	await send(page, "console");
	await expect(toolResult(page, /^Tool result: Console of tab b1:/)).toContainText("[error] broken widget");
	await send(page, "network");
	await expect(toolResult(page, /^Tool result: Requests of tab b1:/)).toContainText(
		`POST http://127.0.0.1:${site.port}/api/session → 409 Conflict`,
	);
	// The tab is on screen, so Diffra can take a screenshot of it.
	await send(page, "shot");
	await expect(toolResult(page, "Screenshot of tab b1.")).toBeVisible();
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
