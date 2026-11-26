// The Changes pane end to end, in a git repository the test makes in its folder (and a bare repository as its
// remote): opening it from the pill over the composer, from Diffra's show_pane, from Review on a turn's card,
// from the overview card and with its shortcut; switching scopes; staging one hunk and reverting another; review
// comments sent as one message; committing with a drafted message, committing and pushing, and committing and
// opening a pull request with the fake gh, whose checks show in Changes and in the overview card; and the error states
// for no repository, no author, no remote, and gh signed out (with its sign-in terminal) or missing. No test
// reaches GitHub.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type ElectronApplication, expect, type Page, test } from "@playwright/test";
import {
	git,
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
const tab = (page: Page, name: string) => panel(page).getByRole("tab", { name });
const changes = (page: Page) => panel(page).getByRole("tabpanel", { name: "Changes" });
const comparison = (page: Page) => panel(page).getByRole("region", { name: "Compare changes" });
const compare = (page: Page, file: string) => changes(page).getByRole("button", { name: file, exact: true }).click();

const TODO = [
	"export function listDone(todos) {",
	"\treturn todos.filter((todo) => !todo.done);",
	"}",
	...Array.from({ length: 20 }, (_, index) => `// note ${index + 1}`),
	"export const LIMIT = 10;",
	"",
].join("\n");

/** Makes the project a repository on `main` with one commit of src/todo.js and hello.txt. */
function repository(dir: string, project: string): void {
	mkdirSync(join(project, "src"));
	writeFileSync(join(project, "src", "todo.js"), TODO);
	git(dir, project, "init", "-q", "-b", "main");
	git(dir, project, "add", ".");
	git(dir, project, "commit", "-q", "-m", "first");
}

/** Picks a scope from the scope menu. */
async function scope(page: Page, name: string): Promise<void> {
	await changes(page).getByRole("button", { name: /▾$/ }).click();
	await page.getByRole("menuitemradio", { name: new RegExp(`^${name}`) }).click();
	await expect(changes(page).getByRole("button", { name: new RegExp(`^${name}`) })).toBeVisible();
}

/** Opens the commit dialog, writes the message (empty: Diffra drafts it), picks what follows, and commits. */
async function commit(page: Page, message: string, after: "Commit" | "Commit and push" | "Commit and open PR") {
	await changes(page).getByRole("button", { name: "Commit…" }).click();
	const dialog = page.getByRole("dialog", { name: "Commit" });
	await dialog.getByRole("textbox", { name: "Message" }).fill(message);
	await dialog
		.getByRole("group", { name: "After the commit" })
		.getByRole("button", { name: after, exact: true })
		.click();
	await dialog.locator(".dlg-f").getByRole("button", { name: after, exact: true }).click();
	await expect(dialog).toBeHidden();
}

function fakeGh(app: ElectronApplication, mode: "signed-in" | "signed-out" | "missing"): Promise<void> {
	return app.evaluate((_electron, value) => {
		const gh = (globalThis as { diffraE2eGh?: { mode: string } }).diffraE2eGh;
		if (gh) gh.mode = value;
	}, mode);
}

test("reviews Diffra's edits: the pill and show_pane open Changes, scopes switch, a hunk is staged and one reverted, comments go out as one message", async () => {
	const { page, errors, close, dir, project } = await launch();
	repository(dir, project);
	await startSession(page, "edit src/todo.js !todo.done todo.done slowly");
	// While the run goes on, the pill over the composer opens Changes.
	await page.getByRole("button", { name: /1 file changed/ }).click();
	await expect(tab(page, "Changes")).toHaveAttribute("aria-selected", "true");
	await expect(changes(page).getByRole("list", { name: "Changed files" })).toContainText("src/todo.js");
	await compare(page, "src/todo.js");
	await expect(comparison(page).getByText("return todos.filter((todo) => todo.done);")).toBeVisible();
	// The pill goes when the run ends.
	await expect(page.getByRole("button", { name: /1 file changed/ })).toBeHidden({ timeout: 15_000 });

	// Diffra opens Changes itself: behind the tab on screen, with a dot.
	await openPane(page, "Side task");
	await send(page, "show changes");
	await expect(tab(page, "Changes").getByRole("img", { name: "Opened by Diffra" })).toBeVisible();
	await tab(page, "Changes").click();
	await send(page, "edit src/todo.js LIMIT MAX_ITEMS");
	await expect(transcript(page).getByRole("button", { name: "Review", exact: true })).toHaveCount(2);
	await scope(page, "Last turn");
	await compare(page, "src/todo.js");
	await expect(comparison(page).getByText("export const MAX_ITEMS = 10;")).toBeVisible();
	await expect(comparison(page).getByRole("button", { name: "Stage hunk" })).toHaveCount(0);
	await tab(page, "Changes").click();
	await scope(page, "Staged");
	await expect(changes(page).getByText("Nothing staged.")).toBeVisible();
	await scope(page, "Uncommitted");

	// Stage the first hunk: the file is partly staged, its hunks act under Unstaged and Staged.
	await compare(page, "src/todo.js");
	await expect(comparison(page).getByRole("button", { name: "Stage hunk" })).toHaveCount(2);
	await comparison(page).getByRole("button", { name: "Stage hunk" }).first().click();
	await expect(comparison(page).getByText(/^Partly staged/)).toBeVisible();
	await tab(page, "Changes").click();
	await expect(changes(page).getByRole("checkbox", { name: "Stage src/todo.js" })).toHaveJSProperty(
		"indeterminate",
		true,
	);
	expect(git(dir, project, "diff", "--cached")).toContain("+\treturn todos.filter((todo) => todo.done);");
	await scope(page, "Unstaged");
	await compare(page, "src/todo.js");
	await comparison(page).getByRole("button", { name: "Revert hunk" }).click();
	await page
		.getByRole("dialog", { name: "Revert this hunk of todo.js?" })
		.getByRole("button", { name: "Revert" })
		.click();
	await expect(comparison(page).getByText("This file has no changes here any more.")).toBeVisible();
	await tab(page, "Changes").click();
	await expect(changes(page).getByText("Nothing unstaged.")).toBeVisible();
	const onDisk = readFileSync(join(project, "src", "todo.js"), "utf8");
	expect(onDisk).toContain("export const LIMIT = 10;");
	expect(onDisk).toContain("todos.filter((todo) => todo.done)");

	// A comment on the changed line, then sent to Diffra as one message.
	await scope(page, "Staged");
	await compare(page, "src/todo.js");
	await comparison(page).getByRole("button", { name: "Comment on line 2" }).last().click();
	await comparison(page).getByPlaceholder("Leave a comment for Diffra").fill("Keep the negation.");
	await comparison(page).getByRole("button", { name: "Add comment" }).click();
	await comparison(page).getByRole("button", { name: "Send comments to Diffra" }).click();
	const message = transcript(page).locator(".umsg").filter({ hasText: "1 review comment · todo.js" });
	await expect(message).toContainText("src/todo.js:2");
	await expect(message).toContainText("Keep the negation.");
	await expect(comparison(page).getByText("sent", { exact: true })).toBeVisible();
	await expect(comparison(page).getByRole("button", { name: "Send comments to Diffra" })).toBeDisabled();
	expect(errors).toEqual([]);
	await close();
});

test("commits with a drafted message, commits and pushes, and opens a pull request whose checks show in Changes and the overview card", async () => {
	const { app, page, errors, close, dir, project } = await launch();
	repository(dir, project);
	const remote = join(dir, "remote.git");
	git(dir, dir, "init", "-q", "--bare", "-b", "main", remote);
	git(dir, project, "remote", "add", "origin", remote);
	git(dir, project, "push", "-q", "-u", "origin", "main");
	git(dir, project, "checkout", "-q", "-b", "feature");

	await startSession(page, "edit src/todo.js !todo.done todo.done");
	await transcript(page).getByRole("button", { name: "Review" }).click();
	await expect(comparison(page).getByText("This turn · Before → After")).toBeVisible();
	await openPane(page, "Changes");
	await changes(page).getByRole("button", { name: "Commit…" }).click();
	const dialog = page.getByRole("dialog", { name: "Commit" });
	await expect(dialog.getByText("⎇ feature → origin/feature")).toBeVisible();
	// Nothing was staged: the unstaged file goes in, and an empty message is drafted by the fast model.
	await expect(dialog.getByRole("checkbox", { name: "Include 1 unstaged file" })).toBeChecked();
	await dialog.locator(".dlg-f").getByRole("button", { name: "Commit" }).click();
	await expect(changes(page).getByText(/^Committed [0-9a-f]{7} · feat: list done todos$/)).toBeVisible();
	expect(git(dir, project, "log", "-1", "--format=%s").trim()).toBe("feat: list done todos");
	await expect(changes(page).getByText("No uncommitted changes.")).toBeVisible();

	await send(page, "edit src/todo.js LIMIT MAX_ITEMS");
	await expect(changes(page).getByRole("button", { name: "src/todo.js", exact: true })).toBeVisible();
	await commit(page, "refactor: rename the limit", "Commit and push");
	await expect(changes(page).getByText("Pushed to origin/feature")).toBeVisible();
	expect(git(dir, remote, "log", "-1", "--format=%s", "feature").trim()).toBe("refactor: rename the limit");

	await send(page, "write docs.md");
	await expect(changes(page).getByRole("list", { name: "Changed files" })).toContainText("docs.md");
	await commit(page, "", "Commit and open PR");
	await expect(changes(page).getByText("Opened pull request #57")).toBeVisible();
	const card = changes(page).getByRole("region", { name: "Pull request #57" });
	await expect(card).toContainText("#57 feat: list done todos");
	await expect(card).toContainText("3/4 checks");
	await expect(card).toContainText("✕ check (ubuntu)");
	await expect(card).toContainText("tsc: 'collapsible' does not exist");
	await card.getByRole("link", { name: "Open on GitHub" }).click();
	await expect.poll(() => openedLinks(app)).toContain("https://github.com/e2e/project/pull/57");
	await card.getByRole("button", { name: "Ask Diffra to fix" }).click();
	await expect(
		transcript(page)
			.getByText(/^These checks failed on pull request #57: check \(ubuntu\)/)
			.first(),
	).toBeVisible();

	// The overview card's Environment: the pull request too, and Commit or push… back to Changes with the dialog.
	// The card needs the conversation's room, which the panel has while it shows.
	await titleButton(page, "Panel").click();
	await openOverview(page);
	const environment = overview(page).getByRole("region", { name: "Environment" });
	await expect(environment).toContainText("feature");
	await expect(environment.getByRole("region", { name: "Pull request #57" })).toContainText("3/4 checks");
	await environment.getByRole("button", { name: "Commit or push…" }).click();
	await expect(tab(page, "Changes")).toHaveAttribute("aria-selected", "true");
	await expect(page.getByRole("dialog", { name: "Commit" })).toBeVisible();
	await page.getByRole("dialog", { name: "Commit" }).getByRole("button", { name: "Cancel" }).click();
	expect(errors).toEqual([]);
	await close();
});

test("opens a committed turn's exact comparison and switches to the live file without losing a draft", async () => {
	const { page, errors, close, dir, project } = await launch();
	repository(dir, project);
	await startSession(page, "edit src/todo.js LIMIT MAX_ITEMS");
	const cards = transcript(page).getByRole("region", { name: "Files this turn edited" });
	await expect(cards).toHaveCount(1);
	git(dir, project, "add", ".");
	git(dir, project, "commit", "-q", "-m", "rename limit");
	await send(page, "edit src/todo.js MAX_ITEMS FINAL_LIMIT");
	await expect(cards).toHaveCount(2);
	const first = cards.first();
	await first.getByRole("button", { name: "src/todo.js", exact: true }).click();
	const editor = panel(page).getByRole("textbox", { name: "Edit src/todo.js" });
	await expect(editor).toContainText("export const FINAL_LIMIT = 10;");
	await editor.press("End");
	await page.keyboard.insertText(" // draft");
	await expect(editor).toContainText("// draft");
	await first.getByRole("button", { name: "Review", exact: true }).click();
	await expect(comparison(page).getByText("This turn · Before → After")).toBeVisible();
	await expect(comparison(page).locator(".dl.add")).toContainText("export const MAX_ITEMS = 10;");
	await expect(comparison(page)).not.toContainText("FINAL_LIMIT");
	await expect(comparison(page)).not.toContainText("// draft");
	await comparison(page).getByRole("button", { name: "Current file" }).click();
	await expect(editor).toContainText("// draft");
	await expect(editor).toContainText("export const FINAL_LIMIT = 10;");
	await expect(tab(page, "todo.js")).toHaveCount(1);
	expect(errors).toEqual([]);
	await close();
});

test("without a repository the pane shows the picked file's diff from the session's own record", async () => {
	const { page, errors, close } = await launch();
	await startSession(page, "edit hello.txt hello goodbye");
	await expect(
		transcript(page)
			.getByText(/hello\.txt/)
			.first(),
	).toBeVisible();
	await openOverview(page);
	await overview(page).getByRole("button", { name: "Changes in hello.txt" }).click();
	await expect(comparison(page).getByText("goodbye from the file")).toBeVisible();
	await expect(comparison(page).getByText("This turn · Before → After")).toBeVisible();
	// The file opens directly in compare mode, without visiting the list or Git.
	await expect(changes(page).getByRole("list", { name: "Changed files" })).toHaveCount(0);
	await expect(changes(page).getByRole("button", { name: "Commit…" })).toHaveCount(0);
	await expect(changes(page).getByText("This folder isn't a git repository.")).toHaveCount(0);
	await expect(changes(page).getByRole("button", { name: "Create a repository" })).toHaveCount(0);
	expect(errors).toEqual([]);
	await close();
});

test("explains what stops a commit, a push or a pull request: no repository, no author, no remote, gh signed out or missing", async () => {
	const { app, page, errors, close, dir, project } = await launch();
	await startSession(page, "hello");
	await expect(transcript(page).getByText("Echo: hello")).toBeVisible();
	// Ctrl Shift D (⌘ Shift D on macOS) opens Changes.
	await page.keyboard.press(process.platform === "darwin" ? "Meta+Shift+D" : "Control+Shift+D");
	await expect(changes(page).getByText("This folder isn't a git repository.")).toHaveCount(0);
	await expect(changes(page).getByText("No file changes yet.")).toBeVisible();
	// The pane has no button for it: the repository is made outside, and the pane reads again as the window gains focus.
	git(dir, project, "init", "-q", "-b", "main");
	await page.evaluate(() => window.dispatchEvent(new Event("focus")));
	await expect(changes(page).getByRole("list", { name: "Changed files" })).toContainText("hello.txt");

	// git does not know the author until the name and email are set.
	writeFileSync(join(dir, "gitconfig"), "[user]\n\tuseConfigOnly = true\n");
	await commit(page, "first", "Commit");
	await expect(changes(page).getByRole("alert")).toContainText("Commit failed: Git does not know who you are.");
	await changes(page).getByRole("button", { name: "Set name and email…" }).click();
	const identity = page.getByRole("dialog", { name: "Set name and email" });
	await identity.getByRole("textbox", { name: "Name" }).fill("Ada");
	await identity.getByRole("textbox", { name: "Email" }).fill("ada@example.invalid");
	await identity.getByRole("button", { name: "Save" }).click();
	await commit(page, "first", "Commit");
	await expect(changes(page).getByText(/^Committed [0-9a-f]{7} · first$/)).toBeVisible();

	// No remote: the commit stays; Add remote… pushes once the remote is there.
	await send(page, "write docs.md");
	await expect(changes(page).getByRole("list", { name: "Changed files" })).toContainText("docs.md");
	await commit(page, "docs", "Commit and push");
	await expect(changes(page).getByRole("alert")).toContainText("No remote to push to. The commit is saved locally.");
	const remote = join(dir, "remote.git");
	git(dir, dir, "init", "-q", "--bare", remote);
	await changes(page).getByRole("button", { name: "Add remote…" }).click();
	const adding = page.getByRole("dialog", { name: "Add remote" });
	await adding.getByRole("textbox", { name: "URL" }).fill(remote);
	await adding.getByRole("button", { name: "Add" }).click();
	await expect(changes(page).getByText(/^Pushed to origin\//)).toBeVisible();

	// Pull requests need gh signed in, and gh at all.
	git(dir, project, "checkout", "-q", "-b", "feature");
	await fakeGh(app, "signed-out");
	await send(page, "edit hello.txt hello goodbye");
	await expect(changes(page).getByRole("button", { name: "hello.txt", exact: true })).toBeVisible();
	await commit(page, "goodbye", "Commit and open PR");
	await expect(changes(page).getByRole("alert")).toContainText("gh is not signed in.");
	// Signing in opens a terminal that runs gh auth login: the test entry's fake gh, never the real one.
	await changes(page).getByRole("button", { name: "Open a terminal with gh auth login" }).click();
	const terminal = panel(page).getByRole("tabpanel", { name: "Terminal" });
	await expect(terminal.getByRole("region", { name: /^Terminal / })).toContainText("fake gh: auth login");
	await tab(page, "Changes").click();
	await fakeGh(app, "missing");
	await send(page, "edit hello.txt goodbye farewell");
	await expect(changes(page).getByRole("button", { name: "hello.txt", exact: true })).toBeVisible();
	await commit(page, "farewell", "Commit and open PR");
	await expect(changes(page).getByRole("alert")).toContainText("The GitHub CLI isn't installed.");
	await expect(changes(page).getByRole("link", { name: "Get gh" })).toBeVisible();
	expect(errors).toEqual([]);
	await close();
});
