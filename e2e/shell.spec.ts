// The app shell end to end (S13): the tray menu (read and clicked through the test entry's recorder, so no icon is
// made), closing the last window as the setting says, Start at login (recorded, never set), the question before
// quitting while a run goes on, and the notification of a run that finished while nobody looked.
import { rmSync } from "node:fs";
import { type ElectronApplication, expect, test } from "@playwright/test";
import { launch, notices, openWorkspace, send, sidebar, startSession, transcript } from "./helpers.ts";

const mod = process.platform === "darwin" ? "Meta" : "Control";

interface RecordedItem {
	label?: string;
	enabled?: boolean;
	type?: string;
	click?: () => void;
}

/** The tray menu's labels as the app last showed it; a separator reads as "". */
function trayLabels(app: ElectronApplication): Promise<string[]> {
	return app.evaluate(() =>
		((globalThis as { diffraE2eTray?: { menu: RecordedItem[] } }).diffraE2eTray?.menu ?? []).map((item) =>
			item.type === "separator" ? "" : `${item.label ?? ""}${item.enabled === false ? " (disabled)" : ""}`,
		),
	);
}

/** Clicks a tray menu item by its label. */
async function clickTray(app: ElectronApplication, label: string): Promise<void> {
	await app.evaluate((_electron, wanted) => {
		const item = (globalThis as { diffraE2eTray?: { menu: RecordedItem[] } }).diffraE2eTray?.menu.find(
			(entry) => entry.label === wanted,
		);
		if (!item?.click) throw new Error(`The tray has no item "${wanted}".`);
		item.click();
	}, label);
}

/** Sets the answer the next question before quitting gets, and reads the questions asked so far. */
function quitting(app: ElectronApplication, answer?: boolean) {
	return app.evaluate((_electron, next) => {
		const recorder = (globalThis as { diffraE2eQuit?: { answer: boolean; questions: unknown[] } }).diffraE2eQuit;
		if (!recorder) throw new Error("No quit recorder.");
		if (next !== undefined) recorder.answer = next;
		return recorder.questions;
	}, answer);
}

test("the tray menu says what waits and runs, and its items open the session, a new session and the app", async () => {
	const { app, page, errors, close } = await launch();
	await expect
		.poll(() => trayLabels(app))
		.toEqual(["New session", "Open Diffra", "Pause goals (disabled)", "", "Quit Diffra"]);
	await startSession(page, "slow");
	await expect.poll(() => trayLabels(app)).toContain("1 session running (disabled)");
	await expect.poll(() => trayLabels(app)).toContain("Quit Diffra (stops 1 session)");
	await expect(transcript(page).getByText("Line 60 of a slow answer.")).toBeVisible({ timeout: 20_000 });
	await expect.poll(() => trayLabels(app)).toContain("Quit Diffra");

	// A session that waits for the user leads the menu; clicking it opens the session at its request.
	await send(page, "/e2e-pick");
	await expect
		.poll(() => trayLabels(app))
		.toEqual([
			"Waiting for you (disabled)",
			"slow · approval",
			"",
			"1 session running (disabled)",
			"New session",
			"Open Diffra",
			"Pause goals (disabled)",
			"",
			"Quit Diffra (stops 1 session)",
		]);
	await sidebar(page).getByRole("button", { name: "New session", exact: true }).click();
	await expect(page.getByRole("button", { name: "Workspace: project" })).toBeVisible();
	await clickTray(app, "slow · approval");
	await expect(page.getByRole("region", { name: "deploy-helper: which environment?" })).toBeVisible();
	await page.keyboard.press("Escape");
	await expect(transcript(page).getByText("Picked nothing")).toBeVisible();

	// New session goes to the new-session page; Settings › General previews the menu.
	await clickTray(app, "New session");
	await expect(page.getByRole("button", { name: "Workspace: project" })).toBeVisible();
	await page.keyboard.press(`${mod}+Comma`);
	const preview = page.getByRole("list", { name: "Tray menu preview" });
	await expect(preview.getByRole("listitem")).toHaveText([
		/^New session/,
		"Open Diffra",
		"Pause goals",
		"Quit Diffra",
	]);
	expect(errors).toEqual([]);
	await close();
});

test("closing the last window keeps Diffra in the tray, or quits it when the setting says Quit", async () => {
	const { app, page, dir, errors } = await launch();
	await openWorkspace(page);
	await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.close());
	await expect.poll(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)).toBe(0);
	// Still running, in the tray: Open Diffra brings a window back.
	const opened = app.waitForEvent("window");
	await clickTray(app, "Open Diffra");
	const window = await opened;
	await window.waitForSelector(".card");
	await expect(window.getByRole("button", { name: "Workspace: project" })).toBeVisible();
	await window.keyboard.press(`${mod}+Comma`);
	await window
		.getByRole("group", { name: "Closing the last window" })
		.getByRole("button", { name: "Quit", exact: true })
		.click();
	const closed = app.waitForEvent("close");
	await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.close());
	await closed;
	expect(errors).toEqual([]);
	rmSync(dir, { recursive: true, force: true });
});

test("Start at login sets the system's login item, which the test entry records", async () => {
	const { app, page, errors, close } = await launch();
	await page.keyboard.press(`${mod}+Comma`);
	const toggle = page.getByRole("switch", { name: "Start at login" });
	await expect(toggle).toHaveAttribute("aria-checked", "false");
	await toggle.click();
	await expect(toggle).toHaveAttribute("aria-checked", "true");
	await toggle.click();
	await expect(toggle).toHaveAttribute("aria-checked", "false");
	expect(
		await app.evaluate(() => (globalThis as { diffraE2eLogin?: { calls: boolean[] } }).diffraE2eLogin?.calls),
	).toEqual([true, false]);
	expect(errors).toEqual([]);
	await close();
});

test("asks before quitting while a run goes on, keeps running on Cancel and quits once the user agrees", async () => {
	const { app, page, dir, errors } = await launch();
	await startSession(page, "slow");
	await expect.poll(() => trayLabels(app)).toContain("Quit Diffra (stops 1 session)");
	await quitting(app, false);
	await clickTray(app, "Quit Diffra (stops 1 session)");
	await expect.poll(() => quitting(app)).toEqual([{ running: ["slow"], goals: [], loops: [] }]);
	// Kept: the window and its run go on.
	await expect(transcript(page).getByText("Line 2 of a slow answer.")).toBeVisible();
	await quitting(app, true);
	const closed = app.waitForEvent("close");
	await clickTray(app, "Quit Diffra (stops 1 session)");
	await closed;
	expect(errors).toEqual([]);
	rmSync(dir, { recursive: true, force: true });
});

test("notifies when a run finishes while nobody looks, opens the session from it, and stays quiet when turned off", async () => {
	const { app, page, errors, close } = await launch();
	await startSession(page, "slow");
	await sidebar(page).getByRole("button", { name: "New session", exact: true }).click();
	await expect(page.getByRole("button", { name: "Workspace: project" })).toBeVisible();
	await expect
		.poll(() => notices(app), { timeout: 20_000 })
		.toContainEqual({ title: "Diffra finished", body: "slow" });
	await app.evaluate(() =>
		(globalThis as { diffraE2eNotices?: Array<{ title: string; click(): void }> }).diffraE2eNotices
			?.find(({ title }) => title === "Diffra finished")
			?.click(),
	);
	await expect(transcript(page).getByText("Line 60 of a slow answer.")).toBeVisible();

	// Off in Settings › General: the next run that ends out of sight tells nothing.
	await page.keyboard.press(`${mod}+Comma`);
	await page.getByRole("switch", { name: "System notifications" }).click();
	await expect(page.getByRole("switch", { name: "System notifications" })).toHaveAttribute("aria-checked", "false");
	await page.getByRole("button", { name: "← Back to sessions" }).click();
	await send(page, "slow again");
	await sidebar(page).getByRole("button", { name: "New session", exact: true }).click();
	await page.waitForTimeout(7000);
	expect((await notices(app)).filter(({ title }) => title === "Diffra finished")).toHaveLength(1);
	expect(errors).toEqual([]);
	await close();
});
