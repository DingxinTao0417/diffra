// The right panel end to end: the title bar's buttons (Terminal, Browser, Files, Changes, Side task, then Overview
// and Panel; no New window), the one strip of tabs (two terminals, two pages, two files and the single tabs open at
// once; switching and closing them), Panel hiding and showing the panel with its tabs kept and showing it empty
// with a hint, ＋ with every entry, its one width (half of the session's area until dragged), Maximize and pop-out
// into a window and back, a tab Diffra opens with its dot, a subagent opened in its view from its row and from the
// overview card, and a side task. The terminals have a spec of their own (terminal.spec.ts), and so have the
// browser, the files, Changes and the overview card.
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { launch, openOverview, openPane, overview, send, startSession, titleButton, transcript } from "./helpers.ts";

const panel = (page: Page) => page.getByRole("region", { name: "Side panel" });
const strip = (page: Page) => panel(page).getByRole("tablist", { name: "Tabs" });
const tab = (page: Page, name: string | RegExp) => strip(page).getByRole("tab", { name });
const pane = (page: Page, name: string) => panel(page).getByRole("tabpanel", { name });
const selected = (page: Page) => strip(page).getByRole("tab", { selected: true });
const addTab = async (page: Page, name: string | RegExp) => {
	await panel(page).getByRole("button", { name: "Open a tab" }).click();
	await page.getByRole("menu", { name: "Open a tab" }).getByRole("menuitem", { name }).click();
};
const addPane = async (page: Page, name: string | RegExp) => {
	await panel(page).getByRole("button", { name: "Open a tab" }).click();
	await page.getByRole("menu", { name: "Open a tab" }).getByRole("menuitem", { name }).click();
};
const width = (locator: Locator) => locator.evaluate((element) => Math.round(element.getBoundingClientRect().width));

test("the title bar's buttons open the panel's tabs; Panel only hides and shows it, empty with a hint", async () => {
	const { page, errors, close } = await launch();
	await startSession(page, "hello");
	await expect(transcript(page).getByText("Echo: hello")).toBeVisible();
	// The row, in its order: no New window button.
	await expect(page.locator(".titlebar .tb-btn")).toHaveCount(7);
	expect(
		await page.locator(".titlebar .tb-btn").evaluateAll((buttons) => buttons.map((button) => button.ariaLabel)),
	).toEqual(["Terminal", "Browser", "Files", "Changes", "Side task", "Overview", "Panel"]);
	await expect(page.getByRole("button", { name: "New window" })).toHaveCount(0);
	for (const name of ["Terminal", "Browser", "Files", "Changes", "Side task", "Overview", "Panel"]) {
		await expect(titleButton(page, name)).toHaveAttribute("title", name);
	}

	// A session's panel starts hidden and without a tab: Panel shows it empty, naming the buttons, and hides it.
	const toggle = titleButton(page, "Panel");
	await expect(panel(page)).toBeHidden();
	await expect(toggle).toHaveAttribute("aria-pressed", "false");
	await toggle.click();
	await expect(toggle).toHaveAttribute("aria-pressed", "true");
	await expect(
		panel(page).getByText(/^No tab is open\. Open one with Terminal, Browser, Files, Changes or Side task/),
	).toBeVisible();
	await expect(strip(page).getByRole("tab")).toHaveCount(0);
	await expect(page.getByRole("menu")).toHaveCount(0);
	await expect(panel(page).getByRole("button", { name: "Open the panel in a new window" })).toBeDisabled();
	await toggle.click();
	await expect(panel(page)).toBeHidden();

	// Files, Changes and Side task show their one tab, opening it when it is not open.
	await openPane(page, "Files");
	await expect(selected(page)).toHaveText("Files");
	await expect(toggle).toHaveAttribute("aria-pressed", "true");
	await openPane(page, "Changes");
	await expect(selected(page)).toHaveText("Changes");
	await openPane(page, "Side task");
	await expect(selected(page)).toHaveText("Side task");
	await expect(pane(page, "Side task").getByRole("textbox", { name: "Side task message" })).toBeVisible();
	await openPane(page, "Files");
	await expect(selected(page)).toHaveText("Files");
	await openPane(page, "Changes");
	await expect(strip(page).getByRole("tab")).toHaveText(["Files", "Changes", "Side task"]);
	// The buttons show a hidden panel too.
	await toggle.click();
	await expect(panel(page)).toBeHidden();
	await openPane(page, "Side task");
	await expect(selected(page)).toHaveText("Side task");

	// Terminal and Browser open a new tab each time.
	await openPane(page, "Terminal");
	await expect(selected(page)).toHaveText(/^\S+ 1$/);
	await expect(pane(page, "Terminal").getByRole("region", { name: /^Terminal \S+ 1$/ })).toBeVisible();
	await openPane(page, "Terminal");
	await expect(selected(page)).toHaveText(/^\S+ 2$/);
	await openPane(page, "Browser");
	await expect(selected(page)).toHaveText("New tab");
	await expect(pane(page, "Browser").getByRole("textbox", { name: "Address" })).toBeVisible();
	await openPane(page, "Browser");
	await expect(strip(page).getByRole("tab")).toHaveText([
		"Files",
		"Changes",
		"Side task",
		/^\S+ 1$/,
		/^\S+ 2$/,
		"New tab",
		"New tab",
	]);
	await expect(strip(page).getByRole("tab", { selected: true })).toHaveCount(1);
	await expect(strip(page).getByRole("tab").last()).toHaveAttribute("aria-selected", "true");
	expect(errors).toEqual([]);
	await close();
});

test("one strip holds two terminals, two pages, two files and the single tabs: they switch, close and stay while the panel hides", async () => {
	const { page, project, errors, close } = await launch();
	writeFileSync(join(project, "notes.md"), "# Notes\n");
	await startSession(page, "hello");
	await expect(transcript(page).getByText("Echo: hello")).toBeVisible();
	await openPane(page, "Terminal");
	await openPane(page, "Browser");
	await openPane(page, "Files");
	const tree = pane(page, "Files").getByRole("list", { name: "Files in the folder" });
	// A file opens in a tab of its own, named after it; the tree keeps its tab.
	await tree.getByRole("button", { name: "hello.txt", exact: true }).click();
	await expect(selected(page)).toHaveText("hello.txt");
	await expect(selected(page)).toHaveAttribute("title", "hello.txt");
	await expect(pane(page, "File").getByText("hello from the file")).toBeVisible();
	await openPane(page, "Terminal");
	await openPane(page, "Changes");
	await openPane(page, "Browser");
	await tab(page, "Files").click();
	await tree.getByRole("button", { name: "notes.md", exact: true }).click();
	await expect(pane(page, "File").getByText("# Notes")).toBeVisible();
	const order = [/^\S+ 1$/, "New tab", "Files", "hello.txt", /^\S+ 2$/, "Changes", "New tab", "notes.md"];
	await expect(strip(page).getByRole("tab")).toHaveText(order);
	// Opening a file that is open shows its tab; the strip stays as it is.
	await tab(page, "Files").click();
	await tree.getByRole("button", { name: "hello.txt", exact: true }).click();
	await expect(selected(page)).toHaveText("hello.txt");
	await expect(strip(page).getByRole("tab")).toHaveText(order);
	// Every tab has an icon; the one shown has its close button, another one while it is pointed at.
	await expect(strip(page).locator(".ptab svg[aria-hidden]").first()).toBeVisible();
	await expect(panel(page).getByRole("button", { name: "Close hello.txt" })).toBeVisible();
	await expect(panel(page).getByRole("button", { name: "Close notes.md" })).toBeHidden();
	await tab(page, "notes.md").hover();
	await expect(panel(page).getByRole("button", { name: "Close notes.md" })).toBeVisible();

	// Each tab shows its own body, with the row under the strip that belongs to it.
	await tab(page, /^\S+ 1$/).click();
	await expect(pane(page, "Terminal").getByRole("region", { name: /^Terminal \S+ 1$/ })).toBeVisible();
	await tab(page, /^\S+ 2$/).click();
	await expect(pane(page, "Terminal").getByRole("region", { name: /^Terminal \S+ 2$/ })).toBeVisible();
	await tab(page, "New tab").first().click();
	await expect(pane(page, "Browser").getByRole("textbox", { name: "Address" })).toBeVisible();
	await tab(page, "New tab").last().click();
	await expect(strip(page).getByRole("tab").nth(6)).toHaveAttribute("aria-selected", "true");
	await tab(page, "Changes").click();
	await expect(pane(page, "Changes")).toBeVisible();
	await tab(page, "notes.md").click();
	await expect(pane(page, "File").getByText("# Notes")).toBeVisible();
	await expect(pane(page, "File").getByRole("button", { name: "@ Mention" })).toBeVisible();
	await tab(page, "Files").click();
	await expect(pane(page, "Files").getByRole("button", { name: "Refresh" })).toBeVisible();
	await expect(pane(page, "Files").locator(".files-path")).toHaveAttribute("title", /project$/);

	// Panel hides the panel and shows it again as it was.
	const toggle = titleButton(page, "Panel");
	await toggle.click();
	await expect(panel(page)).toBeHidden();
	await expect(toggle).toHaveAttribute("aria-pressed", "false");
	await toggle.click();
	await expect(strip(page).getByRole("tab")).toHaveText(order);
	await expect(selected(page)).toHaveText("Files");

	// Closing the tab on screen shows the one after it, or the one before at the end; another tab closes behind it.
	await tab(page, "hello.txt").click();
	await panel(page).getByRole("button", { name: "Close hello.txt" }).click();
	await expect(selected(page)).toHaveText(/^\S+ 2$/);
	await tab(page, "notes.md").click();
	await panel(page).getByRole("button", { name: "Close notes.md" }).click();
	await expect(strip(page).getByRole("tab").last()).toHaveAttribute("aria-selected", "true");
	await expect(selected(page)).toHaveText("New tab");
	await tab(page, /^\S+ 1$/).hover();
	await panel(page)
		.getByRole("button", { name: /^Close \S+ 1$/ })
		.click();
	await expect(selected(page)).toHaveText("New tab");
	await expect(strip(page).getByRole("tab")).toHaveText(["New tab", "Files", /^\S+ 2$/, "Changes", "New tab"]);
	// Off the strip, so only the tab shown has its close button.
	await transcript(page).hover();
	await panel(page).getByRole("button", { name: "Close New tab" }).click();
	await expect(selected(page)).toHaveText("Changes");
	await panel(page).getByRole("button", { name: "Close Changes" }).click();
	await expect(selected(page)).toHaveText(/^\S+ 2$/);
	await panel(page)
		.getByRole("button", { name: /^Close \S+ 2$/ })
		.click();
	await expect(selected(page)).toHaveText("Files");
	await panel(page).getByRole("button", { name: "Close Files" }).click();
	await expect(selected(page)).toHaveText("New tab");
	// The last tab takes the panel with it.
	await panel(page).getByRole("button", { name: "Close New tab" }).click();
	await expect(panel(page)).toBeHidden();
	await expect(toggle).toHaveAttribute("aria-pressed", "false");
	expect(errors).toEqual([]);
	await close();
});

test("＋ lists every kind of tab, one entry each, aligned and without shortcut hints", async () => {
	const { page, errors, close } = await launch();
	await startSession(page, "hello");
	await expect(transcript(page).getByText("Echo: hello")).toBeVisible();
	await openPane(page, "Files");
	await panel(page).getByRole("button", { name: "Open a tab" }).click();
	const menu = page.getByRole("menu", { name: "Open a tab" });
	// One Terminal entry (PowerShell on Windows), and no entry is a check item: a check column would indent it.
	await expect(menu.getByRole("menuitem")).toHaveText([
		"Terminal",
		"Browser",
		"Files",
		"Changes",
		"Side task",
		"Design",
	]);
	await expect(menu.getByRole("menuitemcheckbox")).toHaveCount(0);
	await expect(menu.getByText("Plan")).toHaveCount(0);
	await expect(menu.getByText("Monitor")).toHaveCount(0);
	const lefts = await menu
		.getByRole("menuitem")
		.locator("svg")
		.evaluateAll((icons) => icons.map((icon) => Math.round(icon.getBoundingClientRect().left)));
	expect(new Set(lefts).size).toBe(1);
	await menu.getByRole("menuitem", { name: /^Side task/ }).click();
	await expect(selected(page)).toHaveText("Side task");
	await addPane(page, /^Changes/);
	await expect(selected(page)).toHaveText("Changes");
	await addPane(page, /^Files/);
	await expect(selected(page)).toHaveText("Files");
	await addTab(page, /^Browser/);
	await expect(selected(page)).toHaveText("New tab");
	await addTab(page, "Terminal");
	await expect(selected(page)).toHaveText(/^\S+ 1$/);
	// The shell took the keyboard: typing goes to it.
	await expect(pane(page, "Terminal").locator(".xterm-helper-textarea")).toBeFocused();
	await expect(strip(page).getByRole("tab")).toHaveCount(5);
	expect(errors).toEqual([]);
	await close();
});

test("opens at half of the session's area, keeps the width it is dragged to, maximizes over the conversation and pops out", async () => {
	const { app, page, errors, close } = await launch();
	await startSession(page, "hello");
	await expect(transcript(page).getByText("Echo: hello")).toBeVisible();
	await openPane(page, "Files");
	await openPane(page, "Side task");
	const body = page.locator(".session-body");
	const half = Math.round((await width(body)) / 2);
	expect(Math.abs((await width(panel(page))) - half)).toBeLessThanOrEqual(1);

	// One width for the panel, whatever tab shows: drag its edge wider, switch tabs, it stays.
	const edge = panel(page).getByRole("separator", { name: "Resize the panel" });
	const before = await width(panel(page));
	const box = await edge.boundingBox();
	if (!box) throw new Error("No edge.");
	await page.mouse.move(box.x + box.width / 2, box.y + 200);
	await page.mouse.down();
	await page.mouse.move(box.x + box.width / 2 - 120, box.y + 200, { steps: 6 });
	await page.mouse.up();
	await expect.poll(() => width(panel(page))).toBe(before + 120);
	await tab(page, "Files").click();
	await expect.poll(() => width(panel(page))).toBe(before + 120);
	// The edge moves with the arrow keys too.
	await edge.focus();
	await page.keyboard.press("ArrowRight");
	await expect.poll(() => width(panel(page))).toBe(before + 104);

	// Maximize lets the panel cover the conversation; Restore brings it back at its width.
	await panel(page).getByRole("button", { name: "Maximize the panel" }).click();
	await expect(transcript(page)).toBeHidden();
	await expect(page.getByRole("textbox", { name: "Message" })).toBeHidden();
	await expect.poll(() => width(panel(page))).toBe(await width(body));
	await expect(edge).toBeHidden();
	await expect(tab(page, "Files")).toHaveAttribute("aria-selected", "true");
	await panel(page).getByRole("button", { name: "Restore the panel" }).click();
	await expect(transcript(page)).toBeVisible();
	await expect.poll(() => width(panel(page))).toBe(before + 104);
	// Hiding a maximized panel gives the conversation back.
	await panel(page).getByRole("button", { name: "Maximize the panel" }).click();
	await titleButton(page, "Panel").click();
	await expect(transcript(page)).toBeVisible();
	await titleButton(page, "Panel").click();

	// Pop-out moves the panel, with its strip, into a window of its own; closing that window puts it back.
	const toggle = titleButton(page, "Panel");
	const [popped] = await Promise.all([
		app.waitForEvent("window"),
		panel(page).getByRole("button", { name: "Open the panel in a new window" }).click(),
	]);
	await expect(popped.getByRole("tab")).toHaveText(["Files", "Side task"]);
	await expect(popped).toHaveTitle(/^Files · /);
	await expect(popped.getByRole("button", { name: "Maximize the panel" })).toHaveCount(0);
	await expect(panel(page)).toBeHidden();
	await expect(toggle).toHaveAttribute("aria-pressed", "true");
	// The two stay in step: a tab opened in the popped-out panel is the session's.
	await popped.getByRole("button", { name: "Open a tab" }).click();
	await popped.getByRole("menuitem", { name: /^Changes/ }).click();
	await expect(popped.getByRole("tab", { name: "Changes" })).toHaveAttribute("aria-selected", "true");
	await popped.getByRole("tab", { name: "Side task" }).click();
	await expect(popped).toHaveTitle(/^Side task · /);
	await popped.close();
	await expect(strip(page).getByRole("tab")).toHaveText(["Files", "Side task", "Changes"]);
	await expect(selected(page)).toHaveText("Side task");
	// Panel hides a popped-out panel's window too.
	const [again] = await Promise.all([
		app.waitForEvent("window"),
		panel(page).getByRole("button", { name: "Open the panel in a new window" }).click(),
	]);
	await toggle.click();
	await expect.poll(() => again.isClosed()).toBe(true);
	await expect(panel(page)).toBeHidden();
	await expect(toggle).toHaveAttribute("aria-pressed", "false");
	expect(errors).toEqual([]);
	await close();
});

test("Diffra opens a tab with show_pane: a dot until the user looks, behind the tab on screen", async () => {
	const { page, errors, close } = await launch();
	await startSession(page, "hello");
	await expect(transcript(page).getByText("Echo: hello")).toBeVisible();
	await openPane(page, "Files");
	await send(page, "show changes");
	await expect(
		transcript(page).getByText("Tool result: The changes pane is open in the user's side panel."),
	).toBeVisible();
	await expect(tab(page, "Files")).toHaveAttribute("aria-selected", "true");
	await expect(tab(page, /^Changes/)).toHaveAttribute("aria-selected", "false");
	await expect(tab(page, /^Changes/).getByRole("img", { name: "Opened by Diffra" })).toBeVisible();
	await transcript(page).getByRole("button", { name: "Used 1 other tool" }).click();
	await expect(transcript(page).getByRole("button", { name: /^Show pane/ })).toBeVisible();
	await tab(page, /^Changes/).click();
	await expect(tab(page, /^Changes/).getByRole("img", { name: "Opened by Diffra" })).toBeHidden();

	// A page Diffra's show_pane opens while the user reads Changes waits in the strip too; a hidden panel shows
	// Diffra's tab, still with its dot until the window has it on screen.
	await send(page, "show browser");
	await expect(tab(page, /^New tab/).getByRole("img", { name: "Opened by Diffra" })).toBeVisible();
	await expect(tab(page, /^Changes/)).toHaveAttribute("aria-selected", "true");
	await tab(page, /^New tab/).click();
	await expect(tab(page, /^New tab/).getByRole("img", { name: "Opened by Diffra" })).toBeHidden();
	// The session has no plan pane to show.
	await send(page, "show plan");
	await expect(
		transcript(page)
			.getByText(/^The tool failed: /)
			.last(),
	).toBeVisible();
	await expect(strip(page).getByRole("tab")).toHaveCount(3);
	expect(errors).toEqual([]);
	await close();
});

test("opens a subagent in its view from its row and from the overview card, and goes back to the session", async () => {
	const { page, errors, close } = await launch();
	await startSession(page, "delegate read hello.txt");
	await expect(transcript(page).getByText("Tool result: The file says: hello from the file")).toBeVisible();
	await transcript(page).getByRole("button", { name: "Open subagent Explore · read hello.txt" }).click();
	const title = page.getByRole("heading", { name: "Explore · read hello.txt" });
	await expect(title).toBeVisible();
	const view = page.getByRole("log", { name: "Subagent transcript" });
	await expect(view.getByText("Task from the parent session")).toBeVisible();
	await view.getByRole("button", { name: "Read 1 file" }).click();
	await expect(view.getByRole("button", { name: /^Read\s*hello\.txt/ })).toBeVisible();
	await expect(view.getByText("The file says: hello from the file")).toBeVisible();
	await expect(view.getByText(/^Read only: you can't message it/)).toBeVisible();
	await page.getByRole("button", { name: "Back to the session" }).click();
	await expect(title).toBeHidden();
	await expect(transcript(page)).toBeVisible();

	// A subagent that finished is no longer in the overview card's Background.
	await openOverview(page);
	const background = overview(page).getByRole("region", { name: "Background" });
	await expect(background.getByRole("button", { name: /^Open Explore/ })).toHaveCount(0);

	// One at work in the background is: its row opens its view, where it can be stopped.
	await send(page, "delegate-bg slow");
	await background.getByRole("button", { name: "Open Explore · slow" }).click();
	await expect(page.getByRole("heading", { name: "Explore · slow" })).toBeVisible();
	await expect(page.locator(".titlebar").getByText("running in the background")).toBeVisible();
	await page.getByRole("button", { name: "Stop", exact: true }).click();
	await expect(page.locator(".titlebar").getByText("cancelled", { exact: true })).toBeVisible({ timeout: 10_000 });
	await expect(page.getByRole("button", { name: "Stop", exact: true })).toBeHidden();
	await page.getByRole("button", { name: "Back", exact: true }).click();
	await expect(background.getByRole("button", { name: /^Open Explore/ })).toHaveCount(0);
	expect(errors).toEqual([]);
	await close();
});

test("stopping a background subagent removes it from Overview while the main answer streams", async () => {
	const { page, errors, close } = await launch();
	try {
		await startSession(page, "delegate-bg slow slowly");
		await openOverview(page);
		const card = overview(page);
		const agent = card.getByRole("button", { name: "Open Explore · slow slowly" });
		const stop = card.getByRole("button", { name: "Stop Explore · slow slowly" });
		const mainStop = page.locator(".composer").getByRole("button", { name: "Stop", exact: true });
		await expect(agent).toBeVisible();
		await expect(transcript(page).getByText(/Line 1 of a slow answer/)).toBeVisible();
		await stop.click();
		await expect(agent).toBeHidden();
		await expect(stop).toBeHidden();
		await expect(mainStop).toBeVisible();
		await expect(transcript(page).getByText("cancelled", { exact: true })).toBeVisible();
		await expect(transcript(page).getByText(/Line 60 of a slow answer/)).toHaveCount(0);
		await expect(transcript(page).getByText("Subagent “slow slowly” was cancelled.")).toHaveCount(1);
		expect(errors).toEqual([]);
	} finally {
		await close();
	}
});

test("asks a side task a question, sends its answer to the main chat, and Clear forgets it", async () => {
	const { page, errors, close } = await launch();
	await startSession(page, "hello");
	await expect(transcript(page).getByText("Echo: hello")).toBeVisible();
	await openPane(page, "Side task");
	const side = pane(page, "Side task");
	await expect(side.getByText("faux-1")).toBeVisible();
	await side.getByRole("textbox", { name: "Side task message" }).fill("What does --force-with-lease protect against?");
	await side.getByRole("button", { name: "Send" }).click();
	const answers = side.getByRole("log", { name: "Side task" });
	await expect(answers.getByText("Echo: What does --force-with-lease protect against?")).toBeVisible();
	// The session never heard the question.
	await expect(transcript(page).getByText(/force-with-lease/)).toHaveCount(0);
	await answers.getByRole("button", { name: "Send to the main chat" }).click();
	await expect(transcript(page).getByText(/^From a side question: What does --force-with-lease/)).toBeVisible();
	await side.getByRole("button", { name: "Clear" }).click();
	await expect(answers.getByText(/force-with-lease/)).toHaveCount(0);
	expect(errors).toEqual([]);
	await close();
});
