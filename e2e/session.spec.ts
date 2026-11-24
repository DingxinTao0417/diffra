// Runs sessions end to end on the faux model; see helpers.ts for what the test entry answers.
import { expect, test } from "@playwright/test";
import { launch, send, sidebar, startSession, transcript } from "./helpers.ts";

test("starts a session in a folder, runs a tool call, and collapses the steps when done", async () => {
	const { page, errors, close } = await launch();
	// Without a project the new-session page starts in the default workspace; the session starts in a project.
	await expect(page.getByRole("button", { name: "Workspace: Default" })).toBeVisible();
	await startSession(page, "read hello.txt");

	await expect(transcript(page).getByText("The file says: hello from the file")).toBeVisible();
	await expect(transcript(page).locator(".umsg")).toHaveText("read hello.txt");
	const group = transcript(page).getByRole("button", { name: "Ran 1 tool" });
	await expect(group).toHaveAttribute("aria-expanded", "false");
	await group.click();
	const row = transcript(page).getByRole("button", { name: /Read\s*hello\.txt/ });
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
