// Workspaces and sessions end to end: the new-workspace dialog, the session menu, archive and delete,
// sessions from an earlier run, search, project trust, export and import (File › Import Session…), session windows
// and history.
import { copyFileSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { launch, openWorkspace, send, sidebar, startSession, transcript } from "./helpers.ts";

/** Opens the session menu of a sidebar row with a right click. */
async function sessionMenu(page: Page, title: string) {
	await sidebar(page).getByRole("button", { name: title }).click({ button: "right" });
	return page.getByRole("menu", { name: "Session menu" });
}

test("creates a workspace with a name, icon and color, and starts a session in it", async () => {
	const { page, errors, close } = await launch();
	await sidebar(page).getByRole("button", { name: "Add project" }).click();
	const dialog = page.getByRole("dialog", { name: "New workspace" });
	await expect(dialog.getByRole("textbox", { name: "Name" })).toHaveValue("project");
	await dialog.getByRole("textbox", { name: "Name" }).fill("Diffra CLI");
	await dialog.getByRole("button", { name: "✦" }).click();
	await dialog.getByRole("button", { name: "#0E7490" }).click();
	await dialog.getByRole("button", { name: "Create" }).click();

	await expect(page.getByRole("button", { name: "Workspace: Diffra CLI" })).toBeVisible();
	const group = sidebar(page).getByRole("region", { name: "Diffra CLI" });
	await expect(group.locator(".ws").first()).toHaveText("✦");
	await expect(group.locator(".ws").first()).toHaveCSS("background-color", "rgb(14, 116, 144)");
	await send(page, "first task");
	await expect(transcript(page).getByText("Echo: first task")).toBeVisible();
	await expect(group.getByRole("button", { name: "first task" })).toHaveAttribute("aria-current", "page");
	expect(errors).toEqual([]);
	await close();
});

test("renames, pins, archives, restores and deletes a session from its menu", async () => {
	const { page, errors, close } = await launch();
	await startSession(page, "first task");
	await expect(transcript(page).getByText("Echo: first task")).toBeVisible();

	await (await sessionMenu(page, "first task")).getByRole("menuitem", { name: "Rename" }).click();
	const rename = page.getByRole("dialog", { name: "Rename session" });
	await rename.getByRole("textbox", { name: "Name" }).fill("Renamed task");
	await rename.getByRole("button", { name: "Save" }).click();
	await expect(sidebar(page).getByRole("button", { name: "Renamed task" })).toBeVisible();
	await expect(page.getByRole("heading", { name: "Renamed task" })).toBeVisible();

	await (await sessionMenu(page, "Renamed task")).getByRole("menuitem", { name: "Pin", exact: true }).click();
	await expect(
		sidebar(page).getByRole("region", { name: "Pinned" }).getByRole("button", { name: "Renamed task" }),
	).toBeVisible();

	await (await sessionMenu(page, "Renamed task")).getByRole("menuitem", { name: "Archive" }).click();
	await expect(sidebar(page).getByRole("button", { name: "Renamed task" })).toBeHidden();
	// Archived sessions are listed on Settings › Archived sessions; the sidebar has no Archived row.
	await expect(sidebar(page).getByRole("button", { name: /Archived/ })).toHaveCount(0);
	await sidebar(page).getByRole("button", { name: "Settings" }).click();
	await page.getByRole("navigation", { name: "Settings" }).getByRole("button", { name: "Archived sessions" }).click();
	const list = page.getByRole("list");
	await expect(list.getByText("Renamed task")).toBeVisible();
	await list.getByRole("button", { name: "Restore" }).click();
	await page.getByRole("button", { name: "← Back to sessions" }).click();
	await expect(sidebar(page).getByRole("button", { name: "Renamed task" })).toBeVisible();

	await (await sessionMenu(page, "Renamed task")).getByRole("menuitem", { name: "Delete…" }).click();
	await page
		.getByRole("dialog", { name: /Delete/ })
		.getByRole("button", { name: "Delete" })
		.click();
	await expect(sidebar(page).getByRole("button", { name: "Renamed task" })).toBeHidden();
	expect(errors).toEqual([]);
	await close();
});

test("lists sessions from an earlier run and opens them with their transcript", async () => {
	const first = await launch();
	await startSession(first.page, "remember me");
	await expect(transcript(first.page).getByText("Echo: remember me")).toBeVisible();
	await first.quit();

	const { page, errors, close } = await launch({ dir: first.dir });
	await sidebar(page).getByRole("button", { name: "remember me" }).click();
	await expect(transcript(page).getByText("Echo: remember me")).toBeVisible();
	await send(page, "and more");
	await expect(transcript(page).getByText("Echo: and more")).toBeVisible();
	expect(errors).toEqual([]);
	await close();
});

test("finds sessions by their messages and files by name with Ctrl K", async () => {
	const { page, errors, close } = await launch();
	await startSession(page, "alpha task");
	await expect(transcript(page).getByText("Echo: alpha task")).toBeVisible();
	await sidebar(page).getByRole("button", { name: "New session", exact: true }).click();

	await page.keyboard.press("Control+K");
	const palette = page.getByRole("dialog", { name: "Search sessions and files" });
	const input = palette.getByRole("textbox", { name: "Search sessions and files" });
	await input.fill("hello");
	await expect(palette.getByRole("option", { name: /hello\.txt/ })).toBeVisible();
	await input.fill("Echo: alpha");
	await expect(palette.getByRole("option", { name: /alpha task/ })).toBeVisible();
	await input.press("Enter");
	await expect(palette).toBeHidden();
	await expect(sidebar(page).getByRole("button", { name: "alpha task" })).toHaveAttribute("aria-current", "page");
	expect(errors).toEqual([]);
	await close();
});

test("asks for trust before the first message in a folder with project settings", async () => {
	const { page, project, errors, close } = await launch();
	mkdirSync(join(project, ".diffra"));
	writeFileSync(join(project, ".diffra", "settings.json"), "{}");
	await openWorkspace(page);
	await send(page, "trusted hello");
	const dialog = page.getByRole("dialog", { name: "Trust this folder?" });
	await expect(dialog.getByText(".diffra/settings.json")).toBeVisible();
	await dialog.getByRole("radio", { name: "Only this session" }).check();
	await dialog.getByRole("button", { name: "Continue" }).click();
	await expect(transcript(page).getByText("Echo: trusted hello")).toBeVisible();
	expect(errors).toEqual([]);
	await close();
});

test("exports a session as JSONL and imports it into a workspace", async () => {
	const importFile = join(tmpdir(), `diffra-e2e-import-${Date.now()}.jsonl`);
	const { app, page, dir, errors, close } = await launch({ env: { DIFFRA_E2E_IMPORT: importFile } });
	await startSession(page, "export me");
	await expect(transcript(page).getByText("Echo: export me")).toBeVisible();

	await (await sessionMenu(page, "export me")).getByRole("menuitem", { name: "Export…" }).click();
	const exportDialog = page.getByRole("dialog", { name: "Export session" });
	await exportDialog.getByRole("radio", { name: /JSONL/ }).check();
	await exportDialog.getByRole("button", { name: "Save as…" }).click();
	await expect(exportDialog).toBeHidden();
	copyFileSync(join(dir, "exports", "export me.jsonl"), importFile);

	// The original goes first: an imported copy keeps the session's id.
	await (await sessionMenu(page, "export me")).getByRole("menuitem", { name: "Delete…" }).click();
	await page
		.getByRole("dialog", { name: /Delete/ })
		.getByRole("button", { name: "Delete" })
		.click();
	await expect(sidebar(page).getByRole("button", { name: "export me" })).toBeHidden();

	await app.evaluate(({ Menu }) => {
		const file = Menu.getApplicationMenu()?.items.find((item) => item.label === "File");
		const item = file?.submenu?.items.find((entry) => entry.label === "Import Session…");
		if (!item) throw new Error("No File › Import Session….");
		item.click();
	});
	const importDialog = page.getByRole("dialog", { name: "Import session" });
	await expect(importDialog.getByText("2 messages")).toBeVisible();
	await importDialog.getByRole("button", { name: "Import" }).click();
	await expect(transcript(page).getByText("Echo: export me")).toBeVisible();
	rmSync(importFile, { force: true });
	expect(errors).toEqual([]);
	await close();
});

test("opens a session in its own window", async () => {
	const { app, page, errors, close } = await launch();
	await startSession(page, "window me");
	await expect(transcript(page).getByText("Echo: window me")).toBeVisible();
	const opened = app.waitForEvent("window");
	await (await sessionMenu(page, "window me")).getByRole("menuitem", { name: "Open in new window" }).click();
	const second = await opened;
	await expect(transcript(second).getByText("Echo: window me")).toBeVisible();
	await expect(sidebar(second)).toHaveCount(0);
	expect(errors).toEqual([]);
	await close();
});

test("goes back and forward between a session and the new-session page", async () => {
	const { page, errors, close } = await launch();
	await startSession(page, "history one");
	await expect(transcript(page).getByText("Echo: history one")).toBeVisible();
	await sidebar(page).getByRole("button", { name: "New session", exact: true }).click();
	await expect(page.getByRole("button", { name: "Workspace: project" })).toBeVisible();
	await page.getByRole("button", { name: "Back" }).click();
	await expect(transcript(page).getByText("Echo: history one")).toBeVisible();
	await page.getByRole("button", { name: "Forward" }).click();
	await expect(page.getByRole("button", { name: "Workspace: project" })).toBeVisible();
	expect(errors).toEqual([]);
	await close();
});
