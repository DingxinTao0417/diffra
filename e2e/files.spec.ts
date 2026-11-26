// The panel's Files tab and file tabs end to end, in the test's own project folder: the shortcut, the tree with
// git's status and the ignored files dimmed, folders that open as needed, name search, a file highlighted in its own
// tab; a file at a line from a step's file link, a path in a reply and Diffra's show_pane (in a tab behind the one on
// screen, with a dot); a path
// outside the folder refused; Mention, and Open in editor with Copy path and Reveal in its menu (recorded, never
// started), also from the Changes pane, and a terminal editor (the test entry's fake nano) in a Terminal tab; editing
// a file, saving it with Ctrl S, the unsaved dot, the draft kept across tabs, and a change on disk under unsaved
// edits; image, PDF, large and binary files; "Diffra just edited this file" and a file reloading when it changes on
// disk; a palette file result and a turn's document opening in Files.
import { readFileSync, realpathSync, writeFileSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import JSZip from "jszip";
import * as XLSX from "xlsx";
import {
	copiedTexts,
	git,
	launch,
	openPane,
	revealedPaths,
	send,
	startedEditors,
	startSession,
	transcript,
} from "./helpers.ts";

const panel = (page: Page) => page.getByRole("region", { name: "Side panel" });
const files = (page: Page) => panel(page).getByRole("tabpanel", { name: "Files" });
const tree = (page: Page) => files(page).getByRole("list", { name: "Files in the folder" });
const row = (page: Page, name: string) =>
	tree(page)
		.getByRole("listitem")
		.filter({ hasText: new RegExp(`^[▸▾ ]*${name}`) });
const entry = (page: Page, name: string) => tree(page).getByRole("button", { name, exact: true });
const strip = (page: Page) => panel(page).getByRole("tablist", { name: "Tabs" });
const tab = (page: Page, name: string | RegExp) => strip(page).getByRole("tab", { name, exact: true });
// A file's own tab: the viewer.
const viewer = (page: Page) => panel(page).getByRole("tabpanel", { name: "File", exact: true }).locator(".fview");
// Shows the tree again after a file took the panel.
const showTree = (page: Page) => tab(page, "Files").click();
const marked = (page: Page) => viewer(page).locator(".cm-line.cm-marked");
const line = (page: Page, text: string) => viewer(page).locator(".cm-line", { hasText: text });
// A click on a line number marks the line.
const markLine = (page: Page, number: number) =>
	viewer(page)
		.locator(".cm-lineNumbers .cm-gutterElement")
		.filter({ hasText: new RegExp(`^${number}$`) })
		.click();
const editor = (page: Page) => viewer(page).getByRole("textbox", { name: /^Edit / });
const mod = process.platform === "darwin" ? "Meta" : "Control";
// The file's tab, whose name also says when it is not saved.
const fileTab = (page: Page, name: string) =>
	strip(page).getByRole("tab", { name: new RegExp(`^${name.replace(".", "\\.")}`) });
const editorMenu = (page: Page) => page.getByRole("menu", { name: "More ways to open" });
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
	await expect(tab(page, "Files")).toHaveAttribute("aria-selected", "true");
	// The row under the strip names the folder, with Refresh, Search and Collapse all.
	await expect(files(page).locator(".files-name")).toHaveText("project");
	await expect(files(page).getByRole("button", { name: "Refresh" })).toBeVisible();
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

	// A file opens in a tab of its own, named after it.
	await entry(page, "todo.js").click();
	await expect(tab(page, "todo.js")).toHaveAttribute("aria-selected", "true");
	await expect(viewer(page).getByText("src/todo.js", { exact: true })).toBeVisible();
	// An editable file: no read-only badge.
	await expect(viewer(page).getByText("read only")).toHaveCount(0);
	await expect(line(page, "export const line12 = 12;")).toBeVisible();
	// The editor highlights the file's language.
	await expect(viewer(page).locator(".cm-line .tok-keyword").first()).toBeVisible();
	await showTree(page);
	await expect(entry(page, "todo.js")).toHaveAttribute("aria-current", "true");
	// Refresh reads the open folders again.
	writeFileSync(join(project, "src", "late.js"), "export {};\n");
	await files(page).getByRole("button", { name: "Refresh" }).click();
	await expect(entry(page, "late.js")).toBeVisible();

	// Search takes the path's place; name search takes the tree's place while it has text; Enter opens the first file.
	const search = files(page).getByRole("textbox", { name: "Search files" });
	await expect(search).toBeHidden();
	await files(page).getByRole("button", { name: "Search file names" }).click();
	await expect(search).toBeFocused();
	await search.fill("store");
	const results = files(page).getByRole("list", { name: "Files whose names match" });
	await expect(results.getByRole("button", { name: /store\.js/ })).toBeVisible();
	await search.press("Enter");
	await expect(tab(page, "store.js")).toHaveAttribute("aria-selected", "true");
	await expect(viewer(page).getByText("src/store.js", { exact: true })).toBeVisible();
	await showTree(page);
	await search.fill("nothing-like-it");
	await expect(results.getByText("No file names match.")).toBeVisible();
	await search.press("Escape");
	await expect(tree(page)).toBeVisible();
	// Escape on the empty search puts the path back.
	await search.press("Escape");
	await expect(search).toBeHidden();
	await expect(files(page).locator(".files-name")).toHaveText("project");
	await files(page).getByRole("button", { name: "Collapse all" }).click();
	await expect(entry(page, "src")).toHaveAttribute("aria-expanded", "false");
	expect(errors).toEqual([]);
	await close();
});

test("opens a file at a line from a step's file, a path in a reply and show_pane, and refuses a path outside the folder", async () => {
	const { page, dir, project, errors, close } = await launch();
	await writeProject(project, { "src/todo.js": `${TODO}\n` });
	writeFileSync(join(dir, "outside.txt"), "not for the pane");
	await startSession(page, "read src/todo.js");
	await expect(transcript(page).getByText(/^The file says: export const line1 = 1;/)).toBeVisible();
	await transcript(page).getByRole("button", { name: "Read 1 file" }).click();
	// The step's row still opens in place; its file is a link of its own.
	await expect(transcript(page).getByRole("button", { name: /^Read\s*todo\.js$/ })).toBeVisible();
	await transcript(page).getByRole("button", { name: "todo.js", exact: true }).click();
	await expect(tab(page, "todo.js")).toHaveAttribute("aria-selected", "true");
	await expect(tab(page, "todo.js")).toHaveAttribute("title", "src/todo.js");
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

	// The file Diffra shows is the one on screen: its tab marks Diffra's line; the file gets no second tab.
	await send(page, "show-file src/todo.js 20");
	await expect(marked(page)).toHaveCount(1);
	await expect(marked(page)).toContainText("export const line20 = 20;");
	await expect(strip(page).getByRole("tab")).toHaveCount(1);
	// Another file Diffra shows never takes the user's file off the screen: it opens in a tab behind it, with a dot.
	await send(page, "show-file hello.txt 1");
	await expect(transcript(page).getByText(/The Files pane shows hello\.txt at line 1/)).toBeVisible();
	await expect(tab(page, "todo.js")).toHaveAttribute("aria-selected", "true");
	await expect(viewer(page).getByText("src/todo.js", { exact: true })).toBeVisible();
	const shown = strip(page).getByRole("tab", { name: /^hello\.txt/ });
	await expect(shown.getByRole("img", { name: "Opened by Diffra" })).toBeVisible();
	await shown.click();
	await expect(shown.getByRole("img", { name: "Opened by Diffra" })).toBeHidden();
	await expect(viewer(page).getByText("hello.txt", { exact: true })).toBeVisible();
	await expect(marked(page)).toContainText("hello from the file");
	// With a tab of another kind on screen it waits behind that one too.
	await openPane(page, "Side task");
	await send(page, "show-file src/todo.js 3");
	await expect(tab(page, "Side task")).toHaveAttribute("aria-selected", "true");
	await expect(
		strip(page)
			.getByRole("tab", { name: /^todo\.js/ })
			.getByRole("img"),
	).toBeVisible();
	await tab(page, "hello.txt").click();

	// Outside the session's folder: show_pane fails, a link says why, and Files keeps its file.
	await send(page, "show-file ../outside.txt");
	await expect(transcript(page).getByText(/^The tool failed: .*outside the session's folder/)).toBeVisible();
	await send(page, "and `../outside.txt` too");
	// The failed step's row is open above and names the path too; the link in the reply is the path alone.
	await transcript(page).getByRole("button", { name: "../outside.txt", exact: true }).click();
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
	await markLine(page, 1);
	await expect(marked(page)).toHaveCount(1);

	await viewer(page).getByRole("button", { name: "@ Mention" }).click();
	await expect(page.getByRole("textbox", { name: "Message" })).toHaveValue("@hello.txt:1 ");
	await expect(page.getByRole("textbox", { name: "Message" })).toBeFocused();
	// Copy path and Reveal are in Open in editor's menu, so the header stays one row.
	await expect(viewer(page).getByRole("button", { name: "Copy path" })).toHaveCount(0);
	await viewer(page).getByRole("button", { name: "More ways to open" }).click();
	await editorMenu(page).getByRole("menuitem", { name: "Copy path" }).click();
	await expect(viewer(page).getByText("Copied", { exact: true })).toBeVisible();
	await expect.poll(() => copiedTexts(app)).toEqual([hello]);
	await viewer(page).getByRole("button", { name: "More ways to open" }).click();
	await editorMenu(page)
		.getByRole("menuitem", { name: process.platform === "darwin" ? "Reveal in Finder" : "Reveal in Explorer" })
		.click();
	await expect.poll(() => revealedPaths(app)).toEqual([hello]);

	// The file and its line are arguments of their own; the editor's own stay as the setting has them.
	await viewer(page).getByRole("button", { name: "Open in editor", exact: true }).click();
	await expect
		.poll(() => startedEditors(app))
		.toEqual([{ program: "code", args: ["--wait", "--goto"], target: `${hello}:1`, cwd: project }]);
	await viewer(page).getByRole("button", { name: "More ways to open" }).click();
	const menu = editorMenu(page);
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
	await changes.getByRole("button", { name: "hello.txt", exact: true }).click();
	const comparison = panel(page).getByRole("region", { name: "Compare changes" });
	await expect(comparison.getByText("and a second line")).toBeVisible();
	await comparison.getByRole("button", { name: "Open in editor" }).click();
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
	await markLine(page, 1);
	await viewer(page).getByRole("button", { name: "More ways to open" }).click();
	await expect(page.getByRole("menu").getByText(/fake-editor\/nano'? · in a Terminal tab$/)).toBeVisible();
	await page.keyboard.press("Escape");
	await viewer(page).getByRole("button", { name: "Open in editor", exact: true }).click();
	await expect(tab(page, "nano")).toHaveAttribute("aria-selected", "true");
	const terminal = panel(page).getByRole("tabpanel", { name: "Terminal" });
	await expect(terminal.locator(".xterm-rows")).toContainText("fake nano: +1");
	await expect(terminal.locator(".xterm-rows")).toContainText("hello.txt");
	expect(await startedEditors(app)).toEqual([]);
	expect(errors).toEqual([]);
	await close();
});

test("edits a file and saves it with Ctrl S, keeps the draft across tabs, and asks when the file changed under it", async () => {
	const { page, project, errors, close } = await launch();
	await startSession(page, "hello");
	await expect(transcript(page).getByText("Echo: hello")).toBeVisible();
	await page.keyboard.press(shortcut);
	await entry(page, "hello.txt").click();
	await expect(line(page, "hello from the file")).toBeVisible();
	await expect(viewer(page).getByRole("button", { name: "Save" })).toHaveCount(0);

	// An edit: the tab gets a dot and the header Save; Ctrl S writes the file.
	await line(page, "hello from the file").click();
	await page.keyboard.press("End");
	await page.keyboard.type(" and more");
	await expect(fileTab(page, "hello.txt").getByRole("img", { name: "Not saved" })).toBeVisible();
	await expect(viewer(page).getByRole("button", { name: "Save" })).toBeVisible();
	await page.keyboard.press(`${mod}+s`);
	await expect.poll(() => readFileSync(join(project, "hello.txt"), "utf8")).toBe("hello from the file and more");
	await expect(fileTab(page, "hello.txt").getByRole("img", { name: "Not saved" })).toBeHidden();
	await expect(viewer(page).getByRole("button", { name: "Save" })).toHaveCount(0);
	// Undo goes back past the save, and the file is unsaved again.
	await page.keyboard.press(`${mod}+z`);
	await expect(line(page, "hello from the file")).not.toContainText("and more");
	await expect(fileTab(page, "hello.txt").getByRole("img", { name: "Not saved" })).toBeVisible();
	await page.keyboard.press(process.platform === "darwin" ? "Meta+Shift+KeyZ" : "Control+y");
	await expect(fileTab(page, "hello.txt").getByRole("img", { name: "Not saved" })).toBeHidden();

	// Find and replace in the editor, not the conversation's find bar.
	await page.keyboard.press(`${mod}+f`);
	await expect(viewer(page).getByRole("textbox", { name: "Find" })).toBeFocused();
	await expect(page.locator(".find")).toHaveCount(0);
	await page.keyboard.press("Escape");

	// A draft stays while another tab shows, and comes back with the tab.
	await editor(page).click();
	await page.keyboard.press(`${mod}+End`);
	await page.keyboard.type("draft line");
	await showTree(page);
	await fileTab(page, "hello.txt").click();
	await expect(line(page, "draft line")).toBeVisible();
	await expect(fileTab(page, "hello.txt").getByRole("img", { name: "Not saved" })).toBeVisible();

	// The file changes on disk under the draft: the note asks; Keep my edits saves over the change.
	writeFileSync(join(project, "hello.txt"), "changed elsewhere\n");
	const note = viewer(page).getByText(/^The file changed on disk since you started editing/);
	await expect(note).toBeVisible();
	await expect(viewer(page).getByRole("button", { name: "Save" })).toBeDisabled();
	await expect(line(page, "draft line")).toBeVisible();
	await viewer(page).getByRole("button", { name: "Keep my edits" }).click();
	await expect(note).toBeHidden();
	await viewer(page).getByRole("button", { name: "Save" }).click();
	await expect
		.poll(() => readFileSync(join(project, "hello.txt"), "utf8"))
		.toBe("hello from the file and moredraft line");

	// Reload takes the file on disk and drops the draft.
	await editor(page).click();
	await page.keyboard.type("!");
	writeFileSync(join(project, "hello.txt"), "from disk again\n");
	await expect(note).toBeVisible();
	await viewer(page).getByRole("button", { name: "Reload" }).click();
	await expect(line(page, "from disk again")).toBeVisible();
	await expect(fileTab(page, "hello.txt").getByRole("img", { name: "Not saved" })).toBeHidden();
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
	await showTree(page);
	await entry(page, "manual.pdf").click();
	const pdf = viewer(page).locator('iframe[title="docs/manual.pdf"]');
	await expect(pdf).toBeVisible();
	await expect(pdf).toHaveAttribute("src", /^blob:/);
	await viewer(page).getByRole("button", { name: "More ways to open" }).click();
	await expect(page.getByRole("menuitem", { name: "Open with the default app" })).toBeVisible();
	await page.keyboard.press("Escape");

	await showTree(page);
	await entry(page, "dist").click();
	await entry(page, "bundle.js").click();
	await expect(viewer(page).getByText("Too large to preview here.")).toBeVisible();
	await viewer(page).getByRole("button", { name: "Show first 2,000 lines" }).click();
	// The first lines are read only; the end of them is the 2,000th line.
	await expect(viewer(page).getByText("read only")).toBeVisible();
	await expect(editor(page)).toHaveAttribute("contenteditable", "false");
	await editor(page).click();
	await page.keyboard.press(process.platform === "darwin" ? "Meta+ArrowDown" : "Control+End");
	await expect(line(page, "var a1999 = 1999;")).toHaveCount(1);
	await expect(line(page, "var a2000 = 2000;")).toHaveCount(0);
	await expect(viewer(page).getByText(/^The first 2,000 lines/)).toBeAttached();

	await showTree(page);
	await entry(page, "bin").click();
	await entry(page, "tool.exe").click();
	await expect(viewer(page).getByText(/^No preview: images, PDFs, Word and Excel files preview/)).toBeVisible();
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
	// The tree follows the folder while it shows.
	await showTree(page);
	writeFileSync(join(project, "new.txt"), "new");
	await expect(entry(page, "new.txt")).toBeVisible();
	await tab(page, "hello.txt").click();

	await send(page, "edit hello.txt changed edited");
	await expect(viewer(page).getByText("edited on disk")).toBeVisible();
	await expect(viewer(page).getByText("Diffra just edited this file.")).toBeVisible();
	await expect(viewer(page).getByText("changed", { exact: true })).toBeVisible();
	await expect(transcript(page).getByRole("button", { name: "Review", exact: true })).toBeVisible();
	await viewer(page).getByRole("button", { name: "See the change" }).click();
	const comparison = panel(page).getByRole("region", { name: "Compare changes" });
	await expect(comparison.getByText("edited on disk")).toBeVisible();
	await expect(tab(page, "hello.txt")).toHaveAttribute("aria-selected", "true");
	await comparison.getByRole("button", { name: "Current file" }).click();
	await viewer(page).getByRole("button", { name: "Dismiss" }).click();
	await expect(viewer(page).getByText("Diffra just edited this file.")).toBeHidden();
	expect(errors).toEqual([]);
	await close();
});

test("previews a workbook as tables and a Word document in a sandboxed frame", async () => {
	const { page, project, errors, close } = await launch();
	const book = XLSX.utils.book_new();
	XLSX.utils.book_append_sheet(
		book,
		XLSX.utils.aoa_to_sheet([
			["item", "qty"],
			["apple", 3],
		]),
		"Stock",
	);
	XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([["only", "here"]]), "Second");
	const zip = new JSZip();
	zip.file(
		"[Content_Types].xml",
		'<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
	);
	zip.file(
		"_rels/.rels",
		'<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="r1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
	);
	zip.file(
		"word/document.xml",
		'<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Quarterly plan</w:t></w:r></w:p></w:body></w:document>',
	);
	await writeProject(project, {
		"docs/stock.xlsx": XLSX.write(book, { type: "buffer", bookType: "xlsx" }) as Buffer,
		"docs/plan.docx": await zip.generateAsync({ type: "nodebuffer" }),
	});
	await startSession(page, "hello");
	await expect(transcript(page).getByText("Echo: hello")).toBeVisible();
	await page.keyboard.press(shortcut);
	await entry(page, "docs").click();
	await entry(page, "stock.xlsx").click();
	await expect(viewer(page).getByRole("cell", { name: "apple" })).toBeVisible();
	await viewer(page).getByRole("tab", { name: "Second" }).click();
	await expect(viewer(page).getByRole("cell", { name: "here" })).toBeVisible();
	await showTree(page);
	await entry(page, "plan.docx").click();
	const frame = viewer(page).locator('iframe[title="docs/plan.docx"]');
	await expect(frame).toHaveAttribute("sandbox", "");
	await expect(page.frameLocator('iframe[title="docs/plan.docx"]').getByText("Quarterly plan")).toBeVisible();
	expect(errors).toEqual([]);
	await close();
});

test("opens a palette file result and a turn's document in tabs of the panel", async () => {
	const { app, page, errors, close } = await launch();
	await startSession(page, "write notes.md");
	const output = transcript(page).getByRole("region", { name: "Output: notes.md" });
	// The file's name is a link to the same preview as Open.
	await output.getByRole("button", { name: "notes.md", exact: true }).click();
	await expect(tab(page, "notes.md")).toHaveAttribute("aria-selected", "true");
	await expect(viewer(page).getByText("notes.md", { exact: true })).toBeVisible();
	await expect(viewer(page).getByText("written by the agent")).toBeVisible();

	await page.keyboard.press(`${mod}+k`);
	const palette = page.getByRole("dialog", { name: "Search sessions and files" });
	await palette.getByRole("textbox", { name: "Search sessions and files" }).fill("hello");
	await palette.getByRole("option", { name: /hello\.txt/ }).click();
	await expect(palette).toBeHidden();
	await expect(tab(page, "hello.txt")).toHaveAttribute("aria-selected", "true");
	await expect(viewer(page).getByText("hello.txt", { exact: true })).toBeVisible();
	// Neither went to the system: nothing was opened or shown in the file manager.
	expect(await app.evaluate(() => (globalThis as { diffraE2eOpenedPaths?: string[] }).diffraE2eOpenedPaths)).toEqual(
		[],
	);
	expect(await revealedPaths(app)).toEqual([]);
	expect(errors).toEqual([]);
	await close();
});
