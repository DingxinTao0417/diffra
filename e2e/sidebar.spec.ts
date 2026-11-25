// The sidebar end to end: the logo, the search bar and New session on top, with no shortcut hints; the Projects
// header (collapse, sort, add); a project's hover buttons and its menu (pin, new session, Files, the file manager,
// edit, archive and restore from Settings, remove); the Default section, whose sessions run in the default folder
// (in the test's own folder, as the test entry names it), and changing that folder in Settings.
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { type ElectronApplication, expect, type Page, test } from "@playwright/test";
import { launch, openWorkspace, revealedPaths, send, sidebar, startSession, transcript } from "./helpers.ts";

const mod = process.platform === "darwin" ? "Meta" : "Control";
const reveal = process.platform === "darwin" ? "Show in Finder" : "Show in Explorer";
/** The projects' names, in the sidebar's order. */
const projects = (page: Page) => sidebar(page).locator(".proj-main .ell");
const project = (page: Page, name: string) => sidebar(page).getByRole("region", { name, exact: true });
const settingsNav = (page: Page) => page.getByRole("navigation", { name: "Settings" });

/** Makes the folder picker answer with `folder` from now on. */
function pickFolder(app: ElectronApplication, folder: string) {
	return app.evaluate((_electron, picked) => {
		process.env.DIFFRA_E2E_FOLDER = picked;
	}, folder);
}

/** Opens a project's menu with a right click on its row. */
async function projectMenu(page: Page, name: string) {
	await project(page, name).locator(".proj-main").click({ button: "right" });
	return page.getByRole("menu", { name: "Project menu" });
}

test("the sidebar's top: the logo, a search bar that opens the palette, New session, and no shortcut hints", async () => {
	const { app, page, errors, close } = await launch();
	const side = sidebar(page);
	// The logo's lockup: the symbol in its own gradients and the wordmark in the kit's ink on light, in white on dark.
	const logo = side.getByRole("img", { name: "Diffra", exact: true });
	await expect(logo).toBeVisible();
	await expect(logo).toHaveAttribute("height", "22");
	await expect(logo.locator("linearGradient")).toHaveCount(3);
	await page.emulateMedia({ colorScheme: "light" });
	await expect(logo).toHaveCSS("color", "rgb(14, 15, 19)");
	await page.emulateMedia({ colorScheme: "dark" });
	await expect(logo).toHaveCSS("color", "rgb(255, 255, 255)");
	await page.emulateMedia({ colorScheme: null });
	await expect(side.getByText("Diffra", { exact: true })).toHaveCount(0);

	// The search bar opens the palette.
	const palette = page.getByRole("dialog", { name: "Search sessions and files" });
	await side.getByRole("button", { name: "Search", exact: true }).click();
	await expect(palette.getByRole("textbox", { name: "Search sessions and files" })).toBeFocused();
	await page.keyboard.press("Escape");
	await expect(palette).toBeHidden();

	// New session is a row, marked while the new-session page shows.
	const fresh = side.getByRole("button", { name: "New session", exact: true });
	await expect(fresh).toHaveAttribute("aria-current", "page");
	await expect(fresh).not.toHaveClass(/primary/);
	await startSession(page, "first task");
	await expect(transcript(page).getByText("Echo: first task")).toBeVisible();
	await expect(fresh).not.toHaveAttribute("aria-current", "page");
	await fresh.click();
	await expect(page.getByRole("button", { name: "Workspace: project" })).toBeVisible();
	await expect(fresh).toHaveAttribute("aria-current", "page");

	// No shortcut hint in the sidebar; the foot holds Settings only.
	await expect(side.locator(".kbd")).toHaveCount(0);
	await expect(side).not.toContainText(/Ctrl|⌘/);
	await expect(side.locator(".side-foot").getByRole("button")).toHaveText(["Settings"]);
	await expect(side.getByRole("button", { name: /Archived/ })).toHaveCount(0);

	// The shortcuts themselves and the File menu's accelerators stay.
	const accelerators = await app.evaluate(({ Menu }) => {
		const menu = Menu.getApplicationMenu();
		return menu?.items.flatMap((top) => top.submenu?.items.map((item) => `${item.label} ${item.accelerator}`) ?? []);
	});
	expect(accelerators).toEqual(
		expect.arrayContaining(["New Session CmdOrCtrl+N", "Search… CmdOrCtrl+K", "Settings… CmdOrCtrl+,"]),
	);
	await page.keyboard.press(`${mod}+K`);
	await expect(palette).toBeVisible();
	await page.keyboard.press("Escape");
	await page.keyboard.press(`${mod}+Comma`);
	await expect(page.getByRole("heading", { name: "General", level: 1 })).toBeVisible();
	expect(errors).toEqual([]);
	await close();
});

test("the Projects header adds a project, sorts the projects, collapses and expands them all, and collapses the section", async () => {
	const { app, page, dir, errors, close } = await launch();
	const side = sidebar(page);
	await expect(side.getByText("No projects yet")).toBeVisible();
	await expect(side.getByRole("button", { name: "Collapse all projects" })).toBeDisabled();

	// Add project: the folder picker and the new-workspace dialog; the project added last comes first.
	await openWorkspace(page, "alpha");
	await send(page, "alpha task");
	await expect(transcript(page).getByText("Echo: alpha task")).toBeVisible();
	const second = join(dir, "second");
	mkdirSync(second);
	await pickFolder(app, second);
	await openWorkspace(page, "zeta");
	await expect(side.getByText("No projects yet")).toBeHidden();
	await expect(projects(page)).toHaveText(["zeta", "alpha"]);

	// Sort: the order added to start with, by the latest session, by name.
	const sortButton = side.getByRole("button", { name: "Sort projects" });
	const sortMenu = page.getByRole("menu", { name: "Sort projects" });
	await sortButton.click();
	await expect(sortMenu.getByRole("menuitemradio")).toHaveText([/^Recent activity/, /^Name/, /^Order added/]);
	await expect(sortMenu.getByRole("menuitemradio", { name: "Order added" })).toHaveAttribute("aria-checked", "true");
	await sortMenu.getByRole("menuitemradio", { name: "Recent activity" }).click();
	await expect(projects(page)).toHaveText(["alpha", "zeta"]);
	await send(page, "zeta task");
	await expect(transcript(page).getByText("Echo: zeta task")).toBeVisible();
	await expect(projects(page)).toHaveText(["zeta", "alpha"]);
	await sortButton.click();
	await sortMenu.getByRole("menuitemradio", { name: "Name" }).click();
	await expect(projects(page)).toHaveText(["alpha", "zeta"]);

	// A row collapses its project's sessions; the header's button collapses and expands them all.
	const alphaTask = side.getByRole("button", { name: "alpha task" });
	const zetaTask = side.getByRole("button", { name: "zeta task" });
	const alpha = project(page, "alpha").locator(".proj-main");
	await expect(alpha).toHaveAttribute("aria-expanded", "true");
	await alpha.click();
	await expect(alpha).toHaveAttribute("aria-expanded", "false");
	await expect(alphaTask).toBeHidden();
	await expect(zetaTask).toBeVisible();
	await side.getByRole("button", { name: "Collapse all projects" }).click();
	await expect(zetaTask).toBeHidden();
	await side.getByRole("button", { name: "Expand all projects" }).click();
	await expect(alphaTask).toBeVisible();
	await expect(zetaTask).toBeVisible();

	// The title collapses the whole section. The sort and what is collapsed are the window's own: a reload keeps them.
	const title = side.getByRole("button", { name: "Projects", exact: true });
	await alpha.click();
	await page.reload();
	await expect(projects(page)).toHaveText(["alpha", "zeta"]);
	await expect(alphaTask).toBeHidden();
	await expect(zetaTask).toBeVisible();
	await title.click();
	await expect(title).toHaveAttribute("aria-expanded", "false");
	await expect(projects(page)).toHaveCount(0);
	await title.click();
	await expect(projects(page)).toHaveText(["alpha", "zeta"]);
	expect(errors).toEqual([]);
	await close();
});

test("a project's row shows its buttons on hover, and its menu pins, starts a session, opens Files, shows the folder, edits, archives and removes", async () => {
	const { app, page, dir, project: folder, errors, close } = await launch();
	const side = sidebar(page);
	const firstTask = side.getByRole("button", { name: "first task" });
	await startSession(page, "first task");
	await expect(transcript(page).getByText("Echo: first task")).toBeVisible();
	const second = join(dir, "second");
	mkdirSync(second);
	await pickFolder(app, second);
	await openWorkspace(page, "other");
	await expect(projects(page)).toHaveText(["other", "project"]);

	// The menu, New session and the chevron show while the pointer is on the row.
	const row = project(page, "project");
	const menuButton = row.getByRole("button", { name: "Project menu for project" });
	const newButton = row.getByRole("button", { name: "New session in project" });
	await side.getByRole("img", { name: "Diffra", exact: true }).hover();
	for (const button of [menuButton, newButton, row.getByRole("button", { name: "Collapse project" })]) {
		await expect(button).toBeHidden();
	}
	await row.locator(".proj-main").hover();
	for (const button of [menuButton, newButton, row.getByRole("button", { name: "Collapse project" })]) {
		await expect(button).toBeVisible();
	}
	await row.getByRole("button", { name: "Collapse project" }).click();
	await expect(firstTask).toBeHidden();
	await row.getByRole("button", { name: "Expand project" }).click();
	await expect(firstTask).toBeVisible();
	await newButton.click();
	await expect(page.getByRole("button", { name: "Workspace: project" })).toBeVisible();

	// The menu from the button, and from a right click on the row: its items in order.
	const menu = page.getByRole("menu", { name: "Project menu" });
	await menuButton.click();
	await expect(menu.getByRole("menuitem")).toHaveText([
		"Pin project",
		"New session",
		"Files",
		reveal,
		"Edit project…",
		"Archive project",
		"Remove from list",
	]);
	await page.keyboard.press("Escape");
	await expect(menu).toBeHidden();

	// Pin project: the pinned project comes first and shows a pin.
	await (await projectMenu(page, "project")).getByRole("menuitem", { name: "Pin project", exact: true }).click();
	await expect(projects(page)).toHaveText(["project", "other"]);
	await expect(row.getByRole("img", { name: "Pinned" })).toBeVisible();
	await expect((await projectMenu(page, "project")).getByRole("menuitem").first()).toHaveText("Unpin project");
	await page.keyboard.press("Escape");

	// New session: the new-session page with the project.
	await (await projectMenu(page, "other")).getByRole("menuitem", { name: "New session" }).click();
	await expect(page.getByRole("button", { name: "Workspace: other" })).toBeVisible();

	// Files: a project without sessions shows its folder in the file manager; one with sessions opens its latest
	// session with the Files pane.
	await (await projectMenu(page, "other")).getByRole("menuitem", { name: "Files" }).click();
	await expect.poll(() => revealedPaths(app)).toEqual([second]);
	await (await projectMenu(page, "project")).getByRole("menuitem", { name: "Files" }).click();
	await expect(transcript(page).getByText("Echo: first task")).toBeVisible();
	const panel = page.getByRole("region", { name: "Side panel" });
	await expect(panel.getByRole("tab", { name: "Files" })).toHaveAttribute("aria-selected", "true");
	await expect(panel.getByRole("tabpanel", { name: "Files" })).toContainText("hello.txt");

	// Show in the file manager: recorded by the test entry, never the real one.
	await (await projectMenu(page, "project")).getByRole("menuitem", { name: reveal }).click();
	await expect.poll(() => revealedPaths(app)).toEqual([second, folder]);

	// Edit project…: the workspace dialog.
	await (await projectMenu(page, "other")).getByRole("menuitem", { name: "Edit project…" }).click();
	const edit = page.getByRole("dialog", { name: "Edit workspace" });
	await edit.getByRole("textbox", { name: "Name" }).fill("renamed");
	await edit.getByRole("button", { name: "Save" }).click();
	await expect(projects(page)).toHaveText(["project", "renamed"]);

	// Archive project: it and its sessions leave the sidebar, the search and the workspace picker.
	await (await projectMenu(page, "project")).getByRole("menuitem", { name: "Archive project" }).click();
	await expect(projects(page)).toHaveText(["renamed"]);
	await expect(firstTask).toBeHidden();
	await page.keyboard.press(`${mod}+K`);
	const palette = page.getByRole("dialog", { name: "Search sessions and files" });
	await palette.getByRole("textbox", { name: "Search sessions and files" }).fill("first task");
	await expect(palette.getByText("Nothing found")).toBeVisible();
	await expect(palette.getByRole("combobox", { name: "Workspaces to search" }).getByRole("option")).toHaveText([
		"All workspaces",
		"renamed",
		"Default",
	]);
	await page.keyboard.press("Escape");
	await side.getByRole("button", { name: "New session", exact: true }).click();
	await page.getByRole("button", { name: "Workspace: renamed" }).click();
	const picker = page.getByRole("dialog", { name: "Workspace" });
	await expect(picker.getByRole("button")).toHaveText([
		/No folder \(Default\)/,
		/renamed/,
		/New workspace/,
		/Open a folder on a server/,
	]);
	await page.keyboard.press("Escape");

	// Settings › Archived sessions lists it above the sessions, with Restore; its sessions were not archived.
	await side.getByRole("button", { name: "Settings" }).click();
	await settingsNav(page).getByRole("button", { name: "Archived sessions" }).click();
	const archived = page.getByRole("list", { name: "Projects" });
	await expect(archived.getByRole("listitem")).toHaveCount(1);
	await expect(archived.getByRole("listitem")).toContainText("project");
	await expect(archived.getByRole("listitem")).toContainText(folder);
	await expect(page.getByText("No sessions here")).toBeVisible();
	await archived.getByRole("button", { name: "Restore" }).click();
	await expect(archived).toHaveCount(0);
	await page.getByRole("button", { name: "← Back to sessions" }).click();
	await expect(projects(page)).toHaveText(["project", "renamed"]);
	await expect(firstTask).toBeVisible();

	// Remove from list, in red: the project leaves the list; its folder and files stay.
	const remove = (await projectMenu(page, "project")).getByRole("menuitem", { name: "Remove from list" });
	await expect(remove).toHaveClass(/danger/);
	await remove.click();
	await expect(projects(page)).toHaveText(["renamed"]);
	await expect(firstTask).toBeHidden();
	expect(readFileSync(join(folder, "hello.txt"), "utf8")).toBe("hello from the file");
	expect(errors).toEqual([]);
	await close();
});

test("a session started with No folder runs in the default folder and is listed under Default", async () => {
	const { page, dir, errors, close } = await launch();
	const side = sidebar(page);
	const section = side.getByRole("region", { name: "Default", exact: true });
	const folder = join(dir, "default-folder");

	// Without a project the new-session page starts in the default workspace. Its folder is not made yet, and
	// reading it fails nothing: no branch, nothing for @.
	await expect(page.getByRole("button", { name: "Workspace: Default" })).toBeVisible();
	await expect(section.getByText("No sessions yet")).toBeVisible();
	await expect(page.locator(".tray-branch")).toHaveCount(0);
	await page.getByRole("textbox", { name: "Message" }).fill("@");
	await page.waitForTimeout(500);
	await expect(page.getByRole("alert")).toHaveCount(0);
	expect(existsSync(folder)).toBe(false);

	// The first session makes the folder and runs in it.
	await send(page, "write made.txt");
	await expect(transcript(page).getByText(/^Tool result/)).toBeVisible();
	expect(readFileSync(join(folder, "made.txt"), "utf8")).toBe("written by the agent\n");
	await expect(section.getByRole("button", { name: "write made.txt" })).toHaveAttribute("aria-current", "page");
	await expect(section.getByText("No sessions yet")).toBeHidden();

	// The workspace picker lists No folder first, then the projects.
	await openWorkspace(page);
	await page.getByRole("button", { name: "Workspace: project" }).click();
	const picker = page.getByRole("dialog", { name: "Workspace" });
	await expect(picker.getByRole("button")).toHaveText([
		/No folder \(Default\)/,
		/project/,
		/New workspace/,
		/Open a folder on a server/,
	]);
	await picker.getByRole("button", { name: /No folder \(Default\)/ }).click();
	await expect(page.getByRole("button", { name: "Workspace: Default" })).toBeVisible();
	await send(page, "zz later");
	await expect(transcript(page).getByText("Echo: zz later")).toBeVisible();
	await expect(project(page, "project").locator(".sess")).toHaveCount(0);

	// The header: New session with the default workspace picked, the sort, and the title that collapses the section.
	await side.getByRole("button", { name: "New session", exact: true }).click();
	await expect(page.getByRole("button", { name: "Workspace: project" })).toBeVisible();
	await section.getByRole("button", { name: "New session in Default" }).click();
	await expect(page.getByRole("button", { name: "Workspace: Default" })).toBeVisible();
	const rows = section.locator(".sess");
	await expect(rows).toHaveText([/zz later/, /write made\.txt/]);
	await section.getByRole("button", { name: "Sort sessions" }).click();
	const sortMenu = page.getByRole("menu", { name: "Sort sessions" });
	await expect(sortMenu.getByRole("menuitemradio")).toHaveText([/^Recently updated/, /^Name/]);
	await sortMenu.getByRole("menuitemradio", { name: "Name" }).click();
	await expect(rows).toHaveText([/write made\.txt/, /zz later/]);
	const title = section.getByRole("button", { name: "Default", exact: true });
	await title.click();
	await expect(rows).toHaveCount(0);
	await title.click();
	await expect(rows).toHaveCount(2);

	// The default workspace has no project menu, and main refuses to remove, edit, pin or archive it.
	await expect(section.getByRole("button", { name: /Project menu/ })).toHaveCount(0);
	await section.getByRole("button", { name: "Default", exact: true }).click({ button: "right" });
	await expect(page.getByRole("menu")).toHaveCount(0);
	const stored: { workspaces: Array<{ id: string; default?: boolean }> } = JSON.parse(
		readFileSync(join(dir, "desktop-state.json"), "utf8"),
	);
	const workspaceId = stored.workspaces.find((workspace) => workspace.default)?.id ?? "";
	const refusals = await page.evaluate(
		(id) =>
			Promise.all([
				window.diffra.request("workspace.remove", { workspaceId: id }),
				window.diffra.request("workspace.update", { workspaceId: id, name: "Mine", icon: "M", color: "#7C3AED" }),
				window.diffra.request("workspace.flags", { workspaceId: id, flags: { pinned: true } }),
				window.diffra.request("workspace.flags", { workspaceId: id, flags: { archived: true } }),
			]),
		workspaceId,
	);
	expect(refusals.map((response) => response.kind)).toEqual(["error", "error", "error", "error"]);
	await expect(section.getByRole("button", { name: "Default", exact: true })).toBeVisible();
	expect(errors).toEqual([]);
	await close();
});

test("Settings › General changes the default folder, and earlier sessions stay listed under Default", async () => {
	const first = await launch();
	const earlier = join(first.dir, "default-folder");
	const later = join(first.dir, "other-default");
	await send(first.page, "write first.txt");
	await expect(transcript(first.page).getByText(/^Tool result/)).toBeVisible();
	expect(existsSync(join(earlier, "first.txt"))).toBe(true);

	// Change… is the folder picker; new default sessions start in the folder it names.
	mkdirSync(later);
	await pickFolder(first.app, later);
	await sidebar(first.page).getByRole("button", { name: "Settings" }).click();
	const row = first.page.locator("#setting-default-folder");
	await expect(row).toContainText(earlier);
	await row.getByRole("button", { name: "Change…" }).click();
	await expect(row).toContainText(later);
	await first.page.getByRole("button", { name: "← Back to sessions" }).click();
	await sidebar(first.page).getByRole("button", { name: "New session", exact: true }).click();
	await expect(first.page.getByRole("button", { name: "Workspace: Default" })).toBeVisible();
	await send(first.page, "write second.txt");
	await expect(transcript(first.page).getByText(/^Tool result/)).toBeVisible();
	expect(existsSync(join(later, "second.txt"))).toBe(true);
	expect(existsSync(join(earlier, "second.txt"))).toBe(false);
	expect(first.errors).toEqual([]);
	await first.quit();

	// The next run lists the sessions of both folders under Default, from their files, and opens the earlier one.
	const { page, errors, close } = await launch({ dir: first.dir });
	const section = sidebar(page).getByRole("region", { name: "Default", exact: true });
	await expect(section.locator(".sess")).toHaveText([/write second\.txt/, /write first\.txt/]);
	await section.getByRole("button", { name: "write first.txt" }).click();
	await expect(transcript(page).getByText(/^Tool result/)).toBeVisible();
	expect(errors).toEqual([]);
	await close();
});
