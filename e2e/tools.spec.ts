// Session tools on the faux model: the session tree (filters, labels, moving with and without a branch summary, Esc
// twice), goals (the bar's states, pause, resume, clear, the overview card's Goal) and loops (New loop with a clock fixed in the
// window, the extension's list, Clear all, and the question before closing a session with loops); see test-entry.ts
// for what the faux model answers on a goal's turns and as the goal checker.
import { expect, type Page, test } from "@playwright/test";
import { launch, openOverview, overview, send, sidebar, startSession, transcript } from "./helpers.ts";

const box = (page: Page) => page.getByRole("textbox", { name: "Message" });
const entries = (page: Page) => page.getByRole("listbox", { name: "Entries" });
// The overview card has a Goal region too, so the bar is named by its place over the message box.
const goalBar = (page: Page) => page.locator(".goalbar");

async function reply(page: Page, text: string) {
	await expect(transcript(page).getByText(text, { exact: true })).toBeVisible({ timeout: 15_000 });
	await expect(page.getByRole("button", { name: "Send" })).toBeVisible();
}

test("opens the tree from the session menu, filters and labels it, and moves to another branch with a summary", async () => {
	const { page, errors, close } = await launch();
	const mod = process.platform === "darwin" ? "Meta" : "Control";
	await startSession(page, "first idea");
	await reply(page, "Echo: first idea");
	await send(page, "second idea");
	await reply(page, "Echo: second idea");

	await page.getByRole("button", { name: "Session menu" }).click();
	await page.getByRole("menuitem", { name: /Tree/ }).click();
	const rows = entries(page).getByRole("option");
	// The system prompt the SDK keeps in the file, the two messages and their replies.
	await expect(rows).toHaveCount(5);
	await expect(rows.first()).toContainText("[system]");
	await expect(rows.last()).toContainText("assistant:Echo: second idea");
	await expect(rows.last()).toContainText("current");
	await expect(page.getByText(/^5 of \d+ shown$/)).toBeVisible();

	await page.getByRole("button", { name: "User", exact: true }).click();
	await expect(rows).toHaveCount(2);
	await page.getByRole("textbox", { name: "Search entries" }).fill("second");
	await expect(rows).toHaveCount(1);
	await page.getByRole("textbox", { name: "Search entries" }).fill("");

	// Label the second message, and find it under Labeled.
	await rows.filter({ hasText: "second idea" }).click();
	const selected = page.getByRole("region", { name: "Selected entry" });
	await expect(selected).toContainText("Selected · user message");
	await selected.getByRole("button", { name: "Label…" }).click();
	await selected.getByRole("textbox", { name: "Label (empty to remove)" }).fill("idea-2");
	await selected.getByRole("button", { name: "Save" }).click();
	await expect(rows.filter({ hasText: "[idea-2]" })).toHaveCount(1);
	await page.getByRole("button", { name: "Labeled" }).click();
	await expect(rows).toHaveCount(1);
	await page.getByRole("group", { name: "Filter" }).getByRole("button", { name: "Default" }).click();

	// Back before the second message without a summary: its text comes back in the box.
	await rows.filter({ hasText: "second idea" }).first().click();
	await selected.getByRole("button", { name: "Edit and resend from here" }).click();
	const question = page.getByRole("dialog", { name: "Leaving this branch: summarize it?" });
	await question.getByRole("radio", { name: "No summary" }).check();
	await question.getByRole("button", { name: "Continue" }).click();
	await expect(box(page)).toHaveValue("second idea");
	await expect(transcript(page).locator(".umsg")).toHaveText(["first idea"]);

	// A new message makes a second branch; going back to the first branch's reply summarizes the one left.
	await send(page, "third idea");
	await reply(page, "Echo: third idea");
	await page.keyboard.press(`${mod}+Shift+T`);
	await rows.filter({ hasText: "Echo: second idea" }).click();
	await page
		.getByRole("region", { name: "Selected entry" })
		.getByRole("button", { name: "Continue from here" })
		.click();
	await expect(question.getByRole("radio", { name: /^Summarize/ }).first()).toBeChecked();
	await question.getByRole("button", { name: "Continue" }).click();
	await expect(transcript(page).getByText("Branch summary")).toBeVisible({ timeout: 15_000 });
	await expect(transcript(page).locator(".umsg")).toHaveText(["first idea", "second idea"]);
	await expect(box(page)).toHaveValue("");

	await page.keyboard.press(`${mod}+Shift+T`);
	await expect(rows.filter({ hasText: "[branch summary]" })).toHaveCount(1);
	await page.getByRole("button", { name: "All", exact: true }).click();
	await expect(rows.filter({ hasText: "[label: idea-2]" })).toHaveCount(1);
	await page.keyboard.press("Escape");
	await expect(box(page)).toBeVisible();
	expect(errors).toEqual([]);
	await close();
});

test("Esc twice on an empty box opens the tree, or the fork dialog when the setting says fork", async () => {
	const first = await launch();
	await startSession(first.page, "hello");
	await reply(first.page, "Echo: hello");
	await box(first.page).press("Escape");
	await box(first.page).press("Escape");
	await expect(entries(first.page)).toBeVisible();
	await first.page.getByRole("button", { name: "Back to the session" }).click();
	// Esc twice with text in the box does nothing.
	await box(first.page).fill("draft");
	await box(first.page).press("Escape");
	await box(first.page).press("Escape");
	await expect(entries(first.page)).toBeHidden();
	expect(first.errors).toEqual([]);
	await first.close();

	const second = await launch({ settings: { doubleEscapeAction: "fork" } });
	await startSession(second.page, "hello");
	await reply(second.page, "Echo: hello");
	await box(second.page).press("Escape");
	await box(second.page).press("Escape");
	await expect(second.page.getByRole("dialog", { name: "Fork from a message" })).toBeVisible();
	expect(second.errors).toEqual([]);
	await second.close();
});

test("sets a goal, pauses, resumes and clears it, opens it from the overview card, and a finished goal completes", async () => {
	const { page, errors, close } = await launch();
	await startSession(page, "hello");
	await reply(page, "Echo: hello");

	await page.getByRole("button", { name: "Add", exact: true }).click();
	await page.getByRole("menuitem", { name: "Goal" }).click();
	const dialog = page.getByRole("dialog", { name: "Set a goal" });
	await expect(dialog.getByRole("textbox", { name: "Tokens" })).toHaveValue("30.0m");
	await expect(dialog.getByRole("textbox", { name: "Turns" })).toHaveValue("No limit");
	await dialog.getByRole("textbox", { name: "Objective" }).fill("Keep the folder listed");
	await dialog.getByRole("button", { name: "Start" }).click();

	await expect(goalBar(page)).toContainText("◎ Active");
	await expect(goalBar(page)).toContainText("Keep the folder listed");
	await goalBar(page).getByRole("button", { name: "Pause" }).click();
	await expect(goalBar(page)).toContainText("! Paused", { timeout: 15_000 });
	await goalBar(page).getByRole("button", { name: "Resume" }).click();
	await expect(goalBar(page)).toContainText("◎ Active");

	// The overview card's Goal opens the goal with its objective.
	await openOverview(page);
	await overview(page).getByRole("button", { name: "Open the goal" }).click();
	const edit = page.getByRole("dialog", { name: "Edit the goal" });
	await expect(edit.getByRole("textbox", { name: "Objective" })).toHaveValue("Keep the folder listed");
	await edit.getByRole("button", { name: "Cancel" }).click();

	await goalBar(page).getByRole("button", { name: "Clear" }).click();
	await expect(page.locator(".goalbar")).toHaveCount(0);
	await expect(page.getByRole("button", { name: "Send" })).toBeVisible({ timeout: 15_000 });

	// A goal the faux model finishes: its proposal is checked, then the goal is complete until dismissed.
	await send(page, "/goal finish the listing");
	await expect(goalBar(page)).toContainText("Checking", { timeout: 15_000 });
	await expect(goalBar(page)).toContainText("● Complete", { timeout: 15_000 });
	await expect(goalBar(page)).toContainText("finish the listing");
	await goalBar(page).getByRole("button", { name: "Dismiss" }).click();
	await expect(page.locator(".goalbar")).toHaveCount(0);
	expect(errors).toEqual([]);
	await close();
});

test("starts a loop from New loop, lists and clears loops, and asks before deleting a session with loops", async () => {
	const { page, errors, close } = await launch();
	await startSession(page, "hello");
	await reply(page, "Echo: hello");

	// The window's clock is fixed, so the next run New loop names is known.
	await page.clock.setFixedTime(new Date(2026, 10, 23, 10, 47, 30));
	await openOverview(page);
	const loops = overview(page).getByRole("region", { name: "Background" });
	await loops.getByRole("button", { name: "New loop…" }).click();
	const dialog = page.getByRole("dialog", { name: "New loop" });
	await dialog.getByRole("textbox", { name: "Prompt" }).fill("check the build");
	await dialog.getByRole("spinbutton", { name: "Interval" }).fill("7");
	await expect(dialog).toContainText("Rounded 7m to 6m so it repeats evenly (cron */6 * * * *).");
	await expect(dialog).toContainText(/Runs now, then next at 10:48/);
	await expect(dialog).toContainText("Recurring loops expire after 7 days.");
	await dialog.getByRole("radio", { name: /Let Diffra pick/ }).check();
	await expect(dialog).toContainText("1 to 60 minutes later");
	await dialog.getByRole("radio", { name: /^Every/ }).check();
	await dialog.getByRole("button", { name: "Start loop" }).click();

	await expect(transcript(page).getByText(/Scheduled \w{8}: "check the build" every 6 minutes/)).toBeVisible();
	await expect(transcript(page).getByText("Loop: check the build")).toBeVisible();
	await reply(page, "Echo: check the build");
	await expect(loops.getByText("A loop was scheduled in this session")).toBeVisible();

	await loops.getByRole("button", { name: "List" }).click();
	await expect(
		transcript(page).getByText(/\w{8} — \*\/6 \* \* \* \* \(recurring\) \[session-only\]: check the build/),
	).toBeVisible();
	await loops.getByRole("button", { name: "Clear all" }).click();
	await expect(transcript(page).getByText("Cancelled 1 job.")).toBeVisible();
	await expect(loops.getByText("A loop was scheduled in this session")).toBeHidden();

	// A loop typed in the box; deleting the session asks first, since closing it stops the loop.
	await send(page, "/loop 5m check again");
	await reply(page, "Echo: check again");
	await page.getByRole("button", { name: "Session menu" }).click();
	await page.getByRole("menuitem", { name: "Delete…" }).click();
	const closing = page.getByRole("dialog", { name: "Close this session?" });
	await expect(closing).toContainText("Its loops and scheduled prompts will stop");
	await closing.getByRole("button", { name: "Keep open" }).click();
	await expect(closing).toBeHidden();
	await page.getByRole("button", { name: "Session menu" }).click();
	await page.getByRole("menuitem", { name: "Delete…" }).click();
	await closing.getByRole("button", { name: "Close and stop loops" }).click();
	await page
		.getByRole("dialog", { name: /Delete/ })
		.getByRole("button", { name: "Delete" })
		.click();
	await expect(sidebar(page).getByRole("button", { name: "hello" })).toBeHidden();
	expect(errors).toEqual([]);
	await close();
});

test("says a session archived a moment ago was archived just now, and counts an open session's messages", async () => {
	const { page, errors, close } = await launch();
	await startSession(page, "count me");
	await reply(page, "Echo: count me");
	await sidebar(page).getByRole("button", { name: "count me" }).click({ button: "right" });
	await page.getByRole("menuitem", { name: "Archive" }).click();
	await sidebar(page).getByRole("button", { name: "Settings" }).click();
	await page.getByRole("navigation", { name: "Settings" }).getByRole("button", { name: "Archived sessions" }).click();
	// The system prompt, the message and the reply: the open session's own count, not 0.
	await expect(page.getByRole("list").getByText(/project · 3 messages · archived just now/)).toBeVisible();
	expect(errors).toEqual([]);
	await close();
});
