// How a conversation reads, end to end on the faux model: what a run used under its reply (with its breakdown, and
// what shows when a request reported no usage), the line that says what a run does while it writes nothing, an
// output that was cut (with the file of all of it) and a reply the output limit cut off, code blocks (header, Copy,
// folding) and wide tables, finding one's way (the jump button, the rail of messages, find), a user message's row and
// the lines where the model or the thinking level changed. Group titles and failed steps are in transcript.spec.ts.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { copiedTexts, launch, openedPaths, send, sidebar, startSession, transcript } from "./helpers.ts";

const mod = process.platform === "darwin" ? "Meta" : "Control";
const box = (page: Page) => page.getByRole("textbox", { name: "Message", exact: true });
const scroller = (page: Page) => page.locator(".session-scroll");
const usage = (page: Page) => transcript(page).locator(".usage-line");
const activity = (page: Page) => transcript(page).locator(".activity");
const modelMenu = (page: Page) => page.getByRole("dialog", { name: "Model menu" });
/** How far the conversation is scrolled, and how far it is from its end. */
const position = (page: Page) =>
	scroller(page).evaluate((element) => ({
		top: Math.round(element.scrollTop),
		toEnd: Math.round(element.scrollHeight - element.scrollTop - element.clientHeight),
		height: element.scrollHeight,
	}));
const opacity = (locator: Locator) => locator.evaluate((element) => getComputedStyle(element).opacity);

/** Where the conversation is once a wheel's scroll, which the window animates, has come to rest. */
async function resting(page: Page) {
	let last = await position(page);
	for (;;) {
		await page.waitForTimeout(150);
		const now = await position(page);
		if (now.top === last.top) return now;
		last = now;
	}
}

/** The id of the one session a test's folder holds, from the header of its session file. */
function sessionId(dir: string): string {
	const sessions = join(dir, "agent", "sessions");
	const file = readdirSync(sessions, { recursive: true, encoding: "utf8" }).find((name) => name.endsWith(".jsonl"));
	if (!file) throw new Error("No session file.");
	const [first = ""] = readFileSync(join(sessions, file), "utf8").split("\n");
	const header: { id: string } = JSON.parse(first);
	return header.id;
}

/** Starts the app again in a test's folder and opens the session of that title: it is read from its file. */
async function reopen(dir: string, title: string) {
	const again = await launch({ dir });
	await sidebar(again.page).getByRole("button", { name: title }).click();
	return again;
}

/** Waits until the run that goes on has ended. */
async function settled(page: Page) {
	await expect(page.getByRole("button", { name: "Send" })).toBeVisible({ timeout: 30_000 });
}

/** Switches the session to faux-think at the High level through the model menu. */
async function thinkHigh(page: Page) {
	await page.getByRole("button", { name: /^Model: faux-1/ }).click();
	await modelMenu(page)
		.getByRole("option", { name: /faux-think/ })
		.click();
	await expect(page.getByRole("button", { name: /^Model: faux-think/ })).toBeVisible();
	await page.keyboard.press(`${mod}+L`);
	await modelMenu(page).getByRole("group", { name: "Thinking level" }).getByRole("button", { name: "High" }).click();
	await expect(page.getByRole("button", { name: "Model: faux-think · High" })).toBeVisible();
	await page.keyboard.press("Escape");
	await expect(modelMenu(page)).toBeHidden();
}

test("shows what a run used under its reply, its breakdown on hover and focus, and only what is whole without usage", async () => {
	const { page, dir, errors, quit } = await launch();
	await startSession(page, "read hello.txt");
	await expect(transcript(page).getByText("The file says: hello from the file")).toBeVisible();
	await settled(page);
	// Time, model, tokens and speed; the faux model is free, and a cost of nothing is left out of the line.
	await expect(usage(page)).toHaveText(/^\d+(\.\d)?s · faux-1 · \d+(\.\d)?k? tokens · \d+(\.\d)? tok\/s$/);
	const card = transcript(page).getByRole("tooltip");
	await expect(card).toBeHidden();
	await usage(page).hover();
	await expect(card).toContainText("What this run used");
	// A row by its label, which is its first half.
	const row = (label: string) => card.locator(".usage-row").filter({ has: page.getByText(label, { exact: true }) });
	// The call and the answer after its result are two requests.
	await expect(row("Requests")).toHaveText("Requests2");
	await expect(row("Input (not from cache)")).toHaveText(/^Input \(not from cache\)[\d,]+$/);
	await expect(row("Cache read")).toHaveText(/^Cache read[\d,]+$/);
	await expect(row("Cache write")).toHaveText(/^Cache write[\d,]+$/);
	await expect(row("Output")).toHaveText(/^Output[\d,]+$/);
	await expect(row("Model time")).toHaveText(/^Model time\d/);
	await expect(row("Time to first token")).toHaveText(/^Time to first token\d/);
	await expect(row("Cost")).toHaveText("Cost$0.0000 · estimated from the price list");
	await box(page).hover();
	await expect(card).toBeHidden();
	await usage(page).focus();
	await expect(card).toBeVisible();
	await page.keyboard.press("Escape");
	await expect(card).toBeHidden();

	// A model that thinks and has a price: its level, the cost, and the thinking counted as reasoning.
	await thinkHigh(page);
	await send(page, "think the ids");
	await expect(transcript(page).getByText("Thought about the ids.")).toBeVisible();
	await settled(page);
	await expect(usage(page).last()).toHaveText(
		/^\d+(\.\d)?s · faux-think · High · \d+(\.\d)?k? tokens · (\$\d+\.\d\d|<\$0\.01) · \d+(\.\d)? tok\/s$/,
	);
	await usage(page).last().hover();
	await expect(row("Requests")).toHaveText("Requests1");
	await expect(row("Model")).toHaveText("Modelfaux-think · High");
	await expect(row("Output")).toHaveText(/^Output[\d,]+ \([\d,]+ reasoning\)$/);
	await expect(row("Cost")).toHaveText(/^Cost\$0\.\d{4} · estimated from the price list$/);

	// A provider that reports no usage: the time and the model stay, no sum is made up.
	await send(page, "usage none hello");
	await expect(transcript(page).getByText("Echo: hello")).toBeVisible();
	await settled(page);
	await expect(usage(page).last()).toHaveText(/^\d+(\.\d)?s · faux-think · High$/);
	await usage(page).last().hover();
	await expect(card).toContainText(
		"Usage is incomplete: a request reported none, so tokens and cost are not added up.",
	);
	await expect(row("Requests")).toHaveText("Requests1");
	await expect(row("Cost")).toHaveCount(0);
	await expect(row("Output")).toHaveCount(0);

	// A cost the provider billed is said to be reported, not estimated.
	await send(page, "usage billed hi");
	await expect(transcript(page).getByText("Echo: hi")).toBeVisible();
	await settled(page);
	await usage(page).last().hover();
	await expect(row("Cost")).toHaveText(/^Cost\$0\.\d{4} · reported by the provider$/);

	// The window coming back changes nothing: main still holds the session.
	const lines = await usage(page).allTextContents();
	await page.reload();
	await sidebar(page).getByRole("button", { name: "read hello.txt" }).click();
	await expect(usage(page)).toHaveText(lines);
	expect(errors).toEqual([]);
	await quit();

	// Read from the session file, the sums are the same; only a run streamed here knows its first token's wait.
	const again = await reopen(dir, "read hello.txt");
	await expect(usage(again.page)).toHaveCount(4);
	const stored = await usage(again.page).allTextContents();
	// The time is what the file's timestamps say, and the speed follows it.
	const sums = (line: string) => line.replace(/^\S+( \d+s)? · /, "").replace(/ · \S+ tok\/s$/, "");
	expect(stored.map(sums)).toEqual(lines.map(sums));
	await usage(again.page).first().hover();
	const storedCard = transcript(again.page).getByRole("tooltip");
	await expect(storedCard).toContainText("Requests2");
	await expect(storedCard).toContainText("Model time");
	await expect(storedCard).not.toContainText("Time to first token");
	expect(again.errors).toEqual([]);
	await again.close();
});

test("says what a run does while it writes nothing: waiting, thinking, writing a call; the line goes when something shows", async () => {
	const { page, errors, close } = await launch();
	await page.emulateMedia({ reducedMotion: "no-preference" });
	await startSession(page, "wait hello");
	await expect(activity(page)).toHaveText("Waiting for the model");
	// It shimmers, unless the system asks for less motion.
	const animation = () =>
		activity(page)
			.locator(".shimmer")
			.evaluate((element) => getComputedStyle(element).animationName);
	expect(await animation()).toBe("shimmer");
	await page.emulateMedia({ reducedMotion: "reduce" });
	expect(await animation()).toBe("none");
	// Its timer starts once the wait is a second.
	await expect(activity(page)).toHaveText(/^Waiting for the model\ds$/);
	await expect(transcript(page).getByText("Echo: hello")).toBeVisible();
	await expect(activity(page)).toHaveCount(0);
	await settled(page);

	// At the Normal level a thought on its own shows nowhere: the line says the model thinks.
	await send(page, "ponder the ids");
	await expect(activity(page)).toHaveText(/^Thinking(\ds)?$/);
	await expect(transcript(page).getByText("Pondered the ids.")).toBeVisible();
	await expect(activity(page)).toHaveCount(0);
	await settled(page);
	// At the Thinking level the thought streams as a block of its own, so there is no line.
	await page.evaluate(() => window.diffra.request("settings.setTranscriptDetail", { detail: "thinking" }));
	await send(page, "ponder again");
	await expect(transcript(page).getByRole("button", { name: "Thinking…" })).toBeVisible();
	await expect(activity(page)).toHaveCount(0);
	await expect(transcript(page).getByText("Pondered again.")).toBeVisible();
	await settled(page);
	await page.evaluate(() => window.diffra.request("settings.setTranscriptDetail", { detail: "normal" }));

	// While the model writes a call's arguments: the tool and its file, then the step's row takes over.
	await send(page, "write-long notes.md");
	await expect(activity(page)).toHaveText(/^Writing Write notes\.md(\ds)?$/);
	await expect(transcript(page).getByText(/^Tool result: Successfully wrote/)).toBeVisible({ timeout: 20_000 });
	await expect(activity(page)).toHaveCount(0);
	await settled(page);
	await expect(transcript(page).getByRole("button", { name: /^Edited 1 file/ })).toBeVisible();
	expect(errors).toEqual([]);
	await close();
});

test("says how much of an output is not shown and opens the file with all of it; warns under a reply the output limit cut off", async () => {
	const { app, page, dir, errors, quit } = await launch();
	await startSession(page, "big-output");
	await expect(transcript(page).getByText("Printed.")).toBeVisible({ timeout: 30_000 });
	await settled(page);
	await transcript(page)
		.getByRole("button", { name: /^Ran 1 command/ })
		.click();
	await transcript(page)
		.getByRole("button", { name: /^Command\s*i=0; while/ })
		.click();
	// The shell tool gave the model the last 2,000 of 3,000 lines; the row keeps the last 8,000 characters of those.
	const note = transcript(page).locator(".tli-cut");
	await expect(note).toContainText("1,000 of 3,000 lines are not shown.");
	await expect(note).toContainText(
		/This row keeps the end of the output: [\d,]+ characters before it are not shown\./,
	);
	const output = transcript(page).locator(".tli-out");
	await expect(output).toContainText("line 3000");
	await expect(output).not.toContainText("line 1001\n");
	await note.getByRole("button", { name: "Open full output" }).click();
	// Main opens the file the SDK named for the step, in the app's temporary folder; the window sent only the step's id.
	await expect.poll(() => openedPaths(app)).toHaveLength(1);
	const [file = ""] = (await openedPaths(app)) ?? [];
	expect(file).toMatch(/[\\/]tmp[\\/]diffra-bash-[0-9a-f]{16}\.log$/);
	const lines = readFileSync(file, "utf8").trim().split(/\r?\n/);
	expect(lines).toHaveLength(3000);
	expect(lines[0]).toBe("line 1");
	// A window can name a step, never a path: what main does not know as a step of the session opens nothing.
	const refused = await page.evaluate(
		([id, stepId]) => window.diffra.request("session.openStepOutput", { sessionId: id ?? "", stepId: stepId ?? "" }),
		[sessionId(dir), file],
	);
	expect(refused).toMatchObject({ kind: "error", message: "This step has no full output." });
	expect(await openedPaths(app)).toHaveLength(1);

	await send(page, "cut the answer");
	await expect(transcript(page).getByText("The first half of the answer")).toBeVisible();
	await expect(
		transcript(page).getByText("The reply stopped at the model's output limit. Send “continue” to let it go on."),
	).toBeVisible();
	await settled(page);
	expect(errors).toEqual([]);
	await quit();

	// Read from the session file: the same warning, the same line over the output, and the file still opens.
	const again = await reopen(dir, "big-output");
	await expect(
		transcript(again.page).getByText(
			"The reply stopped at the model's output limit. Send “continue” to let it go on.",
		),
	).toBeVisible();
	await transcript(again.page)
		.getByRole("button", { name: /^Ran 1 command/ })
		.click();
	await transcript(again.page)
		.getByRole("button", { name: /^Command\s*i=0; while/ })
		.click();
	const stored = transcript(again.page).locator(".tli-cut");
	await expect(stored).toContainText("1,000 of 3,000 lines are not shown.");
	await stored.getByRole("button", { name: "Open full output" }).click();
	await expect.poll(() => openedPaths(again.app)).toEqual([file]);
	expect(again.errors).toEqual([]);
	await again.close();
});

test("gives code blocks a header with Copy, folds a long one once it is written, and lets a wide table scroll in its box", async () => {
	const { app, page, errors, close } = await launch();
	await startSession(page, "code");
	const blocks = transcript(page).locator(".code-box");
	await expect(blocks).toHaveCount(2);
	await settled(page);
	await expect(blocks.first().locator(".code-lang")).toHaveText("ts");
	await expect(blocks.nth(1).locator(".code-lang")).toHaveText("bash");
	// Neither is long enough to fold.
	await expect(transcript(page).getByRole("button", { name: /^Show all/ })).toHaveCount(0);
	const copy = blocks.nth(1).getByRole("button", { name: "Copy code" });
	await expect(copy).toHaveAttribute("title", "Copy");
	await copy.click();
	await expect(copy).toHaveAttribute("title", "Copied");
	expect(await copiedTexts(app)).toEqual(['npm test -- --grep "listDone"']);
	await expect(copy).toHaveAttribute("title", "Copy", { timeout: 5000 });

	await send(page, "long-code");
	const long = blocks.nth(2);
	// While it grows it shows every line it has, and offers no folding.
	await expect(long.locator("pre.code")).toContainText("step35", { timeout: 20_000 });
	await expect(page.getByRole("button", { name: "Stop" })).toBeVisible();
	await expect(long.getByRole("button")).toHaveCount(1);
	await expect(transcript(page).getByText("That is all of it.")).toBeVisible({ timeout: 20_000 });
	await settled(page);
	// Written: its first 30 lines, and a button for the rest.
	const all = long.getByRole("button", { name: "Show all 45 lines" });
	await expect(all).toHaveAttribute("aria-expanded", "false");
	await expect(long.locator("pre.code")).toContainText("step30");
	await expect(long.locator("pre.code")).not.toContainText("step31");
	// Folded or not, Copy takes the whole block.
	await long.getByRole("button", { name: "Copy code" }).click();
	await expect.poll(async () => (await copiedTexts(app))?.at(-1)).toContain("export const step45 =");
	await all.click();
	await expect(long.locator("pre.code")).toContainText("step45");
	const less = long.getByRole("button", { name: "Show less" });
	await expect(less).toHaveAttribute("aria-expanded", "true");
	await less.click();
	await expect(long.locator("pre.code")).not.toContainText("step31");
	// The folded lines are highlighted like the rest.
	await expect(long.locator("pre.code span[style]").first()).toBeVisible();

	await send(page, "table");
	const table = transcript(page).locator(".md-table");
	await expect(table.getByRole("columnheader", { name: "Setting number 12" })).toBeAttached();
	await settled(page);
	const sizes = await table.evaluate((element) => {
		const log = element.closest(".tx");
		const header = element.querySelector("th");
		return {
			box: element.clientWidth,
			table: element.scrollWidth,
			conversation: log ? log.scrollWidth - log.clientWidth : -1,
			headerLines: header
				? header.getBoundingClientRect().height / Number.parseFloat(getComputedStyle(header).lineHeight)
				: 0,
		};
	});
	// Wider than its box, which scrolls; the conversation keeps its width, and no header breaks its words.
	expect(sizes.table).toBeGreaterThan(sizes.box);
	expect(sizes.conversation).toBe(0);
	expect(sizes.headerLines).toBeLessThan(2);
	await table.evaluate((element) => element.scrollTo({ left: element.scrollWidth }));
	await expect(table.getByRole("cell", { name: "value 3.12" })).toBeInViewport();
	expect(errors).toEqual([]);
	await close();
});

test("stays where the user scrolled while a run streams, jumps to the end with the count of new blocks, and goes back to a message on the rail", async () => {
	const { page, errors, close } = await launch();
	await startSession(page, "essay");
	await expect(transcript(page).getByText("Paragraph 70 of the essay.")).toBeVisible({ timeout: 30_000 });
	await settled(page);
	const jump = page.getByRole("button", { name: /^Jump to the end/ });
	const rail = page.getByRole("navigation", { name: "Your messages" });
	const marks = rail.getByRole("button");
	// At the end: nothing to jump to, and no rail for one message: there is nothing to go back to.
	await expect(jump).toHaveCount(0);
	expect((await position(page)).toEnd).toBeLessThan(3);
	await expect(rail).toHaveCount(0);

	// A second run, with a message queued behind it; then the user scrolls up while it streams.
	await send(page, "essay");
	await send(page, "read hello.txt", "Alt+Enter");
	await expect(transcript(page).getByText("Paragraph 3 of the essay.").nth(1)).toBeVisible();
	await scroller(page).hover();
	await page.mouse.wheel(0, -40);
	const left = await resting(page);
	// Even a small move up leaves the end: what streams in below never pulls the view back.
	await expect.poll(async () => (await position(page)).height).toBeGreaterThan(left.height + 200);
	expect((await position(page)).top).toBe(left.top);
	await page.mouse.wheel(0, -3000);
	const away = await resting(page);
	await expect(jump).toBeVisible();
	await expect(transcript(page).getByText("The file says: hello from the file")).toBeAttached({ timeout: 40_000 });
	await settled(page);
	expect((await position(page)).top).toBe(away.top);
	// The queued message, its steps and its answer arrived since the user left the end.
	await expect(jump).toHaveAccessibleName("Jump to the end · 3 new");
	await expect(jump).toHaveText("3");
	await jump.click();
	expect((await position(page)).toEnd).toBeLessThan(3);
	await expect(jump).toHaveCount(0);
	// The queued message is on screen at the end; the one before it is what scrolled out.
	await expect(transcript(page).locator(".umsg").last()).toBeInViewport();
	// A tick per message, down the pane's own left edge, clear of the text the centered column holds.
	await expect(marks).toHaveCount(3);
	expect(
		await page.evaluate(() => {
			const side = (selector: string) => document.querySelector(selector)?.getBoundingClientRect();
			const [rail, pane, log] = [side(".turn-marks"), side(".session-scroll"), side(".tx")];
			return rail && pane && log ? { fromPane: rail.left - pane.left, clear: log.left - rail.right > 40 } : null;
		}),
	).toEqual({ fromPane: 8, clear: true });
	// Evenly spaced, 12px apart however long the answers between them are, the newest at the bottom of the rail.
	const middles = await marks.evaluateAll((buttons) =>
		buttons.map((button) => {
			const box = button.getBoundingClientRect();
			return box.top + box.height / 2;
		}),
	);
	const [first = 0, second = 0, third = 0] = middles;
	expect(Math.abs(second - first - 12)).toBeLessThan(1);
	expect(Math.abs(third - second - 12)).toBeLessThan(1);
	const railBox = await page.locator(".turn-marks").boundingBox();
	expect(railBox && railBox.y + railBox.height - third).toBeLessThan(40);
	// At the end the newest message is the one the view is at: its tick is longer and darker, the only tab stop.
	await expect(marks.last()).toHaveAttribute("aria-current", "true");
	await expect(rail.locator('[aria-current="true"]')).toHaveCount(1);
	await expect(marks.last()).toHaveAttribute("tabindex", "0");
	await expect(marks.first()).toHaveAttribute("tabindex", "-1");
	// Pointing at a tick shows the message beside it; moving away takes the card again.
	await marks.first().hover();
	await expect(page.locator(".turn-peek")).toHaveText("essay");
	await page.mouse.move(10, 10);
	await expect(page.locator(".turn-peek")).toHaveCount(0);
	// A click goes back to that message, which lands at the top of the view: the view left the end again, and the
	// tick of the message it is at moves to the first one.
	await marks.first().click();
	await expect(transcript(page).locator(".umsg").first()).toBeInViewport();
	await expect(jump).toBeVisible();
	await expect(marks.first()).toHaveAttribute("aria-current", "true");
	await expect(rail.locator('[aria-current="true"]')).toHaveCount(1);
	// Scrolled back down into the last answers, the view follows new output again.
	await scroller(page).evaluate((element) => element.scrollTo({ top: element.scrollHeight }));
	await send(page, "after");
	await expect(transcript(page).getByText("Echo: after")).toBeInViewport();
	expect(errors).toEqual([]);
	await close();
});

test("finds text in the conversation with Ctrl F: counts and marks the matches, steps through them, and says what it does not search", async () => {
	const { page, errors, close } = await launch();
	await startSession(page, "essay");
	await expect(transcript(page).getByText("Paragraph 70 of the essay.")).toBeVisible({ timeout: 30_000 });
	await settled(page);
	await send(page, "read hello.txt");
	await expect(transcript(page).getByText("The file says: hello from the file")).toBeVisible();
	await settled(page);
	const bar = page.getByRole("search", { name: "Find in conversation" });
	const field = bar.getByRole("textbox", { name: "Find" });
	const marks = () =>
		page.evaluate(() => ({
			all: CSS.highlights.get("find")?.size ?? 0,
			current: [...(CSS.highlights.get("find-current") ?? [])].map((range) => (range as Range).toString()),
		}));
	await expect(bar).toHaveCount(0);
	await box(page).click();
	await page.keyboard.press(`${mod}+F`);
	await expect(field).toBeFocused();
	// Case does not matter: "Paragraph 7" and "Paragraph 70". The search starts at the first match in view, which
	// at the end of the conversation is the second one.
	await field.fill("paragraph 7");
	await expect(bar.getByRole("status")).toHaveText("2 of 2");
	expect(await marks()).toEqual({ all: 2, current: ["Paragraph 7"] });
	await expect(transcript(page).getByText("Paragraph 70 of the essay.")).toBeInViewport();
	// Enter goes on, around the end; the current match is scrolled into view.
	await field.press("Enter");
	await expect(bar.getByRole("status")).toHaveText("1 of 2");
	await expect(transcript(page).getByText("Paragraph 7 of the essay.")).toBeInViewport();
	await expect(transcript(page).getByText("Paragraph 70 of the essay.")).not.toBeInViewport();
	await field.press("Shift+Enter");
	await expect(bar.getByRole("status")).toHaveText("2 of 2");
	await expect(transcript(page).getByText("Paragraph 70 of the essay.")).toBeInViewport();
	await bar.getByRole("button", { name: "Previous match" }).click();
	await expect(bar.getByRole("status")).toHaveText("1 of 2");
	await bar.getByRole("button", { name: "Next match" }).click();
	await expect(bar.getByRole("status")).toHaveText("2 of 2");
	// Nothing in the DOM changed for the marks.
	expect(await transcript(page).locator("mark").count()).toBe(0);

	// A user's message and a reply are searched; a closed group's rows are not, and the bar says so when it finds nothing.
	await field.fill("hello.txt");
	await expect(bar.getByRole("status")).toHaveText("1 of 1");
	await field.fill("Read hello");
	await expect(bar.getByRole("status")).toHaveText("1 of 1");
	await field.fill("zebra");
	await expect(bar.getByRole("status")).toHaveText("No results");
	await expect(bar).toContainText("Text inside collapsed groups is not searched.");
	expect(await marks()).toEqual({ all: 0, current: [] });
	// An open group's rows and outputs are searched: the step's file, and the output under it.
	await transcript(page).getByRole("button", { name: "Read 1 file" }).click();
	await transcript(page)
		.getByRole("button", { name: /^Read\s*hello\.txt/ })
		.click();
	await field.fill("hello.txt");
	await expect(bar.getByRole("status")).toHaveText("1 of 2");
	await field.fill("from the file");
	await expect(bar.getByRole("status")).toHaveText("1 of 2");

	// It follows the conversation: a new block is searched a moment after it arrives.
	await box(page).click();
	await send(page, "say from the file again");
	await expect(transcript(page).getByText("Echo: say from the file again")).toBeVisible();
	await expect(bar.getByRole("status")).toHaveText("1 of 4");
	await settled(page);

	// Ctrl F again goes back to the field; Esc closes the bar, clears the marks and gives the focus back.
	await page.keyboard.press(`${mod}+F`);
	await expect(field).toBeFocused();
	await field.press("Escape");
	await expect(bar).toHaveCount(0);
	expect(await page.evaluate(() => CSS.highlights.has("find") || CSS.highlights.has("find-current"))).toBe(false);
	await expect(box(page)).toBeFocused();
	// Ctrl K is still the search across sessions.
	await page.keyboard.press(`${mod}+K`);
	const palette = page.getByRole("dialog", { name: "Search sessions and files" });
	await expect(palette).toBeVisible();
	await page.keyboard.press("Escape");
	await expect(palette).toBeHidden();
	await expect(bar).toHaveCount(0);
	expect(errors).toEqual([]);
	await close();
});

test("shows Copy and the time under a user's message on hover or focus, and marks where the model or the thinking level changed", async () => {
	const { app, page, dir, errors, quit } = await launch();
	await startSession(page, "hello there");
	await expect(transcript(page).getByText("Echo: hello there")).toBeVisible();
	await settled(page);
	const message = transcript(page).locator(".umsg-wrap");
	const row = message.locator(".umsg-act");
	// The bubble still holds the message alone.
	await expect(message.locator(".umsg")).toHaveText("hello there");
	await page.getByRole("heading", { name: "hello there" }).hover();
	await expect.poll(() => opacity(row)).toBe("0");
	await message.hover();
	await expect.poll(() => opacity(row)).toBe("1");
	await expect(row).toHaveText(/^\d{1,2}:\d{2}/);
	await row.getByRole("button", { name: "Copy message" }).click();
	expect(await copiedTexts(app)).toEqual(["hello there"]);
	await page.getByRole("heading", { name: "hello there" }).hover();
	await expect.poll(() => opacity(row)).toBe("1");
	// The focus alone shows it too.
	await box(page).click();
	await expect.poll(() => opacity(row)).toBe("0");
	await row.getByRole("button", { name: "Copy message" }).focus();
	await expect.poll(() => opacity(row)).toBe("1");
	await box(page).click();

	// The model and the thinking level change under the conversation: one quiet line each.
	await thinkHigh(page);
	const lines = transcript(page).locator(".sysline");
	const changed = await lines.allTextContents();
	expect(changed[0]).toBe("Model changed: faux-1 → faux-think");
	expect(changed.at(-1)).toMatch(/^Thinking level: \S+ → High$/);
	await send(page, "and now");
	await expect(transcript(page).getByText("Echo: and now")).toBeVisible();
	await settled(page);
	expect(errors).toEqual([]);
	await quit();

	// Read from the session file, the same lines stand where the changes happened.
	const again = await reopen(dir, "hello there");
	await expect(transcript(again.page).getByText("Echo: and now")).toBeVisible();
	const order = await transcript(again.page)
		.locator(".umsg, .sysline")
		.evaluateAll((elements) => elements.map((element) => element.textContent));
	expect(order).toEqual(["hello there", ...changed, "and now"]);
	expect(again.errors).toEqual([]);
	await again.close();
});
