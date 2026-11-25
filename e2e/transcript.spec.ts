// The transcript end to end: step labels and their facts, a group's title that says what it did and opens at its
// failed steps, repeated edits of one file as one row, subagent rows, thinking at each detail level, the edited-files
// card with Undo this turn (its dialog: what is restored, what cannot be and why, what is not tracked) and its
// refusals, output files, compaction from the session menu, a retry, the reply's actions and forks from a reply and
// from an earlier message.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import type { TranscriptDetail } from "../src/shared/ipc.ts";
import { launch, openedPaths, send, sidebar, startSession, transcript } from "./helpers.ts";

const box = (page: Page) => page.getByRole("textbox", { name: "Message" });

/** Sets the transcript detail level the way Settings › General will (S11): through main's request. */
async function detail(page: Page, level: TranscriptDetail) {
	await page.evaluate((value) => window.diffra.request("settings.setTranscriptDetail", { detail: value }), level);
}

test("names each step with what it works on, says what a group did, opens it at its failed steps, and shows a subagent with its calls", async () => {
	const { page, errors, close } = await launch({ settings: { defaultTools: ["+grep", "+find", "+ls"] } });
	await startSession(page, "steps");
	await expect(transcript(page).getByText("Steps done.")).toBeVisible();
	// Search and Find fail where ripgrep and fd are missing (the tests run offline), and the MCP and Tasks
	// calls fail here, with no MCP server and the todo tool inactive: the rows still name what each worked on.
	// The title counts the work by kind, in the order each kind first occurred, then the failures and the time.
	const group = transcript(page).getByRole("button", {
		name: /^Read 1 file, searched 3 times, ran 2 commands, used 1 other tool, made 1 MCP call, \d failed( · \d.*)?$/,
	});
	// A group with a failed step opens by itself, at every detail level; the user can close it and open it again.
	await expect(group).toHaveAttribute("aria-expanded", "true");
	await group.click();
	await expect(group).toHaveAttribute("aria-expanded", "false");
	await group.click();
	const step = (name: RegExp) => transcript(page).getByRole("button", { name });
	await expect(step(/^Read\s*hello\.txt:1-1$/)).toBeVisible();
	await expect(step(/^Search\s*\/hello\//)).toBeVisible();
	await expect(step(/^Find\s*\*\.txt/)).toBeVisible();
	await expect(step(/^List\s*\.$/)).toBeVisible();
	await expect(step(/^Command\s*echo steps\s*\d/)).toBeVisible();
	// A failed step says how long it took once that is a second; this one is quicker on most machines.
	await expect(step(/^Command\s*exit 3\s*exit 3(\s*\d+(\.\d)?s)?$/)).toBeVisible();
	await expect(step(/^Tasks\s*◐ 1 in progress · ○ 1 to do · ● 1 done/)).toBeVisible();
	await expect(step(/^MCP\s*github\s*create_issue title="Desktop: MCP page"/)).toBeVisible();
	// The failed steps are open, the ones that went well are not: only the failed command's output shows.
	const outputs = transcript(page).locator(".tli-out");
	await expect(outputs.filter({ hasText: "Command exited with code 3" })).toBeVisible();
	await expect(outputs.filter({ hasText: /^steps\s*$/ })).toHaveCount(0);
	await expect(step(/^Command\s*exit 3/)).toHaveAttribute("aria-expanded", "true");
	await step(/^Command\s*echo steps/).click();
	await expect(outputs.filter({ hasText: /^steps\s*$/ })).toBeVisible();
	await step(/^Command\s*exit 3/).click();
	await expect(outputs.filter({ hasText: "Command exited with code 3" })).toHaveCount(0);

	// A step that took a second or more says how long, also when it failed, and so does its group's title.
	await send(page, "run sleep 1.2; exit 4");
	const slow = transcript(page).getByRole("button", { name: /^Ran 1 command, 1 failed · \ds$/ });
	await expect(slow).toHaveAttribute("aria-expanded", "true", { timeout: 15_000 });
	await expect(step(/^Command\s*sleep 1\.2; exit 4\s*exit 4\s*\ds$/)).toBeVisible();
	await expect(page.getByRole("button", { name: "Send" })).toBeVisible({ timeout: 15_000 });

	await send(page, "delegate Review error handling");
	const agent = transcript(page).getByRole("region", { name: "Subagent Explore" });
	await expect(agent).toContainText("Review error handling");
	await expect(agent).toContainText(/done · \d/);
	await expect(transcript(page).getByText(/Tool result: Echo: Review error handling/)).toBeVisible();
	expect(errors).toEqual([]);
	await close();
});

test("highlights fenced code blocks once the highlighter is ready", async () => {
	const { page, errors, close } = await launch();
	await startSession(page, "code");
	const block = transcript(page).locator("pre.code").first();
	await expect(block).toContainText("export function listDone");
	await expect(block.locator("span[style]").first()).toBeVisible();
	const colors = await block
		.locator("span[style]")
		.evaluateAll((spans) => new Set(spans.map((span) => getComputedStyle(span).color)).size);
	expect(colors).toBeGreaterThan(2);
	await expect(transcript(page).locator("pre.code").nth(1).locator("span[style]").first()).toBeVisible();
	expect(errors).toEqual([]);
	await close();
});

test("shows thinking as the transcript detail level says, and opens every step at Verbose", async () => {
	const { page, errors, close } = await launch();
	await startSession(page, "think the ids");
	await expect(transcript(page).getByText("Thought about the ids.")).toBeVisible();
	// Normal: a thought with no steps around it is not shown.
	await expect(transcript(page).getByText(/Weighing the ids/)).toBeHidden();

	await detail(page, "thinking");
	const thought = transcript(page).getByRole("button", { name: /^Thought for \d/ });
	await expect(thought).toBeVisible();
	await expect(transcript(page).locator(".think-b.clamp")).toContainText("Weighing the ids.");
	await thought.click();
	await expect(transcript(page).locator(".think-b:not(.clamp)")).toContainText("the index is off by one");

	await send(page, "read hello.txt");
	await expect(transcript(page).getByText("The file says: hello from the file")).toBeVisible();
	await expect(transcript(page).getByRole("button", { name: "Read 1 file", exact: true })).toHaveAttribute(
		"aria-expanded",
		"false",
	);
	await detail(page, "verbose");
	const group = transcript(page).getByRole("button", { name: /^Read 1 file · \d/ });
	await expect(group).toHaveAttribute("aria-expanded", "true");
	await expect(transcript(page).locator(".tli-out")).toContainText("hello from the file");
	await detail(page, "normal");
	await expect(transcript(page).getByRole("button", { name: /Thought for/ })).toBeHidden();
	expect(errors).toEqual([]);
	await close();
});

test("undoes a turn's edits, says why it can't when a later turn or a change on disk is in the way", async () => {
	const { app, page, project, errors, close } = await launch();
	const hello = join(project, "hello.txt");
	await startSession(page, "edit hello.txt hello goodbye");
	const cards = transcript(page).getByRole("region", { name: "Files this turn edited" });
	await expect(cards).toHaveCount(1);
	await expect(cards.first()).toContainText("Edited 1 file");
	await expect(cards.first()).toContainText("hello.txt");
	await expect(cards.first()).toContainText("+1");
	expect(readFileSync(hello, "utf8")).toBe("goodbye from the file");
	// A file's path in the card opens its diff in the Changes pane.
	await cards.first().getByRole("button", { name: "hello.txt" }).click();
	await expect(
		page
			.getByRole("region", { name: "Side panel" })
			.getByRole("tabpanel", { name: "Changes" })
			.getByText("goodbye from the file"),
	).toBeVisible();
	// Undo says first what it will do; nothing is written until the dialog's Undo.
	await cards.first().getByRole("button", { name: "Undo this turn" }).click();
	const dialog = page.getByRole("dialog", { name: "Undo this turn?" });
	await expect(dialog.locator(".undo-file").first()).toHaveText(/hello\.txt\s*restored/);
	await expect(
		dialog.getByText("What shell commands change is not tracked and stays as it is. This turn ran no commands."),
	).toBeVisible();
	await dialog.getByRole("button", { name: "Cancel" }).click();
	await expect(dialog).toBeHidden();
	expect(readFileSync(hello, "utf8")).toBe("goodbye from the file");
	await cards.first().getByRole("button", { name: "Undo this turn" }).click();
	await dialog.getByRole("button", { name: "Undo this turn" }).click();
	await expect(dialog).toBeHidden();
	await expect(cards.first().getByText("Undone")).toBeVisible();
	expect(readFileSync(hello, "utf8")).toBe("hello from the file");

	await send(page, "edit hello.txt hello goodbye");
	await expect(cards).toHaveCount(2);
	await send(page, "edit hello.txt goodbye farewell");
	await expect(cards).toHaveCount(3);
	// A later turn changed the file: the dialog says so before anything is tried, and offers only Close.
	await cards.nth(1).getByRole("button", { name: "Undo this turn" }).click();
	await expect(dialog.getByText("Nothing can be restored")).toBeVisible();
	await expect(dialog.locator(".undo-file").first()).toHaveText(/hello\.txt\s*a later turn changed it/);
	await expect(dialog.getByRole("button", { name: "Undo this turn" })).toBeHidden();
	await dialog.getByRole("button", { name: "Close" }).click();
	// A change on disk is found only when the undo tries: the dialog then says which file.
	writeFileSync(hello, "changed by hand");
	await cards.nth(2).getByRole("button", { name: "Undo this turn" }).click();
	await dialog.getByRole("button", { name: "Undo this turn" }).click();
	await expect(dialog).toContainText("hello.txt changed after this turn.");
	await expect(dialog.getByRole("button", { name: "Close" })).toBeVisible();
	await dialog.getByRole("button", { name: "Close" }).click();
	expect(readFileSync(hello, "utf8")).toBe("changed by hand");

	// A document the turn created gets a card that opens it in a tab of the panel (files.spec.ts), not the system's app.
	await send(page, "write notes.md");
	const output = transcript(page).getByRole("region", { name: "Output: notes.md" });
	await expect(output).toContainText("new file · output");
	await output.getByRole("button", { name: "Open" }).click();
	const file = page.getByRole("region", { name: "Side panel" }).getByRole("tabpanel", { name: "File", exact: true });
	await expect(file.getByText("written by the agent")).toBeVisible();
	expect(await openedPaths(app)).toEqual([]);
	expect(errors).toEqual([]);
	await close();
});

test("compacts from the session menu, retries an overloaded request, and forks from a reply or a message", async () => {
	const { page, errors, close } = await launch({ settings: { compaction: { keepRecentTokens: 1 } } });
	await startSession(page, "first");
	await expect(transcript(page).getByText("Echo: first")).toBeVisible();
	await send(page, "read hello.txt");
	await expect(transcript(page).getByText("The file says: hello from the file")).toBeVisible();

	await page.getByRole("button", { name: "Session menu" }).click();
	await page.getByRole("menu", { name: "Session menu" }).getByRole("menuitem", { name: "Compact" }).click();
	// New messages wait while the context is compacted, and go out when it is done.
	await expect(page.getByText("Compacting context… new messages wait")).toBeVisible();
	await send(page, "third");
	await expect(page.getByRole("list", { name: "Waiting messages" })).toHaveText(/Queued\s*third/);
	const summary = transcript(page).getByText(/^Compacted from \d+(\.\d)?k? tokens$/);
	await expect(summary).toBeVisible();
	await expect(transcript(page).getByText("Echo: third")).toBeVisible();
	await expect(page.getByText("Compacting context… new messages wait")).toBeHidden();
	await transcript(page).getByRole("button", { name: "Show summary" }).click();
	await expect(transcript(page).getByText("Try Diffra Desktop end to end.").first()).toBeVisible();
	// The files the summarized messages read show as a list, not as the SDK's tags.
	await expect(transcript(page).getByText("Files read · 1")).toBeVisible();
	await expect(transcript(page).locator(".boxed .tag", { hasText: "hello.txt" })).toBeVisible();
	await expect(transcript(page).getByText(/<read-files>/)).toHaveCount(0);

	await send(page, "flaky");
	await expect(page.getByText(/529 overloaded · retrying \(1\/3\) in \ds/)).toBeVisible();
	await expect(transcript(page).getByText("Recovered after a retry.")).toBeVisible({ timeout: 15_000 });
	await expect(transcript(page).getByText("Retrying (1/3) in 2s · 529 overloaded")).toBeVisible();
	await expect(page.getByText(/retrying \(1\/3\)/)).toBeHidden();

	const replies = transcript(page).getByRole("button", { name: "Fork a new session from here" });
	await expect(transcript(page).getByRole("button", { name: "Copy reply" }).first()).toBeVisible();
	await replies.first().click();
	await expect(transcript(page).getByText("Echo: first")).toBeVisible();
	await expect(transcript(page).getByText("The file says: hello from the file")).toBeHidden();
	await expect(sidebar(page).getByRole("button", { name: "first" })).toHaveCount(2);

	await page.getByRole("button", { name: "Session menu" }).click();
	await page
		.getByRole("menu", { name: "Session menu" })
		.getByRole("menuitem", { name: "Fork from a message…" })
		.click();
	const dialog = page.getByRole("dialog", { name: "Fork from a message" });
	await dialog.getByRole("option", { name: "first" }).click();
	await expect(dialog).toBeHidden();
	await expect(box(page)).toHaveValue("first");
	await expect(transcript(page).locator(".umsg")).toHaveCount(0);
	expect(errors).toEqual([]);
	await close();
});

test("undo's dialog lists what it would restore, what a later turn blocks and the commands it does not track", async () => {
	const { page, project, errors, close } = await launch();
	await startSession(page, "turn-files a.txt b.txt");
	const cards = transcript(page).getByRole("region", { name: "Files this turn edited" });
	await expect(cards).toHaveCount(1);
	await send(page, "edit a.txt first changed");
	await expect(cards).toHaveCount(2);
	await cards.first().getByRole("button", { name: "Undo this turn" }).click();
	const dialog = page.getByRole("dialog", { name: "Undo this turn?" });
	await expect(dialog.getByText("Nothing can be restored")).toBeVisible();
	await expect(dialog.getByRole("heading", { name: "Could be restored on its own" })).toBeVisible();
	await expect(dialog.getByRole("heading", { name: "Can't be restored" })).toBeVisible();
	await expect(dialog.getByRole("heading", { name: "Not tracked" })).toBeVisible();
	await expect(dialog.locator(".undo-file")).toHaveText([
		/b\.txt\s*deleted again/,
		/a\.txt\s*a later turn changed it/,
		"echo built > build.log",
	]);
	await expect(dialog.getByRole("button", { name: "Undo this turn" })).toBeHidden();
	await dialog.getByRole("button", { name: "Close" }).click();
	expect(readFileSync(join(project, "b.txt"), "utf8")).toBe("first version\n");
	expect(errors).toEqual([]);
	await close();
});

test("shows consecutive edits of one file as one row with the sums, opening to each diff; a failed edit keeps its row", async () => {
	const { page, project, errors, close } = await launch();
	writeFileSync(join(project, "list.txt"), "one\ntwo\nthree\n");
	await startSession(page, "edit-thrice list.txt");
	await expect(transcript(page).getByText(/^The tool failed:/)).toBeVisible();
	// The failed edit opens the group by itself.
	const group = transcript(page).locator(".tlg").first();
	await expect(group.locator(".tlg-h")).toHaveAttribute("aria-expanded", "true");
	const rows = group.locator(".tlg-b > .tli-wrap");
	await expect(rows).toHaveCount(2);
	await expect(rows.first()).toHaveAttribute("data-status", "done");
	await expect(rows.first().locator(".tli .ic.ok svg")).toBeVisible();
	await expect(rows.first().locator(".tli")).toHaveText(/^Edit\s*list\.txt\s*×3\s*\+4\s*−3/);
	await expect(rows.nth(1)).toHaveAttribute("data-status", "failed");
	await rows
		.first()
		.getByRole("button", { name: /^Edit list\.txt ×3/ })
		.click();
	await expect(rows.first().locator(".tli-edit-h")).toHaveText([
		/Edit 1\s*\+1\s*−1/,
		/Edit 2\s*\+2\s*−1/,
		/Edit 3\s*\+1\s*−1/,
	]);
	await expect(rows.first().locator(".tli-diff")).toHaveCount(3);
	expect(readFileSync(join(project, "list.txt"), "utf8")).toBe("ONE\nTWO\nTWO\nTHREE\n");
	expect(errors).toEqual([]);
	await close();
});
