// The Extensions view (the sidebar's Extensions row), MCP servers and Settings › Hooks end to end (S11b). Packages
// come from folders the test makes (a local package loads where it is: no npm, no registry) and from an npm package the
// test places as installed; the app runs offline, so Update checks nothing, as the CLI says. The MCP server is a small
// stdio server the test writes, run by the Node that runs the tests; nothing reaches the network or a real server.
// Hooks run a harmless command in the test's project folder. Open in editor and Show in Explorer go to the test entry's
// recorders.
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { launch, openWorkspace, send, sidebar, startedEditors, transcript } from "./helpers.ts";

const mod = process.platform === "darwin" ? "Meta" : "Control";
const nav = (page: Page) => page.getByRole("navigation", { name: "Settings" });
const json = (file: string) => JSON.parse(readFileSync(file, "utf8"));
const write = (path: string, content: string) => {
	mkdirSync(join(path, ".."), { recursive: true });
	writeFileSync(path, content);
};

/** Opens Settings (from wherever the user is, which names the project) and one of its pages. */
async function openPage(page: Page, name: string) {
	if (!(await nav(page).isVisible())) await page.keyboard.press(`${mod}+Comma`);
	await nav(page).getByRole("button", { name, exact: true }).click();
}

/** The sidebar's Extensions row, under New session. */
const extensionsRow = (page: Page) => sidebar(page).getByRole("button", { name: "Extensions", exact: true });

/** Opens the Extensions view with the sidebar's row, from wherever the user is (which names the project). */
async function openExtensions(page: Page) {
	await extensionsRow(page).click();
	await expect(page.getByRole("heading", { name: "Extensions", level: 1 })).toBeVisible();
}

// A local package: an extension that replaces the editor component when a session starts (the desktop reports it),
// a skill and a prompt template.
function localPackage(folder: string) {
	write(join(folder, "package.json"), JSON.stringify({ name: "diffra-deploy", version: "0.3.0" }));
	write(
		join(folder, "extensions", "deploy.js"),
		[
			"export default function (diffra) {",
			'\tdiffra.registerCommand("deploy", { description: "Deploy the app", handler: async () => {} });',
			'\tdiffra.on("session_start", (_event, ctx) => ctx.ui.setEditorComponent(() => undefined));',
			"}",
			"",
		].join("\n"),
	);
	write(
		join(folder, "skills", "release", "SKILL.md"),
		"---\nname: release\ndescription: Publish by hand\n---\nSteps.\n",
	);
	write(
		join(folder, "prompts", "ship.md"),
		'---\ndescription: Ship a release\nargument-hint: "[version]"\n---\nShip.\n',
	);
}

test("Extensions: install a local package, choose its resources, update and remove; skills, templates and issues", async () => {
	const { app, page, dir, errors, close } = await launch({
		settings: { externalEditor: "code --wait", packages: ["npm:@acme/diffra-review"] },
	});
	const agent = join(dir, "agent");
	// As if `diffra install npm:@acme/diffra-review` had run earlier: the SDK finds it where it installs npm packages.
	const installed = join(agent, "npm", "node_modules", "@acme", "diffra-review");
	write(join(installed, "package.json"), JSON.stringify({ name: "@acme/diffra-review", version: "1.2.0" }));
	write(
		join(installed, "skills", "review", "SKILL.md"),
		"---\nname: review\ndescription: Review local changes\n---\nx\n",
	);
	write(join(agent, "skills", "notes", "SKILL.md"), "---\nname: notes\ndescription: Take notes\n---\nx\n");
	write(join(agent, "prompts", "fix-tests.md"), "Fix failing tests and explain the cause\n");
	const folder = join(dir, "tools", "diffra-deploy");
	localPackage(folder);

	await openWorkspace(page);
	await openExtensions(page);
	await expect(extensionsRow(page)).toHaveAttribute("aria-current", "page");
	const reviewRow = page.getByRole("row", { name: /^npm:@acme\/diffra-review/ });
	await expect(reviewRow).toContainText("1.2.0");
	await expect(reviewRow).toContainText("1 skill");

	// Install: what it does is said first, then it runs.
	await page.getByRole("textbox", { name: "Package source" }).fill(folder);
	await page.getByRole("button", { name: "Install", exact: true }).click();
	await expect(page.getByText(`It loads from ${folder} as it is; nothing is copied or installed.`)).toBeVisible();
	await expect(page.getByText(`Declared in your user settings: ${join(agent, "settings.json")}.`)).toBeVisible();
	await expect(page.getByText("Packages run their extension code inside Diffra")).toBeVisible();
	await page.getByRole("button", { name: `Install ${folder}` }).click();
	await expect(page.getByText(`Installed ${folder}.`)).toBeVisible();
	const source = relative(agent, folder);
	expect(json(join(agent, "settings.json")).packages).toEqual(["npm:@acme/diffra-review", source]);
	const row = page.getByRole("row", { name: new RegExp(`^${source.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} `) });
	await expect(row).toContainText("user · local path");
	await expect(row).toContainText("1 extension · 1 skill · 1 prompt");
	await expect(row.getByRole("button", { name: /^Update/ })).toHaveCount(0);

	// Skills and prompt templates, from the packages and the user's folders.
	const skill = (name: string) => page.getByRole("row", { name: new RegExp(`^${name} `) });
	await expect(skill("release")).toContainText(source);
	await expect(skill("review")).toContainText("npm:@acme/diffra-review");
	await expect(skill("notes")).toContainText("user");
	await expect(page.getByRole("row", { name: /\/ship/ })).toContainText("[version]");
	await expect(page.getByRole("row", { name: /\/fix-tests/ })).toContainText(
		"Fix failing tests and explain the cause",
	);

	// Choose resources: the package's skill off, in one write to its filter.
	await row.getByRole("button", { name: `Choose resources of ${source}` }).click();
	const dialog = page.getByRole("dialog", { name: "Choose resources" });
	await dialog.getByRole("checkbox", { name: "release" }).uncheck();
	await dialog.getByRole("button", { name: "Save" }).click();
	await expect(dialog).toBeHidden();
	await expect(page.getByRole("switch", { name: "Load skill release" })).toHaveAttribute("aria-checked", "false");
	expect(json(join(agent, "settings.json")).packages[1]).toEqual({
		source,
		skills: [`-${join("skills", "release", "SKILL.md")}`],
	});
	await expect(row).toContainText("user · local path · filtered");

	// Update: the app runs offline, so nothing is checked, as `diffra update` says offline.
	await reviewRow.getByRole("button", { name: "Update npm:@acme/diffra-review" }).click();
	await expect(page.getByText("Skipped package updates (offline mode).")).toBeVisible();
	await page.getByRole("button", { name: "Dismiss" }).click();

	// Open in editor, and a template and a built-in extension switched off and on.
	await page.getByRole("button", { name: "Open skill notes in the editor" }).click();
	await expect
		.poll(async () => (await startedEditors(app))?.at(-1)?.target)
		.toBe(join(agent, "skills", "notes", "SKILL.md"));
	await page.getByRole("button", { name: "Open prompt template fix-tests in the editor" }).click();
	await expect
		.poll(async () => (await startedEditors(app))?.at(-1)?.target)
		.toBe(join(agent, "prompts", "fix-tests.md"));
	await page.getByRole("switch", { name: "Load prompt template fix-tests" }).click();
	await expect(page.getByRole("switch", { name: "Load prompt template fix-tests" })).toHaveAttribute(
		"aria-checked",
		"false",
	);
	expect(json(join(agent, "settings.json")).prompts).toEqual([`-${join("prompts", "fix-tests.md")}`]);
	await page.getByRole("switch", { name: "Tool search" }).click();
	await expect(page.getByRole("switch", { name: "Tool search" })).toHaveAttribute("aria-checked", "false");
	expect(json(join(agent, "settings.json")).extensions).toEqual(["-builtin:tool-search"]);
	await page.getByRole("switch", { name: "Tool search" }).click();
	await expect(page.getByRole("switch", { name: "Tool search" })).toHaveAttribute("aria-checked", "true");

	// The Skills tab shows the skills alone.
	await page.getByRole("tab", { name: /^Skills \d+$/ }).click();
	await expect(page.getByRole("heading", { name: "Skills", level: 2 })).toBeVisible();
	await expect(page.getByRole("heading", { name: "Built-in" })).toHaveCount(0);
	await page.getByRole("tab", { name: "Packages" }).click();

	// A session loads the package's extension, which asks for the editor component the desktop cannot host.
	await sidebar(page).getByRole("button", { name: "New session", exact: true }).click();
	await send(page, "hello");
	await expect(transcript(page).getByText("Echo: hello")).toBeVisible();
	await openExtensions(page);
	await expect(page.getByRole("list", { name: "Issues" })).toContainText("replaces the editor component");
	await page.getByRole("button", { name: "Reload all" }).click();
	await expect(
		page.getByRole("main").getByText("Open sessions reloaded: 1. Still running, so they reload once they finish: 0."),
	).toBeVisible();

	// Remove: the declaration goes, the folder stays.
	await row.getByRole("button", { name: `Remove ${source}` }).click();
	await expect(
		page.getByText(`Remove ${source}? Its declaration leaves the settings; the folder stays.`),
	).toBeVisible();
	await page.getByRole("button", { name: "Remove", exact: true }).click();
	await expect(page.getByText(`Removed ${source}.`)).toBeVisible();
	await expect(row).toHaveCount(0);
	expect(json(join(agent, "settings.json")).packages).toEqual(["npm:@acme/diffra-review"]);
	expect(existsSync(join(folder, "package.json"))).toBe(true);
	expect(errors).toEqual([]);
	await close();
});

// A minimal MCP server over stdio: one tool, and a log message once the client is initialized.
const ECHO_SERVER = `
import { createInterface } from "node:readline";
const send = (message) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...message }) + "\\n");
createInterface({ input: process.stdin }).on("line", (line) => {
	const message = JSON.parse(line);
	if (message.method === "initialize") {
		send({ id: message.id, result: {
			protocolVersion: message.params.protocolVersion,
			capabilities: { tools: {}, logging: {} },
			serverInfo: { name: "local-echo", version: "1.0.0" },
			instructions: "Echoes text back",
		} });
	} else if (message.method === "notifications/initialized") {
		send({ method: "notifications/message", params: { level: "info", logger: "echo", data: "local echo ready" } });
	} else if (message.method === "tools/list") {
		send({ id: message.id, result: { tools: [{ name: "echo", description: "Echo the text", inputSchema: { type: "object", properties: { text: { type: "string" } } } }] } });
	} else if (message.method === "tools/call") {
		send({ id: message.id, result: { content: [{ type: "text", text: String(message.params.arguments?.text ?? "") }] } });
	} else if (message.id !== undefined) {
		send({ id: message.id, result: {} });
	}
});
`;

test("MCP servers: add a local stdio server, see its tools and log, disable it in the project, ＋ › MCP servers, remove", async () => {
	const { page, dir, project, errors, close } = await launch({ settings: {} });
	const agent = join(dir, "agent");
	const server = join(dir, "echo-mcp.mjs");
	writeFileSync(server, ECHO_SERVER);
	// The project is trusted, so its mcp.json loads and can hold an override (the trust store keys real paths).
	writeFileSync(join(agent, "trust.json"), JSON.stringify({ [realpathSync.native(project)]: true }));
	await openWorkspace(page);
	await send(page, "hello");
	await expect(transcript(page).getByText("Echo: hello")).toBeVisible();

	await openExtensions(page);
	await page.getByRole("tab", { name: /^MCP servers/ }).click();
	await expect(page.getByText(/No MCP servers yet/)).toBeVisible();
	await page.getByRole("button", { name: "＋ Add server" }).click();
	const dialog = page.getByRole("dialog", { name: "Add MCP server" });
	await dialog.getByRole("textbox", { name: "Name" }).fill("local-echo");
	await dialog.getByRole("textbox", { name: "Command and arguments" }).fill(`"${process.execPath}" "${server}"`);
	await dialog.getByRole("button", { name: "Add and connect" }).click();
	await expect(dialog).toBeHidden();
	expect(json(join(agent, "mcp.json"))).toEqual({
		mcpServers: { "local-echo": { command: process.execPath, args: [server] } },
	});

	// The session reloads and connects it: its tool shows, and the line it logged.
	const card = page.getByRole("region", { name: "local-echo" });
	await expect(card.getByText("1 tool", { exact: true }).first()).toBeVisible({ timeout: 20_000 });
	await expect(card.getByText(/registered 1 of its tools/)).toBeVisible();
	await expect(card.getByRole("log", { name: "Log of local-echo" })).toContainText("local echo ready", {
		timeout: 10_000,
	});
	await expect(page.getByRole("list", { name: "MCP servers" })).toContainText("global");

	// Disable in this project: an override in the project's mcp.json, which the list marks.
	await card.getByRole("button", { name: "Disable in this project" }).click();
	await expect(card.getByRole("button", { name: "Enable in this project" })).toBeVisible();
	expect(json(join(project, ".diffra", "mcp.json"))).toEqual({ mcpServers: { "local-echo": { enabled: false } } });
	await expect(page.getByRole("list", { name: "MCP servers" })).toContainText("disabled · global, project override");
	await card.getByRole("button", { name: "Enable in this project" }).click();
	await expect(card.getByText("1 tool", { exact: true }).first()).toBeVisible({ timeout: 20_000 });
	expect(json(join(project, ".diffra", "mcp.json"))).toEqual({ mcpServers: { "local-echo": { enabled: true } } });

	// ＋ › MCP servers in the session's composer: the server with its tools, which opens it here.
	await sidebar(page)
		.getByRole("button", { name: /^hello/ })
		.click();
	await page.getByRole("button", { name: "Add", exact: true }).click();
	await page.getByRole("menuitem", { name: /MCP servers/ }).click();
	const item = page.getByRole("menuitem", { name: /local-echo/ });
	await expect(item).toContainText("1 tool");
	await item.click();
	await expect(page.getByRole("region", { name: "local-echo" })).toBeVisible();

	// Remove, after asking.
	await card.getByRole("button", { name: "Remove" }).click();
	await card.getByRole("button", { name: "Remove" }).last().click();
	await expect(page.getByText(/No MCP servers yet/)).toBeVisible();
	expect(json(join(agent, "mcp.json"))).toEqual({ mcpServers: {} });
	expect(errors).toEqual([]);
	await close();
});

test("a package installed in the Extensions view reaches the open session's `/` at once, and leaves it when switched off", async () => {
	const { page, dir, errors, close } = await launch({ settings: {} });
	const folder = join(dir, "tools", "diffra-deploy");
	localPackage(folder);
	await openWorkspace(page);
	await send(page, "hello");
	await expect(transcript(page).getByText("Echo: hello")).toBeVisible();

	// `/` lists the session's commands once before anything is installed.
	const box = page.getByRole("textbox", { name: "Message", exact: true });
	const completion = page.getByRole("listbox", { name: "Suggestions" });
	await box.fill("/");
	await expect(completion.getByRole("option", { name: /^\/compact/ })).toBeVisible();
	await box.fill("");

	// The sidebar's row opens the view, which installs; the open session loads it without a manual reload.
	await openExtensions(page);
	await page.getByRole("textbox", { name: "Package source" }).fill(folder);
	await page.getByRole("button", { name: "Install", exact: true }).click();
	await page.getByRole("button", { name: `Install ${folder}` }).click();
	await expect(page.getByText(`Installed ${folder}.`)).toBeVisible();
	await sidebar(page)
		.getByRole("button", { name: /^hello/ })
		.click();
	await box.fill("/skill:rel");
	await expect(completion.getByRole("option", { name: /^\/skill:release/ })).toBeVisible();
	await box.fill("");
	await send(page, "/skill:release now");
	await expect(transcript(page).getByText(/Echo: .*Steps\./s)).toBeVisible();

	// Switched off in the view, the skill leaves `/` of the same open session.
	await openExtensions(page);
	await page.getByRole("switch", { name: "Load skill release" }).click();
	await expect(page.getByRole("switch", { name: "Load skill release" })).toHaveAttribute("aria-checked", "false");
	await sidebar(page)
		.getByRole("button", { name: /^hello/ })
		.click();
	await box.fill("/skill");
	await expect(completion.getByRole("option", { name: /^\/skill:batch/ })).toBeVisible();
	await expect(completion.getByRole("option", { name: /^\/skill:release/ })).toHaveCount(0);
	expect(errors).toEqual([]);
	await close();
});

test("Settings has no Extensions or MCP entry; About, Report and an old #settings=mcp open the Extensions view", async () => {
	const { app, page, errors, close } = await launch({ settings: {} });
	await openWorkspace(page);
	await page.keyboard.press(`${mod}+Comma`);
	await expect(nav(page).getByRole("button", { name: "General" })).toBeVisible();
	await expect(nav(page).getByRole("button", { name: /Extensions|MCP/ })).toHaveCount(0);
	await nav(page).getByRole("textbox", { name: "Search settings" }).fill("MCP");
	await expect(nav(page).getByRole("region", { name: "Matching settings" })).toHaveCount(0);
	await nav(page).getByRole("textbox", { name: "Search settings" }).fill("");

	await nav(page).getByRole("button", { name: "About & updates" }).click();
	await page.getByRole("button", { name: "Update packages" }).click();
	await expect(page.getByRole("heading", { name: "Extensions", level: 1 })).toBeVisible();
	await expect(nav(page)).toBeHidden();
	await expect(sidebar(page)).toBeVisible();

	await app.evaluate(({ Menu }) => {
		const help = Menu.getApplicationMenu()?.items.find((item) => item.label === "Help");
		const report = help?.submenu?.items.find((item) => item.label === "Report a Problem…");
		if (!report) throw new Error("No Help › Report a Problem….");
		report.click();
	});
	await page.locator(".li", { hasText: "Extension errors" }).getByRole("button", { name: "View" }).click();
	await expect(page.getByRole("heading", { name: "Extensions", level: 1 })).toBeVisible();
	await expect(page.getByRole("heading", { name: "Issues" })).toBeVisible();

	// A main window opened at the old address of the MCP servers page opens the view's tab.
	await page.evaluate(() => {
		window.location.hash = "settings=mcp";
		window.location.reload();
	});
	await expect(page.getByRole("tab", { name: /^MCP servers/ })).toHaveAttribute("aria-selected", "true");
	expect(errors).toEqual([]);
	await close();
});

test("Hooks: the configured hooks by event, one running in a session, and gone once the file drops it", async () => {
	const hooks = {
		UserPromptSubmit: [
			{
				hooks: [
					{
						type: "command",
						command: `echo ran > hook-ran.txt && echo '{"systemMessage":"Hook ran in the test"}'`,
						statusMessage: "Checking the prompt",
					},
				],
			},
		],
		PreToolUse: [{ matcher: "Bash|Write", hooks: [{ type: "command", command: "./scripts/guard.sh", timeout: 10 }] }],
	};
	const { app, page, dir, project, errors, close } = await launch({
		settings: { externalEditor: "code --wait", hooks },
	});
	const settingsFile = join(dir, "agent", "settings.json");
	await openWorkspace(page);
	await openPage(page, "Hooks");
	await expect(page.getByRole("heading", { name: "Hooks", level: 1 })).toBeVisible();
	await expect(page.getByRole("switch", { name: "Run hooks (off = disableAllHooks)" })).toHaveAttribute(
		"aria-checked",
		"true",
	);
	await expect(page.getByRole("button", { name: "＋ Add hook" })).toBeDisabled();
	const prompt = page.getByRole("row", { name: /UserPromptSubmit/ });
	await expect(prompt).toContainText("echo ran > hook-ran.txt");
	await expect(prompt).toContainText("“Checking the prompt”");
	await expect(prompt).toContainText("user");
	await expect(page.getByRole("row", { name: /PreToolUse/ })).toContainText("Bash|Write");
	await expect(page.getByRole("row", { name: /PreToolUse/ })).toContainText("10s");
	await page.getByRole("button", { name: "Open user settings.json" }).click();
	await expect.poll(async () => (await startedEditors(app))?.at(-1)?.target).toBe(settingsFile);

	// The hook runs before a prompt is sent: its message shows in the transcript, and it wrote its file.
	await nav(page).getByRole("button", { name: "Back to sessions" }).click();
	await send(page, "hello");
	await expect(transcript(page).getByText("Hook ran in the test")).toBeVisible({ timeout: 20_000 });
	await expect(transcript(page).getByText("Echo: hello")).toBeVisible();
	expect(readFileSync(join(project, "hook-ran.txt"), "utf8").trim()).toBe("ran");

	// Removed from the file by hand (Diffra cannot write hooks yet), it is gone from the page.
	const saved = json(settingsFile);
	delete saved.hooks;
	writeFileSync(settingsFile, JSON.stringify(saved));
	await openPage(page, "Hooks");
	await expect(page.getByText("No hooks configured.")).toBeVisible();
	expect(errors).toEqual([]);
	await close();
});
