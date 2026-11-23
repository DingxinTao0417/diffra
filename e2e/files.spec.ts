// The Files pane end to end, in the test's own project folder: the shortcut, the tree with git's status and the
// ignored files dimmed, folders that open as needed, name search, a file highlighted; Files at a line from a step's
// file link, a path in a reply and Diffra's show_pane (offered, not shown, while the user reads another file); a path
// outside the folder refused; Mention, Copy path, Reveal and Open in editor (recorded, never started), also from the
// Changes pane, and a terminal editor (the test entry's fake nano) in a Terminal tab; image, PDF, large and binary
// files; "Diffra just edited this file" and a file reloading when it changes on disk; a palette file result and a
// turn's document opening in Files.
import { realpathSync, writeFileSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { copiedTexts, git, launch, revealedPaths, send, startedEditors, startSession, transcript } from "./helpers.ts";

const panel = (page: Page) => page.getByRole("region", { name: "Side panel" });
const files = (page: Page) => panel(page).getByRole("tabpanel", { name: "Files" });
const tree = (page: Page) => files(page).getByRole("list", { name: "Files in the folder" });
const row = (page: Page, name: string) =>
	tree(page)
		.getByRole("listitem")
		.filter({ hasText: new RegExp(`^[▸▾ ]*${name}`) });
const entry = (page: Page, name: string) => tree(page).getByRole("button", { name, exact: true });
const viewer = (page: Page) => files(page).locator(".fview");
const marked = (page: Page) => viewer(page).locator(".dl.hl");
const shortcut = process.platform === "darwin" ? "Meta+Shift+E" : "Control+Shift+E";

const TODO = Array.from({ length: 30 }, (_, index) => `export const line${index + 1} = ${index + 1};`).join("\n");

async function writeProject(project: string, paths: Record<string, string | Buffer>): Promise<void> {
	for (const [path, content] of Object.entries(paths)) {
		await mkdir(join(project, path, ".."), { recursive: true });
		writeFileSync(join(project, path), content);
	}
}

test("opens with its shortcut: the tree with git's status and ignored files dimmed, name search, a file highlighted", async () => {
	const { page, dir, project, errors, close } = await launch();
	await writeProject(project, {
		"src/todo.js": `${TODO}\n`,
		"src/store.js": "export function save() {}\n",
		".gitignore": "node_modules/\n.env.local\n",
		"node_modules/left-pad/index.js": "module.exports = 1;\n",
		".env.local": "KEY=1\n",
	});
	git(dir, project, "init", "-q", "-b", "main");
	git(dir, project, "add", ".");
	git(dir, project, "commit", "-q", "-m", "first");
	writeFileSync(join(project, "src", "todo.js"), `${TODO}\n// changed\n`);
	writeFileSync(join(project, "notes.md"), "# Notes\n");
	await startSession(page, "hello");
	await expect(transcript(page).getByText("Echo: hello")).toBeVisible();

	await page.keyboard.press(shortcut);
	await expect(panel(page).getByRole("tab", { name: "Files" })).toHaveAttribute("aria-selected", "true");
	await expect(files(page).getByText("Pick a file to read it here.")).toBeVisible();
	await expect(tree(page).getByText("project", { exact: true })).toBeVisible();
	// Ignored entries are dimmed; new files carry git's status.
	await expect(row(page, "node_modules")).toHaveClass(/faint/);
	await expect(row(page, ".env.local")).toHaveClass(/faint/);
	await expect(row(page, "notes.md")).not.toHaveClass(/faint/);
	await expect(row(page, "notes.md").getByTitle("New file, not tracked by git yet")).toHaveText("A");
	// Folders read their entries as they open.
	await expect(entry(page, "todo.js")).toBeHidden();
	await expect(entry(page, "src")).toHaveAttribute("aria-expanded", "false");
	await entry(page, "src").click();
	await expect(entry(page, "src")).toHaveAttribute("aria-expanded", "true");
	await expect(row(page, "todo.js").getByTitle("Modified")).toHaveText("M");
	await entry(page, "node_modules").click();
	await expect(row(page, "left-pad")).toHaveClass(/faint/);

	await entry(page, "todo.js").click();
	await expect(viewer(page).getByText("src/todo.js", { exact: true })).toBeVisible();
	await expect(viewer(page).getByText("read only")).toBeVisible();
	await expect(viewer(page).locator(".dl", { hasText: "export const line12 = 12;" })).toBeVisible();
	// shiki colors the code once it is ready.
	await expect(viewer(page).locator(".dl span[style]").first()).toBeVisible();
	await expect(entry(page, "todo.js")).toHaveAttribute("aria-current", "true");

	// Name search takes the tree's place while it has text; Enter opens the first file.
	const search = files(page).getByRole("textbox", { name: "Search files" });
	await search.fill("store");
	const results = files(page).getByRole("list", { name: "Files whose names match" });
	await expect(results.getByRole("button", { name: /store\.js/ })).toBeVisible();
	await search.press("Enter");
	await expect(viewer(page).getByText("src/store.js", { exact: true })).toBeVisible();
	await search.fill("nothing-like-it");
	await expect(results.getByText("No file names match.")).toBeVisible();
	await search.press("Escape");
	await expect(tree(page)).toBeVisible();
	await files(page).getByRole("button", { name: "Collapse all" }).click();
	await expect(entry(page, "src")).toHaveAttribute("aria-expanded", "false");
	expect(errors).toEqual([]);
	await close();
});

test("opens Files at a line from a step's file, a path in a reply and show_pane, and refuses a path outside the folder", async () => {
	const { page, dir, project, errors, close } = await launch();
	await writeProject(project, { "src/todo.js": `${TODO}\n` });
	writeFileSync(join(dir, "outside.txt"), "not for the pane");
	await startSession(page, "read src/todo.js");
	await expect(transcript(page).getByText(/^The file says: export const line1 = 1;/)).toBeVisible();
	await transcript(page).getByRole("button", { name: "Ran 1 tool" }).click();
	// The step's row still opens in place; its file is a link of its own.
	await expect(transcript(page).getByRole("button", { name: /^Read\s*todo\.js$/ })).toBeVisible();
	await transcript(page).getByRole("button", { name: "todo.js", exact: true }).click();
	await expect(panel(page).getByRole("tab", { name: "Files" })).toHaveAttribute("aria-selected", "true");
	await expect(viewer(page).getByText("src/todo.js", { exact: true })).toBeVisible();

	// A path in a reply opens at its line, marked and scrolled to.
	await send(page, "see `src/todo.js:24` and [lines 26-27](src/todo.js#L26-L27)");
	await transcript(page).getByRole("button", { name: "src/todo.js:24" }).click();
	await expect(marked(page)).toHaveCount(1);
	await expect(marked(page)).toContainText("export const line24 = 24;");
	await expect(marked(page)).toBeInViewport();
	await transcript(page).getByRole("button", { name: "lines 26-27" }).click();
	await expect(marked(page)).toHaveCount(2);
	await expect(marked(page).first()).toContainText("line26");

	// While the user reads a file here, the file Diffra shows is offered instead of replacing it.
	await send(page, "show-file src/todo.js 20");
	const pointed = files(page).getByText("Diffra points to src/todo.js:20");
	await expect(pointed).toBeVisible();
	await expect(marked(page).first()).toContainText("line26");
	await files(page).getByRole("button", { name: "Show", exact: true }).click();
	await expect(pointed).toBeHidden();
	await expect(marked(page)).toHaveCount(1);
	await expect(marked(page)).toContainText("export const line20 = 20;");
	// With another pane on screen, the file shows in Files behind it, with a dot.
	await panel(page).getByRole("tab", { name: "Monitor" }).click();
	await send(page, "show-file hello.txt 1");
	await expect(transcript(page).getByText(/The Files pane shows hello\.txt at line 1/)).toBeVisible();
	await expect(panel(page).getByRole("tab", { name: "Monitor" })).toHaveAttribute("aria-selected", "true");
	await expect(
		panel(page).getByRole("tab", { name: "Files" }).getByRole("img", { name: "Opened by Diffra" }),
	).toBeVisible();
	await panel(page).getByRole("tab", { name: "Files" }).click();
	await expect(viewer(page).getByText("hello.txt", { exact: true })).toBeVisible();
	await expect(marked(page)).toContainText("hello from the file");

	// Outside the session's folder: show_pane fails, a link says why, and Files keeps its file.
	await send(page, "show-file ../outside.txt");
	await expect(transcript(page).getByText(/^The tool failed: .*outside the session's folder/)).toBeVisible();
	await send(page, "and `../outside.txt` too");
	await transcript(page).getByRole("button", { name: "../outside.txt" }).click();
	await expect(page.getByRole("alert").filter({ hasText: "outside the session's folder" })).toBeVisible();
	await expect(viewer(page).getByText("hello.txt", { exact: true })).toBeVisible();
	expect(errors).toEqual([]);
	await close();
});

test("Mention, Copy path, Reveal and Open in editor, recorded; Open in editor from Changes too", async () => {
	const { app, page, dir, project, errors, close } = await launch({ settings: { externalEditor: "code --wait" } });
	git(dir, project, "init", "-q", "-b", "main");
	git(dir, project, "add", ".");
	git(dir, project, "commit", "-q", "-m", "first");
	const hello = realpathSync.native(join(project, "hello.txt"));
	await startSession(page, "hello");
	await expect(transcript(page).getByText("Echo: hello")).toBeVisible();
	await page.keyboard.press(shortcut);
	await entry(page, "hello.txt").click();
	await viewer(page).getByRole("button", { name: "Mark line 1" }).click();
	await expect(marked(page)).toHaveCount(1);

	await viewer(page).getByRole("button", { name: "@ Mention" }).click();
	await expect(page.getByRole("textbox", { name: "Message" })).toHaveValue("@hello.txt:1 ");
	await expect(page.getByRole("textbox", { name: "Message" })).toBeFocused();
	await viewer(page).getByRole("button", { name: "Copy path" }).click();
	await expect(viewer(page).getByRole("button", { name: "Copied" })).toBeVisible();
	await expect.poll(() => copiedTexts(app)).toEqual([hello]);
	await viewer(page)
		.getByRole("button", { name: process.platform === "darwin" ? "Reveal in Finder" : "Reveal in Explorer" })
		.click();
	await expect.poll(() => revealedPaths(app)).toEqual([hello]);

	// The file and its line are arguments of their own; the editor's own stay as the setting has them.
	await viewer(page).getByRole("button", { name: "Open in editor", exact: true }).click();
	await expect
		.poll(() => startedEditors(app))
		.toEqual([{ program: "code", args: ["--wait", "--goto"], target: `${hello}:1`, cwd: project }]);
	await viewer(page).getByRole("button", { name: "More ways to open" }).click();
	const menu = page.getByRole("menu", { name: "More ways to open" });
	await expect(menu.getByText("code --wait · Settings › General")).toBeVisible();
	await expect(menu.getByRole("menuitem", { name: /Open with the default app/ })).toHaveCount(0);
	await menu.getByRole("menuitem", { name: "Open the folder in editor" }).click();
	await expect
		.poll(async () => (await startedEditors(app))?.at(-1))
		.toEqual({ program: "code", args: ["--wait"], target: realpathSync.native(project), cwd: project });

	// The Changes pane opens a changed file in the editor at its first changed line.
	writeFileSync(join(project, "hello.txt"), "hello from the file\nand a second line\n");
	await page.keyboard.press(process.platform === "darwin" ? "Meta+Shift+D" : "Control+Shift+D");
	const changes = panel(page).getByRole("tabpanel", { name: "Changes" });
	// The diff is in, so the editor opens at its first changed line.
	await expect(changes.getByText("and a second line")).toBeVisible();
	await changes.getByRole("button", { name: "Open in editor" }).click();
	await expect
		.poll(async () => (await startedEditors(app))?.at(-1))
		.toEqual({ program: "code", args: ["--wait", "--goto"], target: `${hello}:1`, cwd: project });
	expect(errors).toEqual([]);
	await close();
});

test("opens a terminal editor in a Terminal tab of the session", async () => {
	// No editor set: the test entry's $VISUAL, a fake nano that prints what it was given.
	const { app, page, errors, close } = await launch();
	await startSession(page, "hello");
	await expect(transcript(page).getByText("Echo: hello")).toBeVisible();
	await page.keyboard.press(shortcut);
	await entry(page, "hello.txt").click();
	await viewer(page).getByRole("button", { name: "Mark line 1" }).click();
	await viewer(page).getByRole("button", { name: "More ways to open" }).click();
	await expect(page.getByRole("menu").getByText(/fake-editor\/nano' · in a Terminal tab$/)).toBeVisible();
	await page.keyboard.press("Escape");
	await viewer(page).getByRole("button", { name: "Open in editor", exact: true }).click();
	await expect(panel(page).getByRole("tab", { name: "Terminal" })).toHaveAttribute("aria-selected", "true");
	const terminal = panel(page).getByRole("tabpanel", { name: "Terminal" });
	await expect(terminal.getByRole("tab", { name: "nano" })).toHaveAttribute("aria-selected", "true");
	await expect(terminal.locator(".xterm-rows")).toContainText("fake nano: +1");
	await expect(terminal.locator(".xterm-rows")).toContainText("hello.txt");
	expect(await startedEditors(app)).toEqual([]);
	expect(errors).toEqual([]);
	await close();
});

test("previews an image and a PDF, shows the first 2,000 lines of a large file, and names a binary one", async () => {
	const { page, project, errors, close } = await launch();
	const png = Buffer.from(
		"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
		"base64",
	);
	await writeProject(project, {
		"docs/shot.png": png,
		"docs/manual.pdf":
			"%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[]/Count 0>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n",
		"dist/bundle.js": Array.from({ length: 30_000 }, (_, index) => `var a${index} = ${index}; // filler filler`).join(
			"\n",
		),
		"bin/tool.exe": Buffer.from([0x4d, 0x5a, 0x00, 0x00, 0x03]),
	});
	await startSession(page, "hello");
	await expect(transcript(page).getByText("Echo: hello")).toBeVisible();
	await page.keyboard.press(shortcut);
	await entry(page, "docs").click();
	await entry(page, "shot.png").click();
	await expect(viewer(page).getByRole("img", { name: "docs/shot.png" })).toBeVisible();
	await expect(viewer(page).getByText(/^image · \d+ B$/)).toBeVisible();
	await entry(page, "manual.pdf").click();
	const pdf = viewer(page).locator('iframe[title="docs/manual.pdf"]');
	await expect(pdf).toBeVisible();
	await expect(pdf).toHaveAttribute("src", /^blob:/);
	await viewer(page).getByRole("button", { name: "More ways to open" }).click();
	await expect(page.getByRole("menuitem", { name: "Open with the default app" })).toBeVisible();
	await page.keyboard.press("Escape");

	await entry(page, "dist").click();
	await entry(page, "bundle.js").click();
	await expect(viewer(page).getByText("Too large to preview here.")).toBeVisible();
	await viewer(page).getByRole("button", { name: "Show first 2,000 lines" }).click();
	await expect(viewer(page).locator(".dl", { hasText: "var a1999 = 1999;" })).toHaveCount(1);
	await expect(viewer(page).locator(".dl", { hasText: "var a2000 = 2000;" })).toHaveCount(0);
	await expect(viewer(page).getByText(/^The first 2,000 lines/)).toBeAttached();

	await entry(page, "bin").click();
	await entry(page, "tool.exe").click();
	await expect(viewer(page).getByText(/^No preview: images and PDFs preview/)).toBeVisible();
	await expect(viewer(page).getByText("binary · 5 B")).toBeVisible();
	expect(errors).toEqual([]);
	await close();
});

test("says Diffra just edited the file, and reloads the file and the tree when they change on disk", async () => {
	const { page, project, errors, close } = await launch();
	await startSession(page, "hello");
	await expect(transcript(page).getByText("Echo: hello")).toBeVisible();
	await page.keyboard.press(shortcut);
	await entry(page, "hello.txt").click();
	await expect(viewer(page).getByText("hello from the file")).toBeVisible();

	writeFileSync(join(project, "hello.txt"), "changed on disk");
	await expect(viewer(page).getByText("changed on disk")).toBeVisible();
	writeFileSync(join(project, "new.txt"), "new");
	await expect(entry(page, "new.txt")).toBeVisible();

	await send(page, "edit hello.txt changed edited");
	await expect(viewer(page).getByText("edited on disk")).toBeVisible();
	await expect(viewer(page).getByText("Diffra just edited this file.")).toBeVisible();
	await expect(viewer(page).getByText("changed", { exact: true })).toBeVisible();
	await viewer(page).getByRole("button", { name: "See the change" }).click();
	await expect(panel(page).getByRole("tab", { name: /^Changes/ })).toHaveAttribute("aria-selected", "true");
	await panel(page).getByRole("tab", { name: "Files" }).click();
	await viewer(page).getByRole("button", { name: "Dismiss" }).click();
	await expect(viewer(page).getByText("Diffra just edited this file.")).toBeHidden();
	expect(errors).toEqual([]);
	await close();
});

test("opens a palette file result and a turn's document in Files", async () => {
	const { app, page, errors, close } = await launch();
	await startSession(page, "write notes.md");
	const output = transcript(page).getByRole("region", { name: "Output: notes.md" });
	await output.getByRole("button", { name: "Open" }).click();
	await expect(panel(page).getByRole("tab", { name: "Files" })).toHaveAttribute("aria-selected", "true");
	await expect(viewer(page).getByText("notes.md", { exact: true })).toBeVisible();
	await expect(viewer(page).getByText("written by the agent")).toBeVisible();

	await page.keyboard.press("Control+K");
	const palette = page.getByRole("dialog", { name: "Search sessions and files" });
	await palette.getByRole("textbox", { name: "Search sessions and files" }).fill("hello");
	await palette.getByRole("option", { name: /hello\.txt/ }).click();
	await expect(palette).toBeHidden();
	await expect(viewer(page).getByText("hello.txt", { exact: true })).toBeVisible();
	// Neither went to the system: nothing was opened or shown in the file manager.
	expect(await app.evaluate(() => (globalThis as { diffraE2eOpenedPaths?: string[] }).diffraE2eOpenedPaths)).toEqual(
		[],
	);
	expect(await revealedPaths(app)).toEqual([]);
	expect(errors).toEqual([]);
	await close();
});
