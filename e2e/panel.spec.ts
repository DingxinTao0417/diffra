// The right panel end to end: its frame (open, switch, close, resize with a width per pane, pop-out into a
// window and back, Panel in the title bar), a pane Diffra opens with its dot, Monitor with a background
// command, an extension's status and widget, a subagent opened in its view, the Plan pane and a side task.
// The Terminal pane has a spec of its own (terminal.spec.ts).
import { join } from "node:path";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { launch, openedPaths, send, startSession, transcript } from "./helpers.ts";

const panel = (page: Page) => page.getByRole("region", { name: "Side panel" });
const tab = (page: Page, name: string) => panel(page).getByRole("tab", { name });
const pane = (page: Page, name: string) => panel(page).getByRole("tabpanel", { name });
const addPane = async (page: Page, name: string) => {
	await panel(page).getByRole("button", { name: "Open a pane" }).click();
	await page.getByRole("menu", { name: "Open a pane" }).getByRole("menuitemcheckbox", { name }).click();
};
const width = (locator: Locator) => locator.evaluate((element) => Math.round(element.getBoundingClientRect().width));

test("opens, switches, closes, resizes and pops out the panel, and Panel hides it", async () => {
	const { app, page, errors, close } = await launch();
	await startSession(page, "hello");
	await expect(transcript(page).getByText("Echo: hello")).toBeVisible();
	// A session's panel starts with Monitor.
	await expect(tab(page, "Monitor")).toHaveAttribute("aria-selected", "true");
	await expect(pane(page, "Monitor").getByText("Context & cost")).toBeVisible();

	// ＋ lists every pane with its shortcut: the open ones checked, the ones later versions build disabled.
	await panel(page).getByRole("button", { name: "Open a pane" }).click();
	const menu = page.getByRole("menu", { name: "Open a pane" });
	await expect(menu.getByRole("menuitemcheckbox", { name: "Monitor" })).toHaveAttribute("aria-checked", "true");
	await expect(menu.getByRole("menuitemcheckbox", { name: /Changes/ })).toBeEnabled();
	await expect(menu.getByRole("menuitemcheckbox", { name: /Changes/ })).toContainText(
		process.platform === "darwin" ? "⌘ Shift D" : "Ctrl Shift D",
	);
	await expect(menu.getByRole("menuitemcheckbox", { name: /Terminal/ })).toContainText(
		process.platform === "darwin" ? "⌘ `" : "Ctrl `",
	);
	await expect(menu.getByRole("menuitemcheckbox", { name: /Browser/ })).toContainText(
		process.platform === "darwin" ? "⌘ Shift B" : "Ctrl Shift B",
	);
	await expect(menu.getByRole("menuitemcheckbox", { name: /Files/ })).toContainText(
		process.platform === "darwin" ? "⌘ Shift E" : "Ctrl Shift E",
	);
	await expect(menu.getByRole("menuitemcheckbox", { name: /Plan/ })).toContainText("no plan yet");
	await menu.getByRole("menuitemcheckbox", { name: "Side task" }).click();
	await expect(tab(page, "Side task")).toHaveAttribute("aria-selected", "true");
	await addPane(page, "Plan no plan yet");
	await expect(pane(page, "Plan").getByText(/^No plan yet/)).toBeVisible();

	// Each pane keeps its own width: drag Plan's edge wider, Monitor keeps its own, Plan comes back as dragged.
	const edge = panel(page).getByRole("separator", { name: "Resize the panel" });
	const before = await width(panel(page));
	const box = await edge.boundingBox();
	if (!box) throw new Error("No edge.");
	await page.mouse.move(box.x + box.width / 2, box.y + 200);
	await page.mouse.down();
	await page.mouse.move(box.x + box.width / 2 - 120, box.y + 200, { steps: 6 });
	await page.mouse.up();
	await expect.poll(() => width(panel(page))).toBe(before + 120);
	await tab(page, "Monitor").click();
	const monitor = await width(panel(page));
	expect(monitor).not.toBe(before + 120);
	await tab(page, "Plan").click();
	await expect.poll(() => width(panel(page))).toBe(before + 120);
	// The edge moves with the arrow keys too.
	await edge.focus();
	await page.keyboard.press("ArrowRight");
	await expect.poll(() => width(panel(page))).toBe(before + 104);

	// Closing the pane on screen shows the next one; the last one takes the panel with it.
	await panel(page).getByRole("button", { name: "Close Plan" }).click();
	await expect(tab(page, "Plan")).toHaveCount(0);
	await expect(tab(page, "Side task")).toHaveAttribute("aria-selected", "true");
	await panel(page).getByRole("button", { name: "Close Side task" }).click();
	await panel(page).getByRole("button", { name: "Close Monitor" }).click();
	await expect(panel(page)).toBeHidden();
	await expect(page.getByRole("button", { name: "Panel", exact: true })).toHaveAttribute("aria-pressed", "false");
	await page.getByRole("button", { name: "Panel", exact: true }).click();
	await expect(tab(page, "Monitor")).toHaveAttribute("aria-selected", "true");

	// ⧉ moves the panel into a window of its own; closing that window puts it back.
	const [popped] = await Promise.all([
		app.waitForEvent("window"),
		panel(page).getByRole("button", { name: "Open the panel in a new window" }).click(),
	]);
	await expect(popped.getByRole("tab", { name: "Monitor" })).toBeVisible();
	await expect(panel(page)).toBeHidden();
	await expect(page.getByRole("button", { name: "Panel", exact: true })).toHaveAttribute("aria-pressed", "true");
	// The two stay in step: a pane opened in the popped-out panel is the session's.
	await popped.getByRole("button", { name: "Open a pane" }).click();
	await popped.getByRole("menuitemcheckbox", { name: "Side task" }).click();
	await expect(popped.getByRole("tab", { name: "Side task" })).toHaveAttribute("aria-selected", "true");
	await popped.close();
	await expect(tab(page, "Side task")).toHaveAttribute("aria-selected", "true");
	await page.getByRole("button", { name: "Panel", exact: true }).click();
	await expect(panel(page)).toBeHidden();
	expect(errors).toEqual([]);
	await close();
});

test("Diffra opens a pane with show_pane: a dot until the user looks, behind the pane on screen", async () => {
	const { page, errors, close } = await launch();
	await startSession(page, "show plan");
	await expect(
		transcript(page).getByText("Tool result: The plan pane is open in the user's side panel."),
	).toBeVisible();
	await expect(tab(page, "Monitor")).toHaveAttribute("aria-selected", "true");
	await expect(tab(page, "Plan")).toHaveAttribute("aria-selected", "false");
	await expect(tab(page, "Plan").getByRole("img", { name: "Opened by Diffra" })).toBeVisible();
	await transcript(page).getByRole("button", { name: "Ran 1 tool" }).click();
	await expect(transcript(page).getByRole("button", { name: /^Show pane/ })).toBeVisible();
	await tab(page, "Plan").click();
	await expect(tab(page, "Plan").getByRole("img", { name: "Opened by Diffra" })).toBeHidden();
	expect(errors).toEqual([]);
	await close();
});

test("Monitor follows a background command (Stop), an extension's status and widget, and context and cost", async () => {
	const { page, errors, close } = await launch();
	await startSession(page, "bg while true; do echo tick; sleep 0.3; done");
	const monitor = pane(page, "Monitor");
	const commands = monitor.getByRole("region", { name: "Background commands" });
	await expect(commands.getByText("$ while true; do echo tick; sleep 0.3; done")).toBeVisible();
	// Output opens the command's tab in the Terminal pane (terminal.spec.ts).
	await expect(commands.getByRole("button", { name: /^Output of while true/ })).toBeVisible();
	await commands.getByRole("button", { name: /^Stop while true/ }).click();
	await expect(commands.getByText("stopped")).toBeVisible();
	await expect(commands.getByRole("button", { name: /^Stop while true/ })).toBeHidden();

	await send(page, "/e2e-status");
	const extensions = monitor.getByRole("region", { name: "Extensions" });
	await expect(extensions.getByText("deploy: staging is up")).toBeVisible();
	await expect(extensions.getByText(/Checks\s+✓ lint\s+○ e2e/)).toBeVisible();

	const context = monitor.getByRole("region", { name: "Context & cost" });
	await expect(context.getByText(/^\d+% of 128k$/)).toBeVisible();
	await expect(context.getByText(/^Auto-compact at \d+k$/)).toBeVisible();
	await expect(monitor.getByRole("region", { name: "Environment" }).getByText("Local")).toBeVisible();
	expect(errors).toEqual([]);
	await close();
});

test("opens a subagent in its view from its row and from Monitor, and goes back to the session", async () => {
	const { page, errors, close } = await launch();
	await startSession(page, "delegate read hello.txt");
	await expect(transcript(page).getByText("Tool result: The file says: hello from the file")).toBeVisible();
	await transcript(page).getByRole("button", { name: "Open subagent Explore · read hello.txt" }).click();
	const title = page.getByRole("heading", { name: "Explore · read hello.txt" });
	await expect(title).toBeVisible();
	const view = page.getByRole("log", { name: "Subagent transcript" });
	await expect(view.getByText("Task from the parent session")).toBeVisible();
	await view.getByRole("button", { name: "Ran 1 tool" }).click();
	await expect(view.getByRole("button", { name: /^Read\s*hello\.txt/ })).toBeVisible();
	await expect(view.getByText("The file says: hello from the file")).toBeVisible();
	await expect(view.getByText(/^Read only: you can't message it/)).toBeVisible();
	await page.getByRole("button", { name: "Back to the session" }).click();
	await expect(title).toBeHidden();
	await expect(transcript(page)).toBeVisible();

	await pane(page, "Monitor").getByRole("button", { name: "Open Explore · read hello.txt" }).click();
	await expect(title).toBeVisible();
	await page.getByRole("button", { name: "Back", exact: true }).click();
	await expect(transcript(page)).toBeVisible();

	// A subagent in the background can be stopped from its view.
	await send(page, "delegate-bg slow");
	await transcript(page).getByRole("button", { name: "Open subagent Explore · slow" }).click();
	await expect(page.getByRole("heading", { name: "Explore · slow" })).toBeVisible();
	await expect(page.locator(".titlebar").getByText("running in the background")).toBeVisible();
	await page.getByRole("button", { name: "Stop", exact: true }).click();
	await expect(page.locator(".titlebar").getByText("cancelled", { exact: true })).toBeVisible({ timeout: 10_000 });
	await expect(page.getByRole("button", { name: "Stop", exact: true })).toBeHidden();
	expect(errors).toEqual([]);
	await close();
});

test("shows the plan in the Plan pane, with its steps, approval and file", async () => {
	const { app, page, project, errors, close } = await launch({ settings: { approvalMode: "default" } });
	await startSession(page, "hello");
	await expect(transcript(page).getByText("Echo: hello")).toBeVisible();
	await page.getByRole("textbox", { name: "Message" }).press("Shift+Tab");
	await send(page, "plan Desktop shell");
	const card = transcript(page).getByRole("region", { name: "Plan: Desktop shell" });
	await expect(card.getByText("waiting for approval")).toBeVisible();
	await card.getByRole("button", { name: "Open" }).click();
	const plan = pane(page, "Plan");
	await expect(plan.getByText("Desktop shell", { exact: true })).toBeVisible();
	await expect(plan.getByText("waiting for approval")).toBeVisible();
	await expect(plan.getByText(".diffra/plans/desktop-shell.md")).toBeVisible();
	await expect(plan.getByRole("region", { name: "Steps" }).locator(".mon-i")).toHaveCount(5);
	await expect(plan.getByText("While planning")).toBeVisible();
	await plan.getByRole("button", { name: "Edit file" }).click();
	await expect.poll(() => openedPaths(app)).toEqual([join(project, ".diffra", "plans", "desktop-shell.md")]);
	await page.getByRole("region", { name: "Implement this plan?" }).getByRole("button", { name: "Implement" }).click();
	await expect(plan.getByText("approved · Ask")).toBeVisible();
	await expect(plan.getByText("While planning")).toBeHidden();
	// Monitor names the plan and opens it.
	await tab(page, "Monitor").click();
	await pane(page, "Monitor")
		.getByRole("button", { name: /Desktop shell/ })
		.click();
	await expect(tab(page, "Plan")).toHaveAttribute("aria-selected", "true");
	expect(errors).toEqual([]);
	await close();
});

test("asks a side task a question, sends its answer to the main chat, and Clear forgets it", async () => {
	const { page, errors, close } = await launch();
	await startSession(page, "hello");
	await expect(transcript(page).getByText("Echo: hello")).toBeVisible();
	await addPane(page, "Side task");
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
