// Runs sessions end to end on the faux model: the test entry (out/main/test-entry.js) answers "read <file>"
// with a read tool call, "slow" with a long streamed answer, "fail" with an error, and anything else with
// "Echo: <message>". Its folder picker opens the test's project folder.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { _electron as electron, expect, type Page, test } from "@playwright/test";

const testEntry = resolve(fileURLToPath(new URL("../out/main/test-entry.js", import.meta.url)));

async function launch() {
	const dir = mkdtempSync(join(tmpdir(), "diffra-e2e-"));
	const project = join(dir, "project");
	mkdirSync(project);
	writeFileSync(join(project, "hello.txt"), "hello from the file");
	writeFileSync(join(dir, "desktop-state.json"), JSON.stringify({ version: 1, settings: { language: "en" } }));
	const app = await electron.launch({
		args: [testEntry, `--user-data-dir=${dir}`],
		env: { ...process.env, DIFFRA_CODING_AGENT_DIR: join(dir, "agent"), DIFFRA_E2E_FOLDER: project },
	});
	const page = await app.firstWindow();
	const errors: string[] = [];
	page.on("console", (message) => {
		if (message.type() === "error") errors.push(message.text());
	});
	page.on("pageerror", (error) => errors.push(error.message));
	await page.waitForSelector(".card");
	const close = async () => {
		await app.close();
		rmSync(dir, { recursive: true, force: true });
	};
	return { page, errors, close };
}

/** Opens the project folder and starts a session with `text`. */
async function startSession(page: Page, text: string) {
	await page.getByRole("button", { name: "Open folder" }).click();
	await expect(page.getByRole("heading", { name: "Work in project" })).toBeVisible();
	await send(page, text);
}

async function send(page: Page, text: string, keys = "Enter") {
	const box = page.getByRole("textbox", { name: "Message" });
	await box.fill(text);
	await box.press(keys);
}

const transcript = (page: Page) => page.getByRole("log", { name: "Conversation" });
const sidebar = (page: Page) => page.getByRole("navigation", { name: "Workspaces and sessions" });

test("starts a session in a folder, runs a tool call, and collapses the steps when done", async () => {
	const { page, errors, close } = await launch();
	await expect(page.getByText("Open a folder to start")).toBeVisible();
	await startSession(page, "read hello.txt");

	await expect(transcript(page).getByText("The file says: hello from the file")).toBeVisible();
	await expect(transcript(page).locator(".umsg")).toHaveText("read hello.txt");
	const group = transcript(page).getByRole("button", { name: "Ran 1 tool" });
	await expect(group).toHaveAttribute("aria-expanded", "false");
	await group.click();
	const row = transcript(page).getByRole("button", { name: /read\s*hello\.txt/ });
	await row.click();
	await expect(transcript(page).locator(".tli-out")).toContainText("hello from the file");

	await expect(sidebar(page).getByRole("region", { name: "project" })).toBeVisible();
	await expect(sidebar(page).getByRole("button", { name: "read hello.txt" })).toHaveAttribute("aria-current", "page");
	await expect(page.getByRole("button", { name: "Send" })).toBeVisible();
	expect(errors).toEqual([]);
	await close();
});

test("brings a session back from its snapshot after the window reloads", async () => {
	const { page, errors, close } = await launch();
	await startSession(page, "first message");
	await expect(transcript(page).getByText("Echo: first message")).toBeVisible();
	await page.reload();
	await sidebar(page).getByRole("button", { name: "first message" }).click();
	await expect(transcript(page).getByText("Echo: first message")).toBeVisible();
	await send(page, "second message");
	await expect(transcript(page).getByText("Echo: second message")).toBeVisible();
	expect(errors).toEqual([]);
	await close();
});

test("steers and queues while a run goes on, then stops a run", async () => {
	const { page, errors, close } = await launch();
	await startSession(page, "slow");
	const stop = page.getByRole("button", { name: "Stop" });
	await expect(stop).toBeVisible();

	await send(page, "now");
	await send(page, "later", "Alt+Enter");
	const waiting = page.getByRole("list", { name: "Waiting messages" });
	await expect(waiting.getByRole("listitem")).toHaveText([/Steer\s*now/, /Queued\s*later/]);

	await expect(transcript(page).getByText("Echo: now")).toBeVisible({ timeout: 20_000 });
	await expect(transcript(page).getByText("Echo: later")).toBeVisible({ timeout: 20_000 });
	await expect(waiting).toBeHidden();
	await expect(transcript(page).locator(".umsg")).toHaveText(["slow", "now", "later"]);
	await expect(page.getByRole("button", { name: "Send" })).toBeVisible();

	await send(page, "slow again");
	await stop.click();
	await expect(transcript(page).getByText("Stopped")).toBeVisible();
	await expect(page.getByRole("button", { name: "Send" })).toBeVisible();
	expect(errors).toEqual([]);
	await close();
});

test("renders markdown answers, and shows a failed run in the transcript and the sidebar", async () => {
	const { page, errors, close } = await launch();
	await startSession(page, "say **bold** and `code`");
	await expect(transcript(page).locator(".narr strong")).toHaveText("bold");
	await expect(transcript(page).locator(".narr code")).toHaveText("code");

	await send(page, "fail now");
	await expect(transcript(page).getByRole("alert")).toHaveText("Faux failure");
	await expect(sidebar(page).getByRole("img", { name: "Failed" })).toBeVisible();
	expect(errors).toEqual([]);
	await close();
});
