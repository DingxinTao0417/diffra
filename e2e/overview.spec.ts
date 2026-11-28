// The session overview card end to end: its button in the title bar and Esc, what a session that just started
// shows, and each section on the faux model: Progress (a plan's steps, a task list's marks), Goal, Outputs (a changed
// file opens its diff), Sources (a file read opens in a tab, ＋ starts a mention), Background (a running command
// with Stop, an extension's status under Environment), Context & cost with Compact now. The panel's menu has no
// Monitor and no Plan, and a state file from a version that had them still loads. Loops made from the card are in
// tools.spec.ts.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Locator, type Page, test } from "@playwright/test";
import {
	git,
	launch,
	openOverview,
	openPane,
	overview,
	send,
	sidebar,
	startSession,
	titleButton,
	transcript,
} from "./helpers.ts";

const section = (page: Page, name: string) => overview(page).getByRole("region", { name, exact: true });
const button = (page: Page) => page.getByRole("button", { name: "Overview", exact: true });
const panel = (page: Page) => page.getByRole("region", { name: "Side panel" });
const tab = (page: Page, name: string) => panel(page).getByRole("tab", { name });
const width = (locator: Locator) => locator.evaluate((element) => Math.round(element.getBoundingClientRect().width));

test("opens and closes from its button and with Esc, floats over the transcript, and comes back as it was left", async () => {
	const first = await launch();
	const { page } = first;
	await startSession(page, "hello");
	await expect(transcript(page).getByText("Echo: hello")).toBeVisible();
	// Closed until the user opens it; a session opens with no pane either.
	await expect(overview(page)).toBeHidden();
	await expect(button(page)).toHaveAttribute("aria-pressed", "false");
	await expect(panel(page)).toBeHidden();
	const before = await width(transcript(page));

	await button(page).click();
	await expect(overview(page)).toBeVisible();
	await expect(button(page)).toHaveAttribute("aria-pressed", "true");
	// It floats: the transcript keeps its width.
	expect(await width(transcript(page))).toBe(before);
	// A session that just started: no progress, and the sections that always show say so.
	await expect(section(page, "Progress")).toHaveCount(0);
	await expect(section(page, "Goal")).toContainText("No goal set");
	await expect(section(page, "Outputs")).toContainText("No changes yet");
	await expect(section(page, "Sources")).toContainText("Nothing read yet");
	await expect(section(page, "Background").getByRole("button", { name: "New loop…" })).toBeVisible();
	await expect(section(page, "Environment")).toContainText("project");
	await expect(section(page, "Environment")).toContainText("Local");
	await expect(section(page, "Environment")).toContainText("Full access");
	await expect(section(page, "Context & cost")).toContainText(/128k · \d+%/);

	// Esc closes it while it has the focus, which it takes when it opens; the button gets the focus back.
	await expect(overview(page)).toBeFocused();
	await page.keyboard.press("Escape");
	await expect(overview(page)).toBeHidden();
	await expect(button(page)).toBeFocused();
	await expect(button(page)).toHaveAttribute("aria-pressed", "false");
	// It stays open while the user works: a message sent, Esc in the message box.
	await button(page).click();
	await send(page, "more");
	await expect(transcript(page).getByText("Echo: more")).toBeVisible();
	await page.getByRole("textbox", { name: "Message" }).press("Escape");
	await expect(overview(page)).toBeVisible();
	await button(page).click();
	await expect(overview(page)).toBeHidden();
	await button(page).click();
	expect(first.errors).toEqual([]);
	await first.quit();

	// The next run shows it as it was left: open.
	const again = await launch({ dir: first.dir });
	await sidebar(again.page).getByRole("button", { name: "hello" }).click();
	await expect(transcript(again.page).getByText("Echo: more")).toBeVisible();
	await expect(overview(again.page)).toBeVisible();
	expect(again.errors).toEqual([]);
	await again.close();
});

test("Progress lists a plan's steps, then the task list with a mark each; See all lists the rest in place", async () => {
	const { page, errors, close } = await launch({ settings: { approvalMode: "default" } });
	await startSession(page, "hello");
	await expect(transcript(page).getByText("Echo: hello")).toBeVisible();
	await openOverview(page);
	await page.getByRole("textbox", { name: "Message" }).press("Shift+Tab");
	await send(page, "plan Desktop shell");
	const progress = section(page, "Progress");
	// Four of the plan's five steps, all still to do, and See all for the rest.
	await expect(progress.getByRole("img", { name: "To do" })).toHaveCount(4);
	await expect(progress).toContainText("Main process owns one runtime per open session");
	await expect(progress).not.toContainText("Reconnect a window to a running session");
	await expect(section(page, "Environment")).toContainText("Plan");
	await progress.getByRole("button", { name: "See all" }).click();
	await expect(progress.getByRole("img", { name: "To do" })).toHaveCount(5);
	await expect(progress).toContainText("Reconnect a window to a running session");
	await expect(progress.getByRole("button", { name: "See all" })).toHaveCount(0);
	// Show less folds the list back to its first rows.
	await progress.getByRole("button", { name: "Show less" }).click();
	await expect(progress.getByRole("img", { name: "To do" })).toHaveCount(4);
	await expect(progress.getByRole("button", { name: "See all" })).toBeVisible();
	// No pane opens for it.
	await expect(panel(page)).toBeHidden();
	expect(errors).toEqual([]);
	await close();
});

test("Progress shows the agent's task list, Sources what it read: a file opens in a tab, ＋ starts a mention", async () => {
	const { page, errors, close } = await launch();
	await startSession(page, "steps");
	await expect(transcript(page).getByText("Steps done.")).toBeVisible();
	await openOverview(page);
	const progress = section(page, "Progress");
	await expect(progress.getByRole("img")).toHaveCount(3);
	await expect(progress.locator(".ov-row").nth(0)).toContainText("Map the steps");
	await expect(progress.locator(".ov-row").nth(0).getByRole("img", { name: "Done" })).toBeVisible();
	await expect(progress.locator(".ov-row").nth(1).getByRole("img", { name: "In progress" })).toBeVisible();
	await expect(progress.locator(".ov-row").nth(2).getByRole("img", { name: "To do" })).toBeVisible();
	// Three tasks need no See all.
	await expect(progress.getByRole("button", { name: "See all" })).toHaveCount(0);

	// The file the steps read is a source; read again, it is still listed once.
	const sources = section(page, "Sources");
	await expect(sources.getByRole("button", { name: "Open hello.txt" })).toHaveCount(1);
	await send(page, "read hello.txt");
	await expect(transcript(page).getByText("The file says: hello from the file")).toBeVisible();
	await expect(sources.getByRole("button", { name: "Open hello.txt" })).toHaveCount(1);
	// A file that could not be read is none.
	await send(page, "read missing.txt");
	await expect(transcript(page).getByText(/^The file says: /)).toHaveCount(2);
	await expect(sources).not.toContainText("missing.txt");
	await sources.getByRole("button", { name: "Open hello.txt" }).click();
	await expect(tab(page, "hello.txt")).toHaveAttribute("aria-selected", "true");
	await expect(panel(page).getByRole("tabpanel", { name: "File", exact: true }).locator(".fview")).toContainText(
		"hello from the file",
	);

	// ＋ puts an @ into the message box, where the list of files opens.
	// The card needs the conversation's room, which the panel has while it shows.
	await titleButton(page, "Panel").click();
	await sources.getByRole("button", { name: "Mention a file" }).click();
	const box = page.getByRole("textbox", { name: "Message" });
	await expect(box).toHaveValue("@");
	await expect(box).toBeFocused();
	await expect(
		page.getByRole("listbox", { name: "Suggestions" }).getByRole("option", { name: /hello\.txt/ }),
	).toBeVisible();
	expect(errors).toEqual([]);
	await close();
});

test("Goal sets a goal from ＋, shows where it stands and opens it", async () => {
	const { page, errors, close } = await launch();
	await startSession(page, "hello");
	await expect(transcript(page).getByText("Echo: hello")).toBeVisible();
	await openOverview(page);
	const goal = section(page, "Goal");
	await goal.getByRole("button", { name: "Set a goal" }).click();
	const dialog = page.getByRole("dialog", { name: "Set a goal" });
	await dialog.getByRole("textbox", { name: "Objective" }).fill("Keep the folder listed");
	await dialog.getByRole("button", { name: "Start" }).click();
	await expect(goal).toContainText("Keep the folder listed");
	await expect(goal).toContainText(/Active · /);
	// Esc in the dialog the card opened closes the dialog, not the card.
	await goal.getByRole("button", { name: "Open the goal" }).click();
	const edit = page.getByRole("dialog", { name: "Edit the goal" });
	await expect(edit.getByRole("textbox", { name: "Objective" })).toHaveValue("Keep the folder listed");
	await page.keyboard.press("Escape");
	await expect(edit).toBeHidden();
	await expect(overview(page)).toBeVisible();
	await page.locator(".goalbar").getByRole("button", { name: "Pause" }).click();
	await expect(goal).toContainText(/Paused · /, { timeout: 15_000 });
	await page.locator(".goalbar").getByRole("button", { name: "Clear" }).click();
	await expect(goal).toContainText("No goal set");
	expect(errors).toEqual([]);
	await close();
});

test("Outputs lists the files the session changed with their lines; a row opens the file's comparison in the editor", async () => {
	const { page, errors, close, dir, project } = await launch();
	mkdirSync(join(project, "src"));
	writeFileSync(join(project, "src", "todo.js"), "export const LIMIT = 10;\nexport const NAME = 'todo';\n");
	git(dir, project, "init", "-q", "-b", "main");
	git(dir, project, "add", ".");
	git(dir, project, "commit", "-q", "-m", "init");
	await startSession(page, "edit src/todo.js LIMIT MAX_ITEMS");
	await expect(transcript(page).getByText(/^Tool result/)).toBeVisible();
	await openOverview(page);
	const outputs = section(page, "Outputs");
	await expect(outputs.locator(".ov-row")).toHaveText(/src\/todo\.js\s*\+1\s*−1/);
	// A second file, and a second edit of the first: the latest first, each once, its lines added up.
	await send(page, "write notes.md");
	await expect(outputs.locator(".ov-row")).toHaveText([/notes\.md\s*\+1\s*−0/, /src\/todo\.js\s*\+1\s*−1/]);
	await expect(page.getByRole("button", { name: "Send" })).toBeVisible();
	await send(page, "edit src/todo.js NAME TITLE");
	await expect(outputs.locator(".ov-row")).toHaveText([/src\/todo\.js\s*\+2\s*−2/, /notes\.md\s*\+1\s*−0/]);
	await expect(section(page, "Environment")).toContainText("main");

	await outputs.getByRole("button", { name: "Changes in src/todo.js" }).click();
	await expect(tab(page, "todo.js")).toHaveAttribute("aria-selected", "true");
	const comparison = panel(page).getByRole("region", { name: "Compare changes" });
	await expect(comparison.getByText("export const TITLE = 'todo';")).toBeVisible();
	// The document the session made opens in a tab of its own from its own button.
	// The card needs the conversation's room, which the panel has while it shows.
	await titleButton(page, "Panel").click();
	await outputs.getByRole("button", { name: "Open notes.md" }).click();
	await expect(tab(page, "notes.md")).toHaveAttribute("aria-selected", "true");
	await expect(panel(page).getByRole("tabpanel", { name: "File", exact: true }).locator(".fview")).toContainText(
		"written by the agent",
	);
	expect(errors).toEqual([]);
	await close();
});

test("Background follows a running command (its output, Stop), Environment an extension's status and widget, and Context compacts", async () => {
	const { page, errors, close } = await launch({ settings: { compaction: { keepRecentTokens: 1 } } });
	await startSession(page, "bg while true; do echo tick; sleep 0.3; done");
	await openOverview(page);
	const background = section(page, "Background");
	await expect(background.getByText("$ while true; do echo tick; sleep 0.3; done")).toBeVisible();
	const output = background.getByRole("button", { name: /^Output of while true/ });
	await expect(output).toContainText("Running");
	await background.getByRole("button", { name: /^Stop while true/ }).click();
	await expect(output).toContainText("Stopped");
	await expect(background.getByRole("button", { name: /^Stop while true/ })).toHaveCount(0);

	await send(page, "/e2e-status");
	const extensions = section(page, "Environment").getByRole("group", { name: "Extensions" });
	await expect(extensions.getByText("deploy: staging is up")).toBeVisible();
	await expect(extensions.getByText(/Checks\s+✓ lint\s+○ e2e/)).toBeVisible();

	const context = section(page, "Context & cost");
	await expect(context.getByText(/^128k · \d+%$/)).toBeVisible();
	await expect(context.getByText(/^Auto-compact at \d+k$/)).toBeVisible();
	await expect(context.getByText(/^Cost/)).toBeVisible();
	await expect(context.getByText(/^Cache warming: /)).toBeVisible();
	await context.getByRole("button", { name: "Compact now" }).click();
	await expect(transcript(page).getByText(/^Compacted from \d+(\.\d)?k? tokens$/)).toBeVisible();
	expect(errors).toEqual([]);
	await close();
});

test("keeps command history and opens a read-only terminal only when a command is clicked", async () => {
	const { page, errors, close } = await launch();
	try {
		await startSession(page, "run echo started; sleep 5; echo finished");
		await openOverview(page);
		const background = section(page, "Background");
		await expect(background.getByText("Loops · No loop scheduled")).toBeVisible();
		const first = background.getByRole("button", { name: /Output of echo started/ });
		await expect(first).toContainText("Running");
		await expect(panel(page)).toBeHidden();
		await first.click();
		await expect(page.getByRole("dialog", { name: "Command output" })).toHaveCount(0);
		const selectedTab = panel(page).getByRole("tab", { selected: true });
		await expect(selectedTab).toContainText("echo started");
		const output = panel(page)
			.getByRole("region", { name: /^Terminal echo started/ })
			.locator(".xterm-rows");
		await expect(output).toContainText("started");
		await expect(output).not.toContainText("finished");
		await expect(output).toContainText("finished", { timeout: 10_000 });
		await expect(output.getByText("started", { exact: true })).toHaveCount(1);
		await expect(panel(page).getByText("Read-only command output")).toBeVisible();
		const closeOutput = panel(page).getByRole("button", { name: /^Close echo started/ });
		await closeOutput.click();
		await expect(first).toContainText("Completed");
		await expect(panel(page)).toBeHidden();
		await first.click();
		await expect(selectedTab).toContainText("echo started");
		await expect(output).toContainText("finished");
		await closeOutput.click();
		await expect(page.getByRole("button", { name: "Send", exact: true })).toBeVisible();

		await openPane(page, "Files");
		await expect(tab(page, "Files")).toHaveAttribute("aria-selected", "true");
		for (const [prompt, command, status] of [
			["bg echo background-done", "echo background-done", "Completed"],
			["bg echo background-failed; exit 7", "echo background-failed; exit 7", "Failed"],
			["run echo ordinary-failed; exit 9", "echo ordinary-failed; exit 9", "Failed"],
			["run echo latest", "echo latest", "Completed"],
		] as const) {
			await send(page, prompt);
			await expect(page.getByRole("button", { name: "Send", exact: true })).toBeVisible();
			await expect(tab(page, "Files")).toHaveAttribute("aria-selected", "true");
			await expect(panel(page).getByRole("tab")).toHaveCount(1);
			await titleButton(page, "Panel").click();
			await expect(background.getByRole("button", { name: `Output of ${command}`, exact: true })).toContainText(
				status,
			);
			await titleButton(page, "Panel").click();
		}
		await titleButton(page, "Panel").click();
		await expect(first).toBeHidden();
		await background.getByRole("button", { name: "See all" }).click();
		await expect(first).toContainText("Completed");
		await expect(panel(page)).toBeHidden();
		await first.click();
		await expect(selectedTab).toContainText("echo started");
		await expect(panel(page).getByRole("tab")).toHaveCount(2);
		await expect(output).toContainText("finished");
		expect(errors).toEqual([]);
	} finally {
		await close();
	}
});

test("the panel has no Monitor and no Plan: a state file that kept their widths loads, and the panel opens at half", async () => {
	const first = await launch();
	await startSession(first.page, "hello");
	await expect(transcript(first.page).getByText("Echo: hello")).toBeVisible();
	await first.quit();
	// What earlier versions left: a width per pane kind, the Monitor's and the Plan's among them.
	const file = join(first.dir, "desktop-state.json");
	const state = JSON.parse(readFileSync(file, "utf8"));
	writeFileSync(file, JSON.stringify({ ...state, panel: { widths: { monitor: 333, plan: 480, files: 720 } } }));

	const { page, errors, close } = await launch({ dir: first.dir });
	await sidebar(page).getByRole("button", { name: "hello" }).click();
	await expect(transcript(page).getByText("Echo: hello")).toBeVisible();
	await expect(panel(page)).toBeHidden();
	const toggle = titleButton(page, "Panel");
	await expect(toggle).toHaveAttribute("aria-pressed", "false");
	await openPane(page, "Files");
	await expect(tab(page, "Files")).toHaveAttribute("aria-selected", "true");
	await expect(panel(page).getByRole("tab")).toHaveCount(1);
	// The widths kept per pane are not the panel's: it opens at half of the session's area.
	const half = Math.round((await width(page.locator(".session-body"))) / 2);
	expect(Math.abs((await width(panel(page))) - half)).toBeLessThanOrEqual(1);
	await panel(page).getByRole("button", { name: "Open a tab" }).click();
	const menu = page.getByRole("menu", { name: "Open a tab" });
	await expect(menu.getByRole("menuitem")).toHaveText([
		"Terminal",
		"Browser",
		"Files",
		"Changes",
		"Side task",
		"Design",
	]);
	await expect(menu.getByText("Monitor")).toHaveCount(0);
	await expect(menu.getByText("Plan")).toHaveCount(0);
	await expect(toggle).toHaveAttribute("aria-pressed", "true");
	expect([...first.errors, ...errors]).toEqual([]);
	await close();
});
