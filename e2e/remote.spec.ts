// Sessions on an SSH server end to end, against an SSH server inside this test process (src/main/ssh-test-server.ts:
// 127.0.0.1, a host key made for the test, exec through this machine's POSIX shell, SFTP from `server-home` in the
// test's folder). The app's home folder is the test's, so `~/.ssh` holds the test's key and known_hosts; the app gets
// no ssh agent. A folder there becomes a remote workspace from the new-session page or the SSH view; its session's
// scripted tool calls read, edit and run commands there, its terminal, Files and Changes work there, and a dropped
// connection is answered as such. git on the server reads only the test's config. Nothing reaches a real server.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { startTestServer, type TestServer, testKeyPair } from "../src/main/ssh-test-server.ts";
import {
	git,
	type Launched,
	launch,
	openOverview,
	openPane,
	overview,
	send,
	sidebar,
	titleButton,
	transcript,
} from "./helpers.ts";

const panel = (page: Page) => page.getByRole("region", { name: "Side panel" });

let app: Launched;
let server: TestServer;
let remoteProject: string;
let gitEnvironment: Record<string, string | undefined>;

test.beforeEach(async () => {
	app = await launch();
	const sshDir = join(app.dir, "home", ".ssh");
	mkdirSync(sshDir, { recursive: true });
	const pair = testKeyPair();
	writeFileSync(join(sshDir, "id_test"), pair.private);
	// The server's files: a project that is a git repository with one commit.
	const serverHome = join(app.dir, "server-home");
	remoteProject = join(serverHome, "proj");
	mkdirSync(remoteProject, { recursive: true });
	writeFileSync(join(remoteProject, "hello.txt"), "hello from the server\n");
	writeFileSync(join(remoteProject, "AGENTS.md"), "Remote rules.\n");
	git(app.dir, remoteProject, "init", "-q", "-b", "main");
	git(app.dir, remoteProject, "add", ".");
	git(app.dir, remoteProject, "commit", "-qm", "init");
	// The test server runs git with this process's environment: the test's config only.
	gitEnvironment = {
		GIT_CONFIG_GLOBAL: process.env.GIT_CONFIG_GLOBAL,
		GIT_CONFIG_NOSYSTEM: process.env.GIT_CONFIG_NOSYSTEM,
	};
	process.env.GIT_CONFIG_GLOBAL = join(app.dir, "gitconfig");
	process.env.GIT_CONFIG_NOSYSTEM = "1";
	server = await startTestServer({ home: serverHome, user: "tester", keys: [pair.public] });
});

test.afterEach(async () => {
	await server.close();
	for (const [name, value] of Object.entries(gitEnvironment)) {
		if (value === undefined) delete process.env[name];
		else process.env[name] = value;
	}
	await app.close();
});

// Adds the test server in the SSH view, as the user would.
async function addServer(page: Page) {
	await sidebar(page).getByRole("button", { name: "SSH", exact: true }).click();
	await page.getByRole("button", { name: "Add server" }).click();
	await page
		.getByRole("dialog", { name: "Import from SSH config" })
		.getByRole("button", { name: "Add directly" })
		.click();
	const form = page.getByRole("dialog", { name: "Add a server" });
	await form.getByRole("textbox", { name: "Host" }).fill("127.0.0.1");
	await form.getByRole("textbox", { name: "Port" }).fill(String(server.port));
	await form.getByRole("textbox", { name: "User" }).fill("tester");
	await form.getByRole("textbox", { name: "Key file" }).fill("~/.ssh/id_test");
	await form.getByRole("textbox", { name: "Name" }).fill("Test box");
	await form.getByRole("button", { name: "Add" }).click();
	await expect(form).toBeHidden();
}

// In the folder picker: the server's home folder, then its `proj`, opened as a workspace with the name it proposes.
async function pickProject(page: Page) {
	const picker = page.getByRole("dialog", { name: "Open a folder on a server" });
	await picker.getByRole("button", { name: "proj", exact: true }).click();
	await expect(picker.getByRole("textbox", { name: "Path" })).toHaveValue(`${server.home}/proj`);
	await picker.getByRole("button", { name: "Open", exact: true }).click();
	const dialog = page.getByRole("dialog", { name: "New workspace" });
	await expect(dialog.getByText(`Test box:${server.home}/proj`)).toBeVisible();
	await expect(dialog.getByRole("textbox", { name: "Name" })).toHaveValue("proj (Test box)");
	await dialog.getByRole("button", { name: "Create" }).click();
	await expect(dialog).toBeHidden();
	await expect(page.getByRole("button", { name: "Workspace: proj (Test box)" })).toBeVisible();
}

test("opens a folder on a server from the new-session page; the session's tools, terminal, Files and Changes work there", async () => {
	const { page, dir, project, errors } = app;
	await addServer(page);
	await sidebar(page).getByRole("button", { name: "New session", exact: true }).click();
	await page.getByRole("button", { name: /^Workspace: / }).click();
	await page.getByRole("button", { name: "+ Open a folder on a server…" }).click();
	const picker = page.getByRole("dialog", { name: "Open a folder on a server" });
	await expect(picker.getByRole("combobox", { name: "Server" })).toHaveValue(/.+/);
	// Listing connects first; the unknown host key is asked about over the picker, as anywhere else.
	await page.getByRole("dialog", { name: "Unknown host key" }).getByRole("button", { name: "Accept" }).click();
	await expect(picker.getByRole("textbox", { name: "Path" })).toHaveValue(server.home);
	await expect(picker.getByRole("navigation", { name: "Path" })).toContainText("server-home");
	await pickProject(page);

	await send(page, "read hello.txt");
	await expect(transcript(page).getByText("The file says: hello from the server")).toBeVisible();
	// Under the title: the machine and the connection's state.
	const line = page.locator(".titlebar .remote-line");
	await expect(line).toContainText("Test box");
	await expect(line).toContainText("Connected");
	// A remote folder is never trusted, so the session starts in Ask although the default mode is Full access.
	await expect(page.getByRole("button", { name: /^Approval mode: Ask/ })).toBeVisible();
	await send(page, "edit hello.txt hello goodbye");
	await page.getByRole("region", { name: "Edit hello.txt?" }).getByRole("button", { name: "Allow once" }).click();
	await expect(transcript(page).getByText(/^Tool result: Successfully replaced 1 block/)).toBeVisible();
	await send(page, "run echo ran > ran.txt; pwd");
	await page
		.getByRole("region", { name: "Shell wants to run a command" })
		.getByRole("button", { name: "Allow once" })
		.click();
	await expect(transcript(page).getByText(`Tool result: ${server.home}/proj`)).toBeVisible();
	// The server's files changed; this machine's project and the local stand-in folder did not.
	expect(readFileSync(join(remoteProject, "hello.txt"), "utf8")).toBe("goodbye from the server\n");
	expect(readFileSync(join(remoteProject, "ran.txt"), "utf8")).toBe("ran\n");
	expect(readFileSync(join(project, "hello.txt"), "utf8")).toBe("hello from the file");
	expect(readdirSync(project)).toEqual(["hello.txt"]);
	const standIns = join(dir, "remote");
	const [machine] = readdirSync(standIns);
	const standIn = join(standIns, machine ?? "", ...`${server.home}/proj`.split("/").filter(Boolean));
	expect(readdirSync(standIn)).toEqual([]);

	// A terminal tab runs the server's shell in the folder.
	await openPane(page, "Terminal");
	const terminal = panel(page).getByRole("tabpanel", { name: "Terminal" });
	await expect(panel(page).getByRole("tablist", { name: "Tabs" }).getByRole("tab", { selected: true })).toHaveText(
		/^(ba)?sh 1$/,
	);
	await terminal.getByRole("region", { name: /^Terminal / }).click();
	await page.keyboard.type("echo from-$(basename $(pwd))");
	await page.keyboard.press("Enter");
	await expect(terminal).toContainText("from-proj");

	// Files lists and shows the server's folder; Reveal and Open in editor, which act on this machine, are not there.
	await openPane(page, "Files");
	const tree = panel(page).getByRole("list", { name: "Files in the folder" });
	await expect(tree.getByRole("button", { name: "ran.txt", exact: true })).toBeVisible();
	await tree.getByRole("button", { name: "hello.txt", exact: true }).click();
	const viewer = panel(page).getByRole("tabpanel", { name: "File", exact: true });
	await expect(viewer).toContainText("goodbye from the server");
	await expect(viewer.getByRole("button", { name: /Show in/ })).toHaveCount(0);
	await expect(viewer.getByRole("button", { name: "Open in editor" })).toHaveCount(0);
	// The file is edited and saved on the server; its menu has Copy path only.
	await viewer.locator(".cm-line", { hasText: "goodbye from the server" }).click();
	await page.keyboard.press("End");
	await page.keyboard.type(" edited");
	await page.keyboard.press(process.platform === "darwin" ? "Meta+s" : "Control+s");
	await expect(viewer.getByRole("button", { name: "Save" })).toHaveCount(0);
	await viewer.getByRole("button", { name: "More ways to open" }).click();
	await expect(page.getByRole("menu").getByRole("menuitem")).toHaveText(["Copy path"]);
	await page.keyboard.press("Escape");

	// Changes reads the server's repository: the edited file and the new one.
	await openPane(page, "Changes");
	const changes = panel(page).getByRole("tabpanel", { name: "Changes" });
	const list = changes.getByRole("list", { name: "Changed files" });
	await expect(list).toContainText("hello.txt");
	await expect(list).toContainText("ran.txt");

	// The overview card: the folder is remote, on the server; Outputs lists the file the edit changed.
	// The card shows beside a column wide enough: the panel hides first.
	await titleButton(page, "Panel").click();
	await openOverview(page);
	await expect(overview(page).getByText("Remote", { exact: true })).toBeVisible();
	await expect(overview(page).getByText("Test box", { exact: true })).toBeVisible();
	await expect(overview(page).getByRole("button", { name: "Changes in hello.txt" })).toBeVisible();
	// Sources: the file it read, as the folder's.
	await expect(overview(page).getByRole("button", { name: "Open hello.txt" })).toBeVisible();
	expect(errors).toEqual([]);
});

test("a remote project in Projects with its server mark, state and menu; the SSH view opens folders; a dropped connection", async () => {
	const { page, errors } = app;
	writeFileSync(
		join(app.dir, "home", ".ssh", "known_hosts"),
		`[127.0.0.1]:${server.port} ssh-ed25519 ${server.hostKey.toString("base64")}\n`,
	);
	await addServer(page);
	// The server's row opens the folder picker at that server.
	await page.getByRole("button", { name: "Open a folder on Test box" }).click();
	await pickProject(page);

	const project = sidebar(page).getByRole("region", { name: "proj (Test box)" });
	// Its name holds the server mark and the state: "On a server proj (Test box) Connected".
	const row = project.getByRole("button", { name: /proj \(Test box\)/, expanded: true });
	await expect(row).toHaveAttribute("title", `tester@127.0.0.1:${server.home}/proj`);
	await expect(row.getByRole("img", { name: "On a server" })).toBeVisible();
	await expect(row.getByRole("img", { name: "Connected" })).toBeVisible();
	// The menu has the server's actions next to the project's own; nothing opens a local folder.
	await row.click({ button: "right" });
	const menu = page.getByRole("menu", { name: "Project menu" });
	await expect(menu.getByRole("menuitem", { name: "Test Test box" })).toBeVisible();
	await expect(menu.getByRole("menuitem", { name: "Edit server…" })).toBeVisible();
	await expect(menu.getByRole("menuitem", { name: /Show in/ })).toHaveCount(0);
	await menu.getByRole("menuitem", { name: "Disconnect Test box" }).click();
	await expect(row.getByRole("img", { name: "Not connected" })).toBeVisible();

	// The session connects again by itself.
	await send(page, "read hello.txt");
	await expect(transcript(page).getByText("The file says: hello from the server")).toBeVisible();
	await expect(project.getByRole("button", { name: /read hello\.txt/ })).toBeVisible();
	await expect(row.getByRole("img", { name: "Connected" })).toBeVisible();

	// The connection drops while a command runs: the call says so, and the next one connects again.
	await send(page, "run sleep 20");
	await page
		.getByRole("region", { name: "Shell wants to run a command" })
		.getByRole("button", { name: "Allow once" })
		.click();
	await expect(transcript(page).getByRole("button", { name: "Command sleep 20" })).toBeVisible();
	await page.waitForTimeout(1500);
	server.dropAll();
	await expect(
		transcript(page).getByText("The tool failed: The connection to Test box was lost; Diffra is reconnecting."),
	).toBeVisible({ timeout: 15_000 });
	await expect(page.locator(".titlebar .remote-line")).toContainText("Connection lost");
	await send(page, "read hello.txt");
	await expect(transcript(page).getByText("The file says: hello from the server")).toHaveCount(2);
	await expect(page.locator(".titlebar .remote-line")).toContainText("Connected");
	expect(errors).toEqual([]);
});
