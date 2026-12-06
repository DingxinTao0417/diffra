// Report a problem and About & updates end to end (S13). Reports are recorded by the test entry, never uploaded;
// the release feed is the test entry's fake, never update.diffra.dev; links and folders go to its recorders.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type ElectronApplication, expect, type Page, test } from "@playwright/test";
import { launch, openedLinks, openedPaths, startedEditors, startSession, transcript } from "./helpers.ts";

const nav = (page: Page) => page.getByRole("navigation", { name: "Settings" });

interface RecordedReport {
	files: Array<{ name: string; text: string }>;
	token: string | undefined;
}

function sentReports(app: ElectronApplication): Promise<RecordedReport[]> {
	return app.evaluate(
		() => (globalThis as { diffraE2eReports?: { sent: RecordedReport[] } }).diffraE2eReports?.sent ?? [],
	);
}

function openReport(app: ElectronApplication): Promise<void> {
	return app.evaluate(({ Menu }) => {
		const help = Menu.getApplicationMenu()?.items.find((item) => item.label === "Help");
		const report = help?.submenu?.items.find((item) => item.label === "Report a Problem…");
		if (!report) throw new Error("No Help › Report a Problem….");
		report.click();
	});
}

test("Report a problem shows the whole report, saves it as a zip, and sends it only on Send", async () => {
	const { app, page, dir, errors, close } = await launch({ settings: { externalEditor: "code --wait" } });
	writeFileSync(
		join(dir, "agent", "crashes.json"),
		JSON.stringify([{ timestamp: "2026-11-21T18:02:00Z", version: "0.2.1", message: "TypeError in vim-mode" }]),
	);
	await startSession(page, "hello");
	await expect(transcript(page).getByText("Echo: hello")).toBeVisible();
	await openReport(app);
	await expect(page.getByRole("heading", { name: "Report a problem", level: 1 })).toBeVisible();
	await expect(page.getByText(/Diffra crashed on .* \(TypeError in vim-mode\)/)).toBeVisible();
	await page.getByRole("textbox", { name: /What went wrong/ }).fill("The editor froze after a paste.");
	await expect(page.getByRole("combobox", { name: "Session" })).toHaveValue(/.+/);
	await expect(page.getByText("Upload host: bug-reports.test").first()).toBeVisible();

	// A summary from the session's model, edited by the user.
	await page.getByRole("radio", { name: /Include a summary written by Faux Model/ }).check();
	await page.getByRole("button", { name: "Write the summary" }).click();
	await expect(page.getByText(/What the user was doing/)).toBeVisible();
	await page.getByRole("main").getByRole("button", { name: "Edit" }).click();
	await page.getByRole("textbox", { name: "Summary" }).fill("## What went wrong\nThe editor froze.");
	await page.getByRole("main").getByRole("button", { name: "Done" }).click();

	// Upload shows every file in full first; nothing has left.
	await page.getByRole("button", { name: "Upload report…" }).click();
	await expect(
		page.getByRole("heading", { name: "This is everything the report sends to bug-reports.test" }),
	).toBeVisible();
	await expect(page.locator(".report-file summary")).toHaveText([
		/^report\.json · /,
		/^diagnostics\.json · /,
		/^summary\.md · /,
	]);
	const shownReport = await page.locator(".report-text").first().textContent();
	expect(shownReport).toContain('"hint": "The editor froze after a paste."');
	expect(shownReport).not.toContain("faux-key");
	await expect(page.locator(".report-text").nth(1)).toContainText("TypeError in vim-mode");
	await expect(page.locator(".report-text").nth(2)).toContainText("The editor froze.");
	expect(await sentReports(app)).toEqual([]);

	// Save as zip keeps it on disk, where the user picks.
	await page.getByRole("button", { name: "Save as zip" }).click();
	await expect(page.getByText(/^Saved to .*diffra-bug-report-.*\.zip$/)).toBeVisible();
	const zip = (await page.getByText(/^Saved to /).textContent())?.replace(/^Saved to /, "") ?? "";
	expect(zip.startsWith(join(dir, "exports"))).toBe(true);
	expect(readFileSync(zip).readUInt32LE(0)).toBe(0x04034b50);

	// Send report: exactly what was shown goes out, and the crash it carried is cleared.
	await page.getByRole("button", { name: "Send report" }).click();
	await expect(page.getByText(/^Uploaded\. Report ID br_e2e1$/)).toBeVisible();
	const sent = await sentReports(app);
	expect(sent).toHaveLength(1);
	expect(sent[0]?.files.map(({ name }) => name)).toEqual(["report.json", "diagnostics.json", "summary.md"]);
	expect(sent[0]?.files[0]?.text.trim()).toBe(shownReport?.trim());
	expect(sent[0]?.token).toBeUndefined();
	expect(existsSync(join(dir, "agent", "crashes.json"))).toBe(false);

	// The logs and diagnostics: the agent folder, mcp.log in the editor.
	await page.getByRole("button", { name: "Open folder" }).click();
	await expect.poll(async () => (await openedPaths(app))?.at(-1)).toBe(join(dir, "agent"));
	await page.getByRole("main").getByRole("button", { name: "View" }).first().click();
	await expect.poll(async () => (await startedEditors(app))?.at(-1)?.target).toBe(join(dir, "agent", "mcp.log"));

	// Offline mode: uploading is off, Save as zip stays.
	await app.evaluate(() => {
		const reports = (globalThis as { diffraE2eReports?: { offline: boolean } }).diffraE2eReports;
		if (reports) reports.offline = true;
	});
	await nav(page).getByRole("button", { name: "General" }).click();
	await openReport(app);
	await expect(page.getByText("Offline mode: uploading needs network. Save as zip instead.")).toBeVisible();
	await expect(page.getByRole("button", { name: "Upload report…" })).toBeDisabled();
	expect(errors).toEqual([]);
	await close();
});

test("About shows the versions, What's new and the environment, and installs an update from the feed", async () => {
	const { app, page, dir, errors, close } = await launch();
	// Help › About Diffra opens the page.
	await app.evaluate(({ Menu }) => {
		const help = Menu.getApplicationMenu()?.items.find((item) => item.label === "Help");
		const about = help?.submenu?.items.find((item) => item.label === "About Diffra");
		if (!about) throw new Error("No Help › About Diffra.");
		about.click();
	});
	await expect(page.getByRole("heading", { name: "Diffra Desktop", level: 1 })).toBeVisible();
	await expect(page.getByText(/^\S+ · agent core 0\.2\.1 \(MIT\) · based on pi \(MIT\)$/)).toBeVisible();

	// What's new: the agent core's releases, the newest open.
	await expect(page.getByRole("heading", { name: "What's new" })).toBeVisible();
	await expect(page.locator(".release summary").first()).toHaveText("0.2.1 · 2026-11-23");
	await expect(page.locator(".release").first()).toContainText("sits in the queue");

	// Environment: the test's agent folder, opened through the recorder.
	const environment = page.locator("#setting-environment");
	await expect(environment.getByRole("row", { name: /Agent folder/ })).toContainText(join(dir, "agent"));
	await expect(environment.getByRole("row", { name: /Sandbox/ })).toContainText("Off");
	await expect(environment.getByRole("row", { name: /ripgrep · fd/ })).toBeVisible();
	await environment
		.getByRole("row", { name: /Agent folder/ })
		.getByRole("button", { name: "Open" })
		.click();
	await expect.poll(async () => (await openedPaths(app))?.at(-1)).toBe(join(dir, "agent"));

	// The automatic check at start found nothing; the feed now offers 0.3.0, downloaded and ready to install.
	const update = page.getByRole("region", { name: "Update" });
	await expect(update).toContainText("Diffra is up to date.");
	await app.evaluate(() => {
		const feed = (globalThis as { diffraE2eUpdate?: { next: unknown } }).diffraE2eUpdate;
		if (feed) feed.next = { version: "0.3.0", notes: "Adds the tray and start at login.", date: "2026-12-01" };
	});
	await page.getByRole("button", { name: "Check now" }).click();
	await expect(update).toContainText(/Downloading 0\.3\.0… \d+%/);
	await expect(update).toContainText("0.3.0 is ready to install.");
	await update.getByRole("button", { name: "Release notes" }).click();
	await expect(update).toContainText("Adds the tray and start at login.");
	await update.getByRole("button", { name: "Restart to update" }).click();
	await expect
		.poll(() =>
			app.evaluate(() => (globalThis as { diffraE2eUpdate?: { installs: number } }).diffraE2eUpdate?.installs),
		)
		.toBe(1);

	// Automatic checks are a setting; links open in the system browser.
	const auto = page.getByRole("switch", { name: "Check for updates automatically" });
	await expect(auto).toHaveAttribute("aria-checked", "true");
	await auto.click();
	await expect(auto).toHaveAttribute("aria-checked", "false");
	// The page never navigates (main sends web links to the system browser), so the click waits for no navigation.
	await page.getByRole("link", { name: "Privacy" }).dispatchEvent("click");
	await expect.poll(async () => (await openedLinks(app))?.at(-1)).toBe("https://diffra.dev/en/privacy.html");
	expect(errors).toEqual([]);
	await close();
});
