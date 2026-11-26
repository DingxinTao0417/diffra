// The settings pages end to end (S11a): each built page and its states, the User and Project scopes landing in the
// right settings file where the CLI reads them, the search over every page's fields, the interface language,
// Transcript detail, Archived sessions, project trust with the workspace picker's "untrusted" badge, and the browser's
// always-allowed sites. Open in editor goes to the test entry's recorder; the CLI's reader is the SDK's own.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { SettingsManager } from "@diffra-ai/cli";
import { expect, type Page, test } from "@playwright/test";
import { launch, openWorkspace, send, sidebar, startedEditors, startSession, transcript } from "./helpers.ts";

const mod = process.platform === "darwin" ? "Meta" : "Control";
const nav = (page: Page) => page.getByRole("navigation", { name: "Settings" });
const json = (file: string) => JSON.parse(readFileSync(file, "utf8"));

/** Opens Settings from the sidebar, then one of its pages from the navigation. */
async function openPage(page: Page, name: string) {
	if (!(await nav(page).isVisible())) {
		await sidebar(page)
			.getByRole("button", { name: /^Settings/ })
			.click();
	}
	await nav(page).getByRole("button", { name, exact: true }).click();
}

test("Settings opens on General, and every built page shows its board's states", async () => {
	const { app, page, dir, project, errors, close } = await launch({
		settings: {
			externalEditor: "code --wait",
			webSearch: { model: "dashscope/qwen-search" },
			agents: { maxSubagentDepth: 3 },
			memory: { enableManagedAutoDream: false },
			worktree: { symlinkDirectories: ["node_modules"] },
		},
	});
	mkdirSync(join(dir, "agent", "agents"), { recursive: true });
	writeFileSync(
		join(dir, "agent", "agents", "doc-writer.md"),
		"---\nname: doc-writer\ndescription: Writes the docs\ntools: read, edit\n---\nYou write docs.\n",
	);
	writeFileSync(join(project, "AGENTS.md"), "# Project rules\n- Run the checks\n");
	await openWorkspace(page);
	await page.keyboard.press(`${mod}+Comma`);

	// General: the scopes, the desktop's settings, the CLI's settings with read-only ones dimmed.
	await expect(page.getByRole("heading", { name: "General", level: 1 })).toBeVisible();
	await expect(nav(page).getByRole("button", { name: "General" })).toHaveAttribute("aria-current", "page");
	const scope = page.getByRole("group", { name: "Settings scope" });
	await expect(scope.getByRole("button", { name: "User" })).toHaveAttribute("aria-pressed", "true");
	await expect(scope.getByRole("button", { name: "Project · project" })).toBeEnabled();
	await expect(page.getByRole("group", { name: "Language" }).getByRole("button", { name: "English" })).toHaveAttribute(
		"aria-pressed",
		"true",
	);
	await expect(
		page
			.getByRole("group", { name: "Closing the last window" })
			.getByRole("button", { name: "Keep running in the tray" }),
	).toHaveAttribute("aria-pressed", "true");
	await expect(page.getByRole("switch", { name: "System notifications" })).toHaveAttribute("aria-checked", "true");
	// The editor: the settings file's `externalEditor` applies while the choice is automatic.
	await expect(page.getByRole("combobox", { name: "Editor" })).toHaveValue("");
	await expect(page.getByText("Open in editor starts: code --wait")).toBeVisible();
	await expect(page.getByRole("textbox", { name: "Search model" })).toHaveValue("dashscope/qwen-search");
	await expect(page.locator("#setting-search-model")).toHaveClass(/\bro\b/);
	await expect(page.locator("#setting-queue")).not.toHaveClass(/\bro\b/);
	await expect(page.getByRole("switch", { name: "Start at login" })).toHaveAttribute("aria-checked", "false");
	await page.getByRole("button", { name: "Open settings.json" }).click();
	await expect.poll(async () => (await startedEditors(app))?.at(-1)?.target).toBe(join(dir, "agent", "settings.json"));

	// Appearance: mode, theme, accent, fonts, density.
	await openPage(page, "Appearance");
	await expect(
		page.getByRole("group", { name: "Mode" }).getByRole("button", { name: "Match system" }),
	).toHaveAttribute("aria-pressed", "true");
	await expect(page.getByText("Diffra Dark")).toBeVisible();
	await page.getByRole("button", { name: "Cyan accent" }).click();
	await expect(page.getByRole("button", { name: "Cyan accent" })).toHaveAttribute("aria-pressed", "true");
	await expect(page.locator("html")).toHaveAttribute("data-accent", "cyan");
	await page.getByRole("group", { name: "Mode" }).getByRole("button", { name: "Dark" }).click();
	await expect.poll(() => app.evaluate(({ nativeTheme }) => nativeTheme.themeSource)).toBe("dark");
	await page.getByRole("group", { name: "Density" }).getByRole("button", { name: "Compact" }).click();
	await expect(page.locator("html")).toHaveAttribute("data-density", "compact");
	expect(json(join(dir, "agent", "settings.json")).outputPad).toBe(0);
	await page.getByRole("group", { name: "Mode" }).getByRole("button", { name: "Match system" }).click();

	// Archived sessions: none yet.
	await openPage(page, "Archived sessions");
	await expect(page.getByText("No sessions here")).toBeVisible();

	// Project trust: the workspace's folder, trusted for having nothing that needs trust.
	await openPage(page, "Project trust");
	await expect(page.getByText("project · workspace")).toBeVisible();
	await expect(
		page.getByText("No saved decision. The folder has no project resources that need trust."),
	).toBeVisible();
	await expect(page.getByText("No saved decisions yet.")).toBeVisible();
	await expect(
		page.getByRole("group", { name: "Folders without a decision" }).getByRole("button", { name: "Ask" }),
	).toHaveAttribute("aria-pressed", "true");

	// Subagents: the user's definition file, and the defaults read-only.
	await openPage(page, "Subagents");
	const row = page.getByRole("row", { name: /doc-writer/ });
	await expect(row).toContainText("Writes the docs");
	await expect(row).toContainText("read, edit");
	await expect(row).toContainText("inherit");
	await row.getByRole("button", { name: "Open doc-writer in the editor" }).click();
	await expect
		.poll(async () => (await startedEditors(app))?.at(-1)?.target)
		.toBe(join(dir, "agent", "agents", "doc-writer.md"));
	await expect(page.getByRole("textbox", { name: "Nesting depth" })).toHaveValue("3");
	await expect(page.getByText(/The built-in agents/)).toBeVisible();

	// Memory: the settings, read-only, and what waits for the SDK.
	await openPage(page, "Memory");
	await expect(page.getByRole("switch", { name: "Save memories after each run" })).toHaveAttribute(
		"aria-checked",
		"true",
	);
	await expect(page.getByRole("switch", { name: "Consolidate (dream)" })).toHaveAttribute("aria-checked", "false");
	await expect(page.getByText(/wait for the SDK to share the memory store/)).toBeVisible();

	// Worktrees & LSP: the folder is no repository; the worktree settings show what the file holds.
	await openPage(page, "Worktrees & LSP");
	await expect(page.getByText(`${project} is not in a git repository.`)).toBeVisible();
	await expect(page.locator("#setting-worktree-links")).toContainText("node_modules");
	await expect(page.getByRole("switch", { name: "Language servers" })).toHaveAttribute("aria-checked", "false");

	// Instruction files: the folder's AGENTS.md, opened read-only and in the editor.
	await openPage(page, "Instruction files");
	await expect(page.getByText(`for ${project}`)).toBeVisible();
	await expect(page.getByRole("region", { name: "AGENTS.md contents" })).toContainText("- Run the checks");
	await expect(page.getByText(/^SYSTEM\.md · not set/)).toBeVisible();
	await page
		.getByRole("region", { name: "AGENTS.md contents" })
		.getByRole("button", { name: "Open in editor" })
		.click();
	await expect.poll(async () => (await startedEditors(app))?.at(-1)?.target).toBe(join(project, "AGENTS.md"));

	// The pages of S13 are built too (support.spec.ts goes through them).
	await expect(nav(page).getByRole("button", { name: "About & updates" })).toBeEnabled();
	await expect(nav(page).getByRole("button", { name: "Report a problem" })).toBeEnabled();
	expect(errors).toEqual([]);
	await close();
});

test("a User and a Project setting land in their own settings files, where the CLI reads them", async () => {
	const { page, dir, project, errors, close } = await launch({ settings: {} });
	const agentDir = join(dir, "agent");
	await openWorkspace(page);
	await openPage(page, "General");

	// User scope: the queue's delivery, through the SDK's setters (both queues).
	await page
		.getByRole("group", { name: "Deliver queued messages" })
		.getByRole("button", { name: "All at once" })
		.click();
	await expect(
		page.getByRole("group", { name: "Deliver queued messages" }).getByRole("button", { name: "All at once" }),
	).toHaveAttribute("aria-pressed", "true");
	expect(json(join(agentDir, "settings.json"))).toMatchObject({ steeringMode: "all", followUpMode: "all" });
	const cli = SettingsManager.create(project, agentDir);
	expect([cli.getSteeringMode(), cli.getFollowUpMode()]).toEqual(["all", "all"]);
	await page.getByRole("textbox", { name: "Shell", exact: true }).fill("/bin/zsh");
	await page.getByRole("textbox", { name: "Shell", exact: true }).press("Enter");
	await expect.poll(() => json(join(agentDir, "settings.json")).shellPath).toBe("/bin/zsh");

	// Project scope on General: nothing set there, what the user set shows as inherited, all read-only.
	await page.getByRole("group", { name: "Settings scope" }).getByRole("button", { name: "Project · project" }).click();
	await expect(page.getByText(`${project} · the folder of the workspace you came from`)).toBeVisible();
	await expect(page.locator("#setting-queue")).toContainText("Not set here · user: All at once");
	await expect(page.locator("#setting-queue")).toHaveClass(/\bro\b/);
	await expect(page.getByRole("group", { name: "Language" })).toBeHidden();

	// Project scope on Permissions: the approval mode goes to the project's file; the user's stays.
	await openPage(page, "Permissions & sandbox");
	await page.getByRole("group", { name: "Settings scope" }).getByRole("button", { name: "Project · project" }).click();
	await expect(
		page.getByText("Not set for this project; sessions follow your user setting (Full access)."),
	).toBeVisible();
	await page.getByRole("radio", { name: /^Ask/ }).click();
	await expect(page.getByRole("radio", { name: /^Ask/ })).toBeChecked();
	expect(json(join(project, ".diffra", "settings.json"))).toEqual({ approvalMode: "default" });
	expect(json(join(agentDir, "settings.json")).approvalMode).toBeUndefined();
	expect(SettingsManager.create(project, agentDir, { projectTrusted: true }).getApprovalMode()).toBe("default");
	expect(SettingsManager.create(project, agentDir, { projectTrusted: false }).getApprovalMode()).toBe("yolo");
	// Its project settings make the folder need trust now, which the page says.
	await expect(page.getByText(/Trust this folder first/)).toBeVisible();
	await page.getByRole("group", { name: "Settings scope" }).getByRole("button", { name: "User" }).click();
	await expect(page.getByRole("radio", { name: /^Full access/ })).toBeChecked();
	expect(errors).toEqual([]);
	await close();
});

test("the search lists fields of every page and opens one at its row", async () => {
	const { page, errors, close } = await launch();
	await openWorkspace(page);
	await openPage(page, "Models & providers");
	const search = nav(page).getByRole("textbox", { name: "Search settings" });
	await search.fill("nesting");
	const results = nav(page).getByRole("region", { name: "Matching settings" });
	await results.getByRole("button", { name: "Nesting depth · Subagents" }).click();
	await expect(page.getByRole("heading", { name: "Subagents", level: 1 })).toBeVisible();
	await expect(page.locator("#setting-agents-depth")).toHaveClass(/found/);
	await search.fill("proxy");
	await results.getByRole("button", { name: "HTTP proxy · General" }).click();
	await expect(page.locator("#setting-proxy")).toHaveClass(/found/);
	await search.fill("cache warming");
	await results.getByRole("button", { name: "Cache warming · Models & providers" }).click();
	await expect(page.getByRole("tab", { name: "Defaults" })).toHaveAttribute("aria-selected", "true");
	await expect(page.locator("#setting-cache-warming")).toHaveClass(/found/);
	await search.fill("zzzz");
	await expect(nav(page).getByText("Nothing matches")).toBeVisible();
	expect(errors).toEqual([]);
	await close();
});

test("the language switch changes the interface at once, and it stays after a restart", async () => {
	const launched = await launch();
	const { page, errors } = launched;
	await openWorkspace(page);
	await openPage(page, "General");
	await page.getByRole("group", { name: "Language" }).getByRole("button", { name: "中文" }).click();
	await expect(page.getByRole("heading", { name: "通用", level: 1 })).toBeVisible();
	await expect(page.getByRole("navigation", { name: "设置" }).getByRole("button", { name: "外观" })).toBeVisible();
	expect(json(join(launched.dir, "desktop-state.json")).settings.language).toBe("zh-CN");
	await launched.quit();

	const again = await launch({ dir: launched.dir });
	await again.page.getByRole("navigation", { name: "项目和会话" }).getByRole("button", { name: /^设置/ }).click();
	await expect(again.page.getByRole("heading", { name: "通用", level: 1 })).toBeVisible();
	await again.page.getByRole("group", { name: "语言" }).getByRole("button", { name: "English" }).click();
	await expect(again.page.getByRole("heading", { name: "General", level: 1 })).toBeVisible();
	expect([...errors, ...again.errors]).toEqual([]);
	await again.close();
});

test("Transcript detail in General changes the transcript", async () => {
	const { page, errors, close } = await launch();
	await startSession(page, "think the ids");
	await expect(transcript(page).getByText("Thought about the ids.")).toBeVisible();
	await expect(transcript(page).getByRole("button", { name: /^Thought for \d/ })).toBeHidden();
	await page.keyboard.press(`${mod}+Comma`);
	await page.getByRole("group", { name: "Transcript detail" }).getByRole("button", { name: "Thinking" }).click();
	await nav(page).getByRole("button", { name: "← Back to sessions" }).click();
	await expect(transcript(page).getByRole("button", { name: /^Thought for \d/ })).toBeVisible();
	expect(errors).toEqual([]);
	await close();
});

test("Archived sessions lists an archived session and restores it", async () => {
	const { page, errors, close } = await launch();
	await startSession(page, "first task");
	await expect(transcript(page).getByText("Echo: first task")).toBeVisible();
	await sidebar(page).getByRole("button", { name: "first task" }).click({ button: "right" });
	await page.getByRole("menu", { name: "Session menu" }).getByRole("menuitem", { name: "Archive" }).click();
	await expect(sidebar(page).getByRole("button", { name: "first task" })).toBeHidden();

	await openPage(page, "Archived sessions");
	const archived = page.getByRole("list");
	await expect(archived.getByText("first task")).toBeVisible();
	await expect(archived).toContainText(/project · \d+ messages · archived/);
	await expect(archived.getByRole("button", { name: "Delete…" })).toBeVisible();
	await archived.getByRole("button", { name: "Restore" }).click();
	await expect(page.getByText("No sessions here")).toBeVisible();
	await nav(page).getByRole("button", { name: "← Back to sessions" }).click();
	await expect(sidebar(page).getByRole("button", { name: "first task" })).toBeVisible();
	expect(errors).toEqual([]);
	await close();
});

test("an untrusted workspace is marked in the picker until Project trust trusts it", async () => {
	const { page, project, errors, close } = await launch();
	mkdirSync(join(project, ".diffra"), { recursive: true });
	writeFileSync(join(project, ".diffra", "settings.json"), "{}");
	await openWorkspace(page);
	const picker = page.getByRole("dialog", { name: "Workspace" });
	await page.getByRole("button", { name: "Workspace: project" }).click();
	await expect(picker.getByRole("button", { name: /project/ })).toContainText("untrusted");
	await page.keyboard.press("Escape");

	await openPage(page, "Project trust");
	await expect(page.getByText("not trusted", { exact: true })).toBeVisible();
	await expect(page.getByText("No saved decision. Sessions here ask before their first message.")).toBeVisible();
	await expect(page.getByText("Project resources: .diffra/settings.json")).toBeVisible();
	await page.getByRole("button", { name: "Trust", exact: true }).click();
	await expect(page.getByText("trusted", { exact: true })).toBeVisible();
	await expect(page.getByText("Saved for this folder.")).toBeVisible();
	await expect(page.getByRole("row", { name: /Trusted/ })).toBeVisible();

	await nav(page).getByRole("button", { name: "← Back to sessions" }).click();
	await page.getByRole("button", { name: "Workspace: project" }).click();
	await expect(picker.getByRole("button", { name: /project/ })).not.toContainText("untrusted");
	await page.keyboard.press("Escape");

	// Removing the decision makes it ask again.
	await openPage(page, "Project trust");
	await page.getByRole("button", { name: /^Remove the decision for/ }).click();
	await expect(page.getByText("No saved decisions yet.")).toBeVisible();
	await expect(page.getByText("not trusted", { exact: true })).toBeVisible();
	expect(errors).toEqual([]);
	await close();
});

test("removing an always-allowed site makes Diffra's browser ask again", async () => {
	const server = createServer((_request, response) => {
		response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
		response.end("<title>Docs</title><h1>Docs</h1>");
	});
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	const port = (server.address() as AddressInfo).port;
	const { page, errors, close } = await launch();
	await startSession(page, `browse http://docs.test:${port}/`);
	const ask = page.getByRole("region", { name: "Diffra wants to open a new site" });
	await ask.getByRole("button", { name: "Always for docs.test" }).click();
	await expect(
		transcript(page).getByText(`Tool result: Opened http://docs.test:${port}/ in tab b1: “Docs”.`),
	).toBeVisible();

	await openPage(page, "Permissions & sandbox");
	const sites = page.getByRole("region", { name: "Sites Diffra's browser opens without asking" });
	await expect(sites.getByRole("listitem")).toContainText("docs.test");
	await sites.getByRole("button", { name: "Remove docs.test from project" }).click();
	await expect(sites.getByText("None yet.")).toBeVisible();

	await nav(page).getByRole("button", { name: "← Back to sessions" }).click();
	await send(page, `browse http://docs.test:${port}/`);
	await expect(ask).toBeVisible();
	await ask.getByRole("button", { name: "Deny" }).click();
	expect(errors).toEqual([]);
	await close();
	await new Promise((resolve) => server.close(resolve));
});

test("General's sending settings: Follow-up queues while a run goes on, and Ctrl Enter sends", async () => {
	const { page, errors, close } = await launch();
	await openWorkspace(page);
	await openPage(page, "General");
	await page
		.getByRole("group", { name: "Messages sent while Diffra works" })
		.getByRole("button", { name: "Follow-up" })
		.click();
	await page
		.getByRole("group", { name: "Enter key" })
		.getByRole("button", { name: /Enter sends$/ })
		.last()
		.click();
	await nav(page).getByRole("button", { name: "← Back to sessions" }).click();

	// Enter writes a new line; the platform's Ctrl or ⌘ Enter sends.
	const box = page.getByRole("textbox", { name: "Message" });
	await box.fill("slow");
	await box.press("Enter");
	await expect(box).toHaveValue("slow\n");
	await box.fill("slow");
	await box.press(`${mod}+Enter`);
	await expect(page.getByRole("button", { name: "Stop" })).toBeVisible();

	// While it runs, the send key queues for after the run and Alt with it steers.
	await expect(box).toHaveAttribute("placeholder", /queues for after/);
	await send(page, "later", `${mod}+Enter`);
	await send(page, "now", `Alt+${mod}+Enter`);
	const waiting = page.getByRole("list", { name: "Waiting messages" });
	await expect(waiting.getByRole("listitem")).toHaveText([/Steer\s*now/, /Queued\s*later/]);
	await expect(transcript(page).getByText("Echo: later")).toBeVisible({ timeout: 20_000 });
	expect(errors).toEqual([]);
	await close();
});

test("Settings lists the editors this machine has, and Open in editor starts the one picked", async () => {
	const { page, errors, close } = await launch({ env: { DIFFRA_E2E_EDITORS: "code,nano" } });
	await startSession(page, "hello");
	await expect(transcript(page).getByText("Echo: hello")).toBeVisible();
	const strip = page.getByRole("region", { name: "Side panel" });
	const viewer = strip.getByRole("tabpanel", { name: "File", exact: true });
	const openFile = async () => {
		await page.keyboard.press(process.platform === "darwin" ? "Meta+Shift+E" : "Control+Shift+E");
		await strip
			.getByRole("tabpanel", { name: "Files" })
			.getByRole("button", { name: "hello.txt", exact: true })
			.click();
	};
	const opened = async () => {
		await viewer.getByRole("button", { name: "More ways to open" }).click();
		const menu = page.getByRole("menu", { name: "More ways to open" });
		await expect(menu).toBeVisible();
		const text = await menu.innerText();
		await page.keyboard.press("Escape");
		return text;
	};

	// Automatic takes the best editor found, so VS Code before the terminal editor.
	await openFile();
	await expect.poll(opened).toContain("code · Settings › General");

	await openPage(page, "General");
	const select = page.getByRole("combobox", { name: "Editor" });
	await expect(select).toHaveValue("");
	await expect(page.getByRole("option", { name: "Automatic (code)" })).toHaveCount(1);
	await expect(page.getByRole("option", { name: "nano (in a terminal tab)" })).toHaveCount(1);
	await expect(page.getByText("Open in editor starts: code")).toBeVisible();

	// Picking one saves it as the app's own setting, and Open in editor starts that.
	await select.selectOption("nano");
	await expect(page.getByText("Open in editor starts: nano")).toBeVisible();
	await nav(page).getByRole("button", { name: "← Back to sessions" }).click();
	await openFile();
	await expect.poll(opened).toContain("in a Terminal tab");

	// Another command line, typed.
	await openPage(page, "General");
	await page.getByRole("combobox", { name: "Editor" }).selectOption("custom");
	await page.getByRole("textbox", { name: "Command line" }).fill("code --wait");
	await page.getByRole("textbox", { name: "Command line" }).press("Enter");
	await expect(page.getByText("Open in editor starts: code --wait")).toBeVisible();
	expect(errors).toEqual([]);
	await close();
});
