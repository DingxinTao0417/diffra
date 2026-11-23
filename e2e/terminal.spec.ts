// The Terminal pane end to end, with real shells (Git Bash or PowerShell on Windows, the login shell on macOS) in
// the test's project folder, running only echo and a short loop: the shortcut, typing a command and seeing its
// output, a second tab, closing a tab, Clear, the tab in a popped-out panel, a selection sent to chat, Diffra's
// terminal_run asking in Ask mode (without "Always") and running in a tab of its own, terminal_read, and a background
// command's read-only tab opened from Monitor. The shells get a home folder of their own (test-entry.ts), so they
// never read the user's profile; the gh sign-in terminal is in changes.spec.ts.
import { expect, type Locator, type Page, test } from "@playwright/test";
import { launch, send, startSession, transcript } from "./helpers.ts";

const panel = (page: Page) => page.getByRole("region", { name: "Side panel" });
const terminal = (page: Page) => panel(page).getByRole("tabpanel", { name: "Terminal" });
const tabs = (page: Page) => terminal(page).getByRole("tablist", { name: "Terminal tabs" });
const screen = (page: Page) => terminal(page).getByRole("region", { name: /^Terminal / });
const shortcut = process.platform === "darwin" ? "Meta+`" : "Control+`";

// Types a command line into the terminal on screen.
async function type(page: Page, line: string) {
	await screen(page).click();
	await page.keyboard.type(line);
	await page.keyboard.press("Enter");
}

// A row of the screen that reads exactly `text`.
function row(page: Page, text: string): Locator {
	return screen(page)
		.locator(".xterm-rows > div")
		.filter({ hasText: new RegExp(`^\\s*${text}\\s*$`) });
}

test("opens a shell in the session's folder with its shortcut, runs a command, opens and closes tabs, clears, pops out", async () => {
	const { app, page, errors, close } = await launch();
	await startSession(page, "hello");
	await expect(transcript(page).getByText("Echo: hello")).toBeVisible();
	await page.keyboard.press(shortcut);
	await expect(panel(page).getByRole("tab", { name: "Terminal" })).toHaveAttribute("aria-selected", "true");
	const first = tabs(page).getByRole("tab", { selected: true });
	await expect(first).toHaveText(/^\S+ 1$/);
	const name = (await first.textContent()) ?? "";
	await expect(screen(page)).toHaveAccessibleName(`Terminal ${name}`);
	// The prompt shows the session's folder.
	await expect(screen(page)).toContainText("project");
	await type(page, "echo hello-e2e");
	await expect(row(page, "hello-e2e")).toBeVisible();

	// ＋ opens a second tab with the session's shell; closing it shows the first again, with its output.
	await tabs(page).getByRole("button", { name: "New terminal" }).click();
	await expect(tabs(page).getByRole("tab")).toHaveCount(2);
	await expect(tabs(page).getByRole("tab", { selected: true })).toHaveText(/^\S+ 2$/);
	await expect(screen(page)).not.toContainText("hello-e2e");
	await tabs(page)
		.getByRole("button", { name: /^Close \S+ 2$/ })
		.click();
	await expect(tabs(page).getByRole("tab")).toHaveCount(1);
	await expect(row(page, "hello-e2e")).toBeVisible();

	await terminal(page).getByRole("button", { name: "Clear" }).click();
	await expect(screen(page)).not.toContainText("hello-e2e");
	// The shell still runs after Clear.
	await type(page, "echo after-clear");
	await expect(row(page, "after-clear")).toBeVisible();

	// A panel popped out into its own window shows the same tab, with what it wrote so far.
	const [popped] = await Promise.all([
		app.waitForEvent("window"),
		panel(page).getByRole("button", { name: "Open the panel in a new window" }).click(),
	]);
	await expect(popped.getByRole("region", { name: `Terminal ${name}` })).toContainText("after-clear");
	await popped.close();
	expect(errors).toEqual([]);
	await close();
});

test("sends the selected text of a terminal to the chat", async () => {
	const { page, errors, close } = await launch();
	await startSession(page, "hello");
	await expect(transcript(page).getByText("Echo: hello")).toBeVisible();
	await page.keyboard.press(shortcut);
	const sendSelection = terminal(page).getByRole("button", { name: "Send selection to chat" });
	await expect(sendSelection).toBeDisabled();
	await expect(screen(page)).toContainText("project");
	await type(page, "echo selected-words");
	const output = row(page, "selected-words");
	await expect(output).toBeVisible();
	const box = await output.boundingBox();
	if (!box) throw new Error("No output row.");
	await page.mouse.dblclick(box.x + 20, box.y + box.height / 2);
	await sendSelection.click();
	const name = (await tabs(page).getByRole("tab", { selected: true }).textContent()) ?? "";
	const message = transcript(page).locator(".umsg").last();
	await expect(message).toContainText(`From the terminal ${name}:`);
	await expect(message).toContainText("selected-words");
	await expect(message).not.toContainText("echo selected-words");
	expect(errors).toEqual([]);
	await close();
});

test("terminal_run asks in Ask mode and runs in a tab Diffra opens behind the pane on screen; terminal_read reads it", async () => {
	const { page, errors, close } = await launch({ settings: { approvalMode: "default" } });
	await startSession(page, "term-run echo from-diffra");
	const approval = page.getByRole("region", { name: "terminal_run wants to run" });
	await expect(approval.locator(".pre")).toContainText('"command": "echo from-diffra"');
	// "Always" would let every later command through until the approval knows terminal_run's command (C28).
	await expect(approval.getByRole("button", { name: "Deny" })).toBeVisible();
	await expect(approval.getByRole("button", { name: "Always allow terminal_run" })).toHaveCount(0);
	await approval.getByRole("button", { name: "Allow once" }).click();
	await expect(
		transcript(page).getByText(/^Tool result: Ran in \S+ 1; the prompt is back\. Output:\s+from-diffra$/),
	).toBeVisible({
		timeout: 30_000,
	});
	// The Terminal pane waits behind Monitor with a dot, at the tab Diffra started, which has its own dot.
	const terminalTab = panel(page).getByRole("tab", { name: /^Terminal/ });
	await expect(panel(page).getByRole("tab", { name: "Monitor" })).toHaveAttribute("aria-selected", "true");
	await expect(terminalTab.getByRole("img", { name: "Opened by Diffra" })).toBeVisible();
	await transcript(page).getByRole("button", { name: "Ran 1 tool" }).click();
	await expect(transcript(page).getByRole("button", { name: /^Command\s*in \S+ 1\s*echo from-diffra/ })).toBeVisible();
	await terminalTab.click();
	const tab = tabs(page).getByRole("tab", { selected: true });
	await expect(tab).toHaveText(/^\S+ 1$/);
	await expect(row(page, "from-diffra")).toBeVisible();
	// Shown in a focused window, the tab loses its dot.
	await expect(tab.getByRole("img", { name: "Started by Diffra" })).toBeHidden();
	const name = (await tab.textContent()) ?? "";

	await send(page, `term-read ${name}`);
	await expect(transcript(page).getByText(/^Tool result: [\s\S]*echo from-diffra\s+from-diffra/)).toBeVisible();
	await send(page, "term-list");
	await expect(transcript(page).getByText("Tool result: Terminal tabs of this session:")).toBeVisible();
	await expect(transcript(page).getByText(`${name}: `).last()).toContainText(
		"running, opened by you, shown in the pane",
	);
	expect(errors).toEqual([]);
	await close();
});

test("Output on a background command in Monitor opens its read-only tab, which closes without stopping it", async () => {
	const { page, errors, close } = await launch();
	await startSession(page, "bg while true; do echo tick; sleep 0.3; done");
	const monitor = panel(page).getByRole("tabpanel", { name: "Monitor" });
	const commands = monitor.getByRole("region", { name: "Background commands" });
	await commands.getByRole("button", { name: /^Output of while true/ }).click();
	await expect(panel(page).getByRole("tab", { name: "Terminal" })).toHaveAttribute("aria-selected", "true");
	const tab = tabs(page).getByRole("tab", { selected: true });
	await expect(tab).toHaveText("while true; do echo tick; sleep 0.3; do…");
	await expect(row(page, "tick").first()).toBeVisible();
	await expect(terminal(page).getByText("Read-only: the output of a background command")).toBeVisible();
	await tabs(page)
		.getByRole("button", { name: /^Close while true/ })
		.click();
	await expect(tabs(page).getByRole("tab")).toHaveCount(0);
	await expect(terminal(page).getByText("No terminal is open in this session.")).toBeVisible();

	await panel(page).getByRole("tab", { name: "Monitor" }).click();
	await expect(commands.getByText("stopped")).toBeHidden();
	await commands.getByRole("button", { name: /^Output of while true/ }).click();
	await expect(tabs(page).getByRole("tab", { selected: true })).toHaveText("while true; do echo tick; sleep 0.3; do…");
	await panel(page).getByRole("tab", { name: "Monitor" }).click();
	await commands.getByRole("button", { name: /^Stop while true/ }).click();
	await expect(commands.getByText("stopped")).toBeVisible();
	expect(errors).toEqual([]);
	await close();
});
