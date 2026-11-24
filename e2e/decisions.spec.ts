// The decision area end to end: approvals in Ask mode (commands, edits, Explain, deny with a note, Esc) and the
// lines they leave in the conversation, the agent's questions (with the countdown that takes the recommended options,
// set in Settings › General), plan approval from plan mode, extension dialogs with a countdown, approvals the test
// extension asks for directly (Auto-approve blocks, hooks, the sandbox), a real sandbox denial, two windows on
// one session, the system notification, the approval tiers and Settings › Permissions & sandbox.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { launch, notices, openedPaths, openWorkspace, send, sidebar, startSession, transcript } from "./helpers.ts";

const ASK = { approvalMode: "default" };
const box = (page: Page) => page.getByRole("textbox", { name: "Message" });
const dock = (page: Page, name: string | RegExp) => page.getByRole("region", { name });

test("asks before a command in Ask mode, explains it and allows it once", async () => {
	const { page, errors, close } = await launch();
	await startSession(page, "hello");
	await expect(transcript(page).getByText("Echo: hello")).toBeVisible();

	// The CLI's default is Full access; the composer switches the session to Ask.
	await page.getByRole("button", { name: "Approval mode: Full access" }).click();
	const menu = page.getByRole("menu", { name: "Approval mode" });
	await expect(menu.getByRole("menuitemradio", { name: /^Full access/ })).toHaveAttribute("aria-checked", "true");
	await menu.getByRole("menuitemradio", { name: /^Ask/ }).click();
	await expect(page.getByRole("button", { name: "Approval mode: Ask" })).toBeVisible();

	await send(page, "run echo approved");
	const approval = dock(page, "Shell wants to run a command");
	await expect(approval.locator(".pre")).toHaveText("echo approved");
	await expect(sidebar(page).getByText("waiting")).toBeVisible();
	await expect(box(page)).toBeDisabled();
	await approval.getByRole("button", { name: "Explain" }).click();
	await expect(approval.getByText("Prints text in the project folder. Nothing on disk changes.")).toBeVisible();
	await expect(approval.getByRole("button", { name: "Always allow echo" })).toBeVisible();
	await approval.getByRole("button", { name: "Allow once" }).click();
	await expect(approval).toBeHidden();
	await expect(transcript(page).getByText("Tool result: approved")).toBeVisible();
	await expect(box(page)).toBeEnabled();
	await expect(sidebar(page).getByText("waiting")).toBeHidden();
	// The call's group, opened, keeps what was asked and decided.
	await transcript(page)
		.getByRole("button", { name: /^Ran 1 command/ })
		.click();
	await expect(transcript(page).locator(".tli-approval")).toHaveText("Allowed once: echo approved");
	expect(errors).toEqual([]);
	await close();
});

test("picks the approval mode on the new-session page, and the session starts in it", async () => {
	const { page, errors, close } = await launch();
	await openWorkspace(page);
	// Before a session exists the control shows the mode sessions start in: the CLI's default, Full access.
	const control = page.getByRole("button", { name: "Approval mode: Full access" });
	const menu = page.getByRole("menu", { name: "Approval mode" });
	// A second click on the control closes its menu.
	await control.click();
	await expect(menu).toBeVisible();
	await control.click();
	await expect(menu).toBeHidden();
	await control.click();
	await menu.getByRole("menuitemradio", { name: /^Ask/ }).click();
	await expect(page.getByRole("button", { name: "Approval mode: Ask" })).toBeVisible();

	await send(page, "run echo from-home");
	const approval = dock(page, "Shell wants to run a command");
	await expect(approval.locator(".pre")).toHaveText("echo from-home");
	await expect(page.getByRole("button", { name: "Approval mode: Ask" })).toBeVisible();
	await approval.getByRole("button", { name: "Allow once" }).click();
	await expect(approval).toBeHidden();
	expect(errors).toEqual([]);
	await close();
});

test("denies a command with a note for the agent, Esc denies, and a failed explanation offers a retry", async () => {
	const { page, errors, close } = await launch({ settings: ASK });
	await startSession(page, "run echo nope");
	const approval = dock(page, "Shell wants to run a command");
	await approval.getByRole("button", { name: "Deny" }).click();
	const note = approval.getByRole("textbox", { name: "Tell Diffra what to do instead (optional)" });
	await note.fill("use printf");
	await note.press("Enter");
	await expect(
		transcript(page).getByText(/The tool failed: The user denied this bash call\. The user said: use printf/),
	).toBeVisible();
	// A failed call's group stays open, with the line of the denial and its note.
	await expect(transcript(page).locator(".tli-approval")).toHaveText(["Denied: echo nope · note: use printf"]);

	await send(page, "run unexplainable");
	await approval.getByRole("button", { name: "Explain", exact: true }).click();
	await expect(approval.getByText("Couldn't explain this one.")).toBeVisible();
	await expect(approval.getByRole("button", { name: "Retry" })).toBeVisible();
	await page.keyboard.press("Escape");
	await expect(approval).toBeHidden();
	await expect(transcript(page).getByText("The tool failed: The user denied this bash call.").last()).toBeVisible();
	await expect(transcript(page).locator(".tli-approval").last()).toHaveText("Denied: unexplainable");
	expect(errors).toEqual([]);
	await close();
});

test("approval lines stay with the session when it opens again, and automatic allows leave none", async () => {
	const { page, dir, errors, quit } = await launch({ settings: ASK });
	await startSession(page, "run echo kept");
	await dock(page, "Shell wants to run a command").getByRole("button", { name: "Allow once" }).click();
	await expect(transcript(page).getByText("Tool result: kept")).toBeVisible();
	await send(page, "run rm -rf build");
	const approval = dock(page, "Shell wants to run a command");
	await approval.getByRole("button", { name: "Deny" }).click();
	await approval.getByRole("textbox", { name: "Tell Diffra what to do instead (optional)" }).fill("keep the cache");
	await approval.getByRole("button", { name: "Deny" }).click();
	await expect(transcript(page).getByText(/The user said: keep the cache/)).toBeVisible();
	// Full access lets the next command through without asking: no line.
	await page.getByRole("button", { name: "Approval mode: Ask" }).click();
	await page
		.getByRole("menu", { name: "Approval mode" })
		.getByRole("menuitemradio", { name: /^Full access/ })
		.click();
	await send(page, "run echo free");
	await expect(transcript(page).getByText("Tool result: free")).toBeVisible();
	await expect(page.getByRole("button", { name: "Send" })).toBeVisible();
	expect(errors).toEqual([]);
	await quit();

	const again = await launch({ dir });
	await sidebar(again.page).getByRole("button", { name: "run echo kept" }).click();
	await expect(transcript(again.page).getByText("Tool result: free")).toBeVisible();
	const closed = transcript(again.page).locator(".tlg-h[aria-expanded=false]");
	while ((await closed.count()) > 0) await closed.first().click();
	await expect(transcript(again.page).locator(".tli-approval")).toHaveText([
		"Allowed once: echo kept",
		"Denied: rm -rf build · note: keep the cache",
	]);
	expect(again.errors).toEqual([]);
	await again.close();
});

test("shows an edit's diff and allows edits for the rest of the session", async () => {
	const { page, project, errors, close } = await launch({ settings: ASK });
	await startSession(page, "edit hello.txt hello goodbye");
	const approval = dock(page, "Edit hello.txt?");
	await expect(approval.locator(".dl.del")).toContainText("hello from the file");
	await expect(approval.locator(".dl.add")).toContainText("goodbye from the file");
	await approval.getByRole("button", { name: "Allow edits this session" }).click();
	await expect(transcript(page).getByText(/Tool result: Successfully replaced/)).toBeVisible();
	expect(readFileSync(join(project, "hello.txt"), "utf8")).toBe("goodbye from the file");

	await send(page, "edit hello.txt goodbye farewell");
	await expect(transcript(page).getByText(/Tool result: Successfully replaced/)).toHaveCount(2);
	await expect(approval).toBeHidden();
	expect(readFileSync(join(project, "hello.txt"), "utf8")).toBe("farewell from the file");
	await expect(page.getByRole("button", { name: "Approval mode: Ask" })).toBeVisible();
	expect(errors).toEqual([]);
	await close();
});

test("answers the agent's questions page by page and keeps the record in the transcript", async () => {
	const { page, errors, close } = await launch();
	await startSession(page, "ask questions");
	const first = dock(page, "Where does --priority go?");
	await expect(first.getByText("1/2")).toBeVisible();
	await expect(first.getByRole("button", { name: /Text first, flag after\s*Recommended/ })).toBeVisible();
	// The second question has no recommended option: nothing counts down.
	await expect(first.getByText(/continues with the recommended options/)).toBeHidden();
	await expect(first.getByRole("button", { name: /^1\s*Text first/ })).toBeFocused();
	await expect(box(page)).toBeHidden();
	await expect(sidebar(page).getByText("question", { exact: true })).toBeVisible();
	await first.getByRole("button", { name: /^2\s*Flag first/ }).click();

	const second = dock(page, "Which outputs should the list command support?");
	await expect(second.getByText("2/2")).toBeVisible();
	await second.getByRole("button", { name: "Table" }).click();
	await second.getByRole("button", { name: "JSON" }).click();
	await second.getByRole("button", { name: "Send answers" }).click();

	const card = transcript(page).getByRole("region", { name: "Questions" });
	await expect(card.getByText("answered", { exact: true })).toBeVisible();
	await expect(card.getByText("Answered by you")).toBeVisible();
	await expect(card.getByText("Flag first")).toBeVisible();
	await expect(card.getByText("Table, JSON")).toBeVisible();
	await expect(transcript(page).getByText(/Tool result: The user answered/)).toBeVisible();
	await expect(box(page)).toBeVisible();

	await send(page, "ask questions");
	const own = dock(page, "Where does --priority go?").getByRole("textbox", { name: "Other answer…" });
	await own.fill("Either works");
	await own.press("Enter");
	await dock(page, /Which outputs/)
		.getByRole("button", { name: "No preference" })
		.click();
	const record = transcript(page).getByRole("region", { name: "Questions" }).last();
	await expect(record.getByText("Either works")).toBeVisible();
	await expect(record.getByText("No preference")).toBeVisible();
	expect(errors).toEqual([]);
	await close();
});

test("questions that all have a recommended option count down, pause while looked at, and go on with those", async () => {
	const { page, dir, errors, close } = await launch();
	await openWorkspace(page);
	// Settings › General: 60 seconds by default; this test sets 30.
	await sidebar(page)
		.getByRole("button", { name: /^Settings/ })
		.click();
	const wait = page.getByRole("group", { name: "Unanswered questions" });
	await expect(wait.getByRole("button", { name: "60 seconds" })).toHaveAttribute("aria-pressed", "true");
	await wait.getByRole("button", { name: "30 seconds" }).click();
	await expect(wait.getByRole("button", { name: "30 seconds" })).toHaveAttribute("aria-pressed", "true");
	await expect
		.poll(() => JSON.parse(readFileSync(join(dir, "desktop-state.json"), "utf8")).settings.questionTimeout)
		.toBe("30");
	await page.getByRole("navigation", { name: "Settings" }).getByRole("button", { name: "← Back to sessions" }).click();

	// The window's clock runs only as the test moves it: no test waits half a minute.
	await page.clock.install();
	await send(page, "ask recommended");
	const panel = dock(page, "Where does --priority go?");
	await expect(panel.getByText("No answer in 30s continues with the recommended options")).toBeVisible();
	// The panel leaves the focus outside, so the countdown runs until the user comes to it.
	await expect(panel.getByRole("button", { name: /^1\s*Text first/ })).not.toBeFocused();
	await page.clock.fastForward(10_000);
	await expect(panel.getByText("No answer in 20s continues with the recommended options")).toBeVisible();
	await panel.hover();
	await expect(panel.getByText("Paused while you look · 20s left")).toBeVisible();
	await page.clock.fastForward(20_000);
	await expect(panel.getByText("Paused while you look · 20s left")).toBeVisible();
	await page.mouse.move(5, 450);
	await expect(panel.getByText("No answer in 20s continues with the recommended options")).toBeVisible();
	await page.clock.fastForward(21_000);
	await expect(panel).toBeHidden();
	const card = transcript(page).getByRole("region", { name: "Questions" });
	await expect(card.getByText("No answer in 30s: continued with the recommended option")).toBeVisible();
	await expect(card.getByText("Text first, flag after")).toBeVisible();
	await expect(card.getByText("JSON", { exact: true })).toBeVisible();
	await expect(transcript(page).getByText(/Tool result: The user answered/)).toBeVisible();

	// Take my time stops it; the user answers later.
	await expect(page.getByRole("button", { name: "Send" })).toBeVisible();
	await send(page, "ask recommended");
	await panel.getByRole("button", { name: "Take my time" }).click();
	await expect(panel.getByText(/continues with the recommended options|Paused while you look/)).toBeHidden();
	await page.mouse.move(5, 450);
	await page.clock.fastForward(60_000);
	await expect(panel).toBeVisible();
	await panel.getByRole("button", { name: /^2\s*Flag first/ }).click();
	await dock(page, "Which output should the list command start with?")
		.getByRole("button", { name: /Markdown/ })
		.click();
	await expect(card.last().getByText("Answered by you")).toBeVisible();

	// Off: nothing counts down.
	await expect(page.getByRole("button", { name: "Send" })).toBeVisible();
	await sidebar(page)
		.getByRole("button", { name: /^Settings/ })
		.click();
	await wait.getByRole("button", { name: "Wait" }).click();
	await page.getByRole("navigation", { name: "Settings" }).getByRole("button", { name: "← Back to sessions" }).click();
	await sidebar(page).getByRole("button", { name: "ask recommended" }).click();
	await send(page, "ask recommended");
	await expect(panel.getByRole("button", { name: /^1\s*Text first/ })).toBeFocused();
	await expect(panel.getByText(/continues with the recommended options/)).toBeHidden();
	expect(errors).toEqual([]);
	await close();
});

test("enters plan mode with Shift Tab, approves the plan with Auto-approve, and the card shows the whole plan", async () => {
	const { app, page, project, errors, close } = await launch({ settings: ASK });
	await startSession(page, "hello");
	await expect(transcript(page).getByText("Echo: hello")).toBeVisible();
	await box(page).press("Shift+Tab");
	await expect(page.getByRole("button", { name: "Leave plan mode" })).toBeVisible();
	await expect(page.getByRole("button", { name: "Approval mode: Ask" })).toBeVisible();

	await send(page, "plan IPC layer");
	const card = transcript(page).getByRole("region", { name: "Plan: IPC layer" });
	await expect(card.getByText("waiting for approval")).toBeVisible();
	await expect(card.getByText(".diffra/plans/ipc-layer.md · 5 steps")).toBeVisible();
	await expect(card.getByText("1. Main process owns one runtime per open session")).toBeVisible();
	await expect(card.getByText("+ 3 more")).toBeVisible();
	expect(existsSync(join(project, ".diffra", "plans", "ipc-layer.md"))).toBe(true);

	const panel = dock(page, "Implement this plan?");
	await expect(panel.getByRole("button", { name: /Yes, and go back to Ask/ })).toHaveAttribute("aria-pressed", "true");
	await expect(panel.getByRole("button", { name: "Edit plan file" })).toBeVisible();
	await expect(panel.getByRole("button", { name: /Model: faux-1/ })).toBeVisible();
	await page.keyboard.press("ArrowDown");
	await expect(panel.getByRole("button", { name: /Yes, with Auto-approve/ })).toHaveAttribute("aria-pressed", "true");
	await page.keyboard.press("Enter");
	await expect(card.getByText("approved · Auto-approve")).toBeVisible();
	await expect(page.getByRole("button", { name: "Approval mode: Auto-approve" })).toBeVisible();
	await expect(page.getByRole("button", { name: "Leave plan mode" })).toBeHidden();
	// The card opens in place: every step, then the plan as the agent wrote it.
	await expect(card.getByText("Reconnect a window to a running session")).toBeHidden();
	await card.getByRole("button", { name: "Show the whole plan" }).click();
	await expect(card.getByText("+ 3 more")).toBeHidden();
	await expect(card.locator(".efc-i")).toHaveCount(5);
	await expect(card.getByText(/^5\. Reconnect a window to a running session/)).toBeVisible();
	await expect(card.locator(".plan-whole").getByRole("heading", { name: "IPC layer" })).toBeVisible();
	await card.getByRole("button", { name: "Edit plan file" }).click();
	await expect.poll(() => openedPaths(app)).toEqual([join(project, ".diffra", "plans", "ipc-layer.md")]);
	await card.getByRole("button", { name: "Hide the plan" }).click();
	await expect(card.getByText("+ 3 more")).toBeVisible();
	expect(errors).toEqual([]);
	await close();
});

test("keeps planning with a note, Esc keeps planning, and the plan chip ends plan mode", async () => {
	const { page, errors, close } = await launch({ settings: ASK });
	await startSession(page, "hello");
	await expect(transcript(page).getByText("Echo: hello")).toBeVisible();
	await page.getByRole("button", { name: "Add", exact: true }).click();
	await page.getByRole("menu", { name: "Add" }).getByRole("menuitem", { name: /^Plan/ }).click();
	await expect(page.getByRole("button", { name: "Leave plan mode" })).toBeVisible();

	await send(page, "plan First try");
	const panel = dock(page, "Implement this plan?");
	await panel.getByRole("textbox", { name: "Tell Diffra what to change…" }).fill("Smaller steps");
	await panel.getByRole("button", { name: "Send" }).click();
	await expect(
		transcript(page).getByRole("region", { name: "Plan: First try" }).getByText("kept planning"),
	).toBeVisible();
	await expect(transcript(page).getByText(/wants to keep planning and said: Smaller steps/)).toBeVisible();

	await send(page, "plan Second try");
	await expect(panel).toBeVisible();
	await page.keyboard.press("Escape");
	await expect(
		transcript(page).getByRole("region", { name: "Plan: Second try" }).getByText("kept planning"),
	).toBeVisible();
	await page.getByRole("button", { name: "Leave plan mode" }).click();
	await expect(page.getByRole("button", { name: "Leave plan mode" })).toBeHidden();
	await expect(page.getByRole("button", { name: "Approval mode: Ask" })).toBeVisible();
	expect(errors).toEqual([]);
	await close();
});

test("a reloaded window gets the open decision back, and an answer in one window closes it in the other", async () => {
	const { app, page, errors, close } = await launch();
	await startSession(page, "two windows");
	await expect(transcript(page).getByText("Echo: two windows")).toBeVisible();
	// File › New Window opens a second window, which shows the same session.
	const opened = app.waitForEvent("window");
	await app.evaluate(({ Menu }) => {
		const file = Menu.getApplicationMenu()?.items.find((item) => item.label === "File");
		const item = file?.submenu?.items.find((entry) => entry.label === "New Window");
		if (!item) throw new Error("No File › New Window.");
		item.click();
	});
	const second = await opened;
	await sidebar(second).getByRole("button", { name: "two windows" }).click();
	await expect(transcript(second).getByText("Echo: two windows")).toBeVisible();

	await send(page, "/e2e-pick");
	const here = dock(page, "deploy-helper: which environment?");
	const there = dock(second, "deploy-helper: which environment?");
	await expect(here).toBeVisible();
	await expect(there).toBeVisible();
	// The session's snapshot carries what it waits for.
	await page.reload();
	await sidebar(page)
		.getByRole("button", { name: /two windows/ })
		.click();
	await expect(here).toBeVisible();
	await there.getByRole("button", { name: /staging/ }).click();
	await expect(here).toBeHidden();
	await expect(there).toBeHidden();
	await expect(transcript(page).getByText("Picked staging")).toBeVisible();
	await expect(transcript(second).getByText("Picked staging")).toBeVisible();
	expect(errors).toEqual([]);
	await close();
});

test("extension dialogs: a select that closes by itself, confirm, input, editor and two at once", async () => {
	const { page, errors, close } = await launch();
	await startSession(page, "/e2e-pick 3000");
	const select = dock(page, "deploy-helper: which environment?");
	await expect(select.getByText(/closes in [1-3]s/)).toBeVisible();
	await expect(transcript(page).getByText("Picked nothing")).toBeVisible({ timeout: 10_000 });
	await expect(select).toBeHidden();

	await send(page, "/e2e-confirm");
	const confirm = dock(page, "Deploy to staging?");
	await expect(confirm.getByText("This restarts the staging server.")).toBeVisible();
	await confirm.getByRole("button", { name: "Yes" }).click();
	await expect(transcript(page).getByText("Confirmed yes")).toBeVisible();

	await send(page, "/e2e-input");
	const input = dock(page, "Release name?").getByRole("textbox", { name: "Release name?" });
	await expect(input).toBeFocused();
	await input.fill("v2");
	await input.press("Enter");
	await expect(transcript(page).getByText("Named v2")).toBeVisible();

	await send(page, "/e2e-editor");
	const editor = dock(page, "Commit message");
	await expect(editor.getByRole("textbox", { name: "Commit message" })).toHaveValue("feat: draft");
	await editor.getByRole("button", { name: "Save" }).click();
	await expect(transcript(page).getByText("Saved feat: draft")).toBeVisible();

	await send(page, "/e2e-two");
	const first = dock(page, "Shell wants to run a command");
	await expect(first.getByText("1 of 2")).toBeVisible();
	await expect(first.locator(".pre")).toContainText("npm install --save-exact electron@38.2.0");
	await first.getByRole("button", { name: "Allow once" }).click();
	await expect(first.locator(".pre")).toHaveText("git commit -m deps");
	await expect(first.getByText("1 of 2")).toBeHidden();
	await first.getByRole("button", { name: "Allow once" }).click();
	await expect(transcript(page).getByText("Answered once, once")).toBeVisible();
	expect(errors).toEqual([]);
	await close();
});

test("shows Auto-approve blocks, hooks, the sandbox, long commands and other tools", async () => {
	const { page, errors, close } = await launch();
	await startSession(page, "/e2e-approval auto-blocked");
	const blocked = dock(page, "Auto-approve blocked this 3 times in a row");
	await expect(blocked.getByText("Reason: pushes to a protected branch the request did not mention")).toBeVisible();
	await expect(blocked.getByText("No “always” after repeated blocks")).toBeVisible();
	await expect(blocked.getByRole("button", { name: "Explain" })).toBeHidden();
	await blocked.getByRole("button", { name: "Allow once" }).click();
	await expect(transcript(page).getByText("Answered once")).toBeVisible();

	await send(page, "/e2e-approval hook");
	const hook = dock(page, "A hook asks before write .env.local");
	await expect(hook.getByText("The file looks like it contains an API key.")).toBeVisible();
	await hook.getByRole("button", { name: "Allow", exact: true }).click();
	await expect(transcript(page).getByText("Answered once").nth(1)).toBeVisible();

	await send(page, "/e2e-approval long");
	const long = dock(page, "Shell wants to run a command");
	await expect(long.locator(".pre")).toHaveText(/…$/);
	await long.getByRole("button", { name: "Show full command" }).click();
	await expect(long.locator(".pre")).toHaveText(/add "item 5" --priority high$/);
	await long.getByRole("button", { name: "Always allow node" }).click();
	await expect(transcript(page).getByText("Answered always")).toBeVisible();

	await send(page, "/e2e-approval tool");
	const tool = dock(page, "mcp__db__query wants to run");
	await expect(tool.locator(".pre")).toContainText('"sql": "select count(*) from users"');
	await tool.getByRole("button", { name: "Deny" }).click();
	await tool.getByRole("button", { name: "Deny" }).click();
	await expect(transcript(page).getByText("Answered deny")).toBeVisible();

	await send(page, "/e2e-approval sandbox");
	const sandbox = dock(page, "The sandbox blocked this command");
	await expect(sandbox.locator(".pre")).toHaveText("npm publish ./dist/diffra-ai-cli-0.2.1.tgz");
	await expect(sandbox.getByRole("button", { name: "Run without sandbox once" })).toBeVisible();
	await sandbox.getByRole("button", { name: "Sandbox settings" }).click();
	await expect(page.getByRole("heading", { name: "Permissions & sandbox", level: 1 })).toBeVisible();
	await page.getByRole("button", { name: "Back", exact: true }).click();
	await dock(page, "The sandbox blocked this command")
		.getByRole("button", { name: "Run without sandbox once" })
		.click();
	await expect(transcript(page).getByText("Answered once").nth(2)).toBeVisible();
	expect(errors).toEqual([]);
	await close();
});

test("the sandbox blocks a write and asks to run it once without the sandbox", async () => {
	const { page, project, errors, close } = await launch({ settings: { ...ASK, sandbox: { mode: "read-only" } } });
	await startSession(page, "write blocked.txt");
	await dock(page, "Write blocked.txt?").getByRole("button", { name: "Allow once" }).click();
	const sandbox = dock(page, /The sandbox blocked writing/);
	await expect(sandbox).toBeVisible();
	await sandbox.getByRole("button", { name: "Run without sandbox once" }).click();
	await expect(transcript(page).getByText(/Tool result: Successfully wrote/)).toBeVisible();
	expect(readFileSync(join(project, "blocked.txt"), "utf8")).toBe("written by the agent\n");
	expect(errors).toEqual([]);
	await close();
});

test("notifies when a session nobody looks at asks, and the notification opens it", async () => {
	const { app, page, errors, close } = await launch();
	await startSession(page, "background");
	await expect(transcript(page).getByText("Echo: background")).toBeVisible();
	await send(page, "/e2e-later");
	await sidebar(page).getByRole("button", { name: "New session", exact: true }).click();
	await expect(page.getByRole("button", { name: "Workspace: project" })).toBeVisible();
	await expect.poll(() => notices(app)).toEqual([{ title: "Diffra needs your approval", body: "background" }]);
	await app.evaluate(() =>
		(globalThis as { diffraE2eNotices?: Array<{ click(): void }> }).diffraE2eNotices?.[0]?.click(),
	);
	await expect(dock(page, "deploy-helper: which environment?")).toBeVisible();
	await page.keyboard.press("Escape");
	await expect(transcript(page).getByText("Picked nothing")).toBeVisible();
	expect(errors).toEqual([]);
	await close();
});

test("locks Full access in a project that is not trusted", async () => {
	const { page, project, errors, close } = await launch();
	mkdirSync(join(project, ".diffra"));
	writeFileSync(join(project, ".diffra", "settings.json"), "{}");
	await openWorkspace(page);
	await send(page, "untrusted hello");
	const dialog = page.getByRole("dialog", { name: "Trust this folder?" });
	await dialog.getByRole("radio", { name: "Don't trust" }).check();
	await dialog.getByRole("button", { name: "Continue" }).click();
	await expect(transcript(page).getByText("Echo: untrusted hello")).toBeVisible();
	await page.getByRole("button", { name: /^Approval mode:/ }).click();
	const full = page.getByRole("menu", { name: "Approval mode" }).getByRole("menuitemradio", { name: /^Full access/ });
	await expect(full).toBeDisabled();
	await expect(full).toContainText("Trusted projects only");
	await page.getByRole("menu", { name: "Approval mode" }).getByRole("menuitemradio", { name: /^Ask/ }).click();
	await expect(page.getByRole("button", { name: "Approval mode: Ask" })).toBeVisible();
	// Shift Tab switches plan mode on and off.
	await box(page).press("Shift+Tab");
	await expect(page.getByRole("button", { name: "Leave plan mode" })).toBeVisible();
	await box(page).press("Shift+Tab");
	await expect(page.getByRole("button", { name: "Leave plan mode" })).toBeHidden();
	await expect(page.getByRole("button", { name: "Approval mode: Ask" })).toBeVisible();
	expect(errors).toEqual([]);
	await close();
});

test("Settings › Permissions & sandbox sets the default mode and shows the sandbox and Auto-approve rules", async () => {
	const { page, dir, errors, close } = await launch({
		settings: {
			permissions: { autoMode: { hints: { allow: ["running tests"], hardDeny: ["reading ~/.ssh"] } } },
			sandbox: { mode: "workspace-write", writableRoots: ["~/.npm"] },
		},
	});
	await sidebar(page)
		.getByRole("button", { name: /^Settings/ })
		.click();
	await page
		.getByRole("navigation", { name: "Settings" })
		.getByRole("button", { name: "Permissions & sandbox" })
		.click();
	await expect(page.getByRole("radio", { name: /^Full access/ })).toBeChecked();
	await page.getByRole("radio", { name: /^Ask/ }).click();
	await expect(page.getByRole("radio", { name: /^Ask/ })).toBeChecked();
	const saved = JSON.parse(readFileSync(join(dir, "agent", "settings.json"), "utf8"));
	expect(saved).toMatchObject({ approvalMode: "default", sandbox: { mode: "workspace-write" } });

	await expect(page.getByText("running tests")).toBeVisible();
	await expect(page.getByText("reading ~/.ssh")).toBeVisible();
	await expect(page.getByRole("button", { name: "Workspace write" })).toHaveAttribute("aria-pressed", "true");
	await expect(page.getByText("~/.npm")).toBeVisible();
	await expect(page.getByRole("switch", { name: "Network for sandboxed commands" })).toHaveAttribute(
		"aria-checked",
		"false",
	);

	// A new session starts in the saved mode.
	await page.getByRole("button", { name: "← Back to sessions" }).click();
	await startSession(page, "after settings");
	await expect(page.getByRole("button", { name: "Approval mode: Ask" })).toBeVisible();
	expect(errors).toEqual([]);
	await close();
});
