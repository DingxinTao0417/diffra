// The SSH view end to end (the sidebar's SSH row; it was Settings › SSH servers), against an SSH server inside this
// test process (src/main/ssh-test-server.ts:
// 127.0.0.1, a host key made for the test, exec through this machine's POSIX shell, SFTP from a test folder). The
// app's home folder is the test's (`dir/home`), so `~/.ssh` is the test's: its config, known_hosts and a key made
// here; the app gets no ssh agent and the test entry's wsl.exe fails as on a Windows without WSL. Nothing reaches a
// real server or the user's keys.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { startTestServer, type TestServer, testKeyPair } from "../src/main/ssh-test-server.ts";
import { type Launched, launch, openedPaths, sidebar } from "./helpers.ts";

const servers = (page: Page) => page.getByRole("region", { name: "Servers" });
const row = (page: Page, name: string) => servers(page).locator(".srv-row").filter({ hasText: name });

let app: Launched;
let server: TestServer;
let sshDir: string;
let keyFile: string;

test.beforeEach(async () => {
	app = await launch();
	sshDir = join(app.dir, "home", ".ssh");
	mkdirSync(sshDir, { recursive: true });
	mkdirSync(join(app.dir, "remote"));
	const pair = testKeyPair();
	keyFile = join(sshDir, "id_test");
	writeFileSync(keyFile, pair.private);
	server = await startTestServer({ home: join(app.dir, "remote"), user: "tester", keys: [pair.public] });
});

test.afterEach(async () => {
	await server.close();
	await app.close();
});

async function openServersPage(page: Page) {
	await sidebar(page).getByRole("button", { name: "SSH", exact: true }).click();
	await expect(page.getByRole("heading", { name: "SSH servers", level: 1 })).toBeVisible();
}

test("the sidebar's SSH row opens the server view, marked while it shows; Settings has no SSH entry", async () => {
	const { page, errors } = app;
	const row = sidebar(page).getByRole("button", { name: "SSH", exact: true });
	// Right under Extensions, in the same group as New session.
	await expect(row.locator("xpath=preceding-sibling::button[1]")).toHaveText("Extensions");
	await row.click();
	await expect(page.getByRole("heading", { name: "SSH servers", level: 1 })).toBeVisible();
	await expect(row).toHaveAttribute("aria-current", "page");
	await sidebar(page)
		.getByRole("button", { name: /^Settings/ })
		.click();
	const nav = page.getByRole("navigation", { name: "Settings" });
	await expect(nav.getByRole("button", { name: "General", exact: true })).toBeVisible();
	await expect(nav.getByRole("button", { name: "SSH servers", exact: true })).toHaveCount(0);
	await expect(nav.getByText("Connections")).toHaveCount(0);
	expect(errors).toEqual([]);
});

test("the empty page, WSL not installed, and the SSH config opened or made after asking", async () => {
	const { page, app: electron, errors } = app;
	await openServersPage(page);
	await expect(servers(page).getByText("No servers yet")).toBeVisible();
	await expect(
		servers(page).getByText("Manage SSH servers and local WSL, then create workspaces on them."),
	).toBeVisible();
	if (process.platform === "win32") {
		const wsl = page.getByRole("region", { name: "WSL" });
		await expect(wsl.getByText("WSL is not installed")).toBeVisible();
		await expect(wsl.getByText(/REGDB_E_CLASSNOTREG/)).toBeVisible();
	} else {
		await expect(page.getByRole("region", { name: "WSL" })).toHaveCount(0);
	}

	// The file is missing: the dialog names it and makes it only when asked.
	await page.getByRole("button", { name: "Open SSH config file" }).click();
	const ask = page.getByRole("dialog", { name: "Open SSH config file" });
	await expect(ask.getByText(join(sshDir, "config"))).toBeVisible();
	expect(existsSync(join(sshDir, "config"))).toBe(false);
	await ask.getByRole("button", { name: "Create config file" }).click();
	await expect(ask).toBeHidden();
	expect(readFileSync(join(sshDir, "config"), "utf8")).toBe("");
	// The tests' editor is a terminal one (the test entry's nano), so the system's app for the file opens it.
	expect((await openedPaths(electron))?.at(-1)).toBe(join(sshDir, "config"));
	expect(errors).toEqual([]);
});

test("add directly, accept the host key, test, edit and remove", async () => {
	const { page, errors } = app;
	await openServersPage(page);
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
	await expect(row(page, "Test box")).toContainText(`tester@127.0.0.1:${server.port}`);
	await expect(row(page, "Test box")).toContainText("Not connected");

	// The first connection asks about the unknown host key; Accept adds it to known_hosts.
	await row(page, "Test box").getByRole("button", { name: "Test Test box" }).click();
	const hostKey = page.getByRole("dialog", { name: "Unknown host key" });
	await expect(hostKey.getByText("ssh-ed25519 key fingerprint")).toBeVisible();
	await expect(hostKey.getByText(/^SHA256:/)).toBeVisible();
	await expect(hostKey.getByRole("button", { name: "Cancel" })).toBeFocused();
	await hostKey.getByRole("button", { name: "Accept" }).click();
	await expect(row(page, "Test box")).toContainText("Connected");
	await expect(row(page, "Test box")).toContainText(`home ${server.home}`);
	expect(readFileSync(join(sshDir, "known_hosts"), "utf8")).toContain(`[127.0.0.1]:${server.port} ssh-ed25519 `);

	await row(page, "Test box").getByRole("button", { name: "Disconnect Test box" }).click();
	await expect(row(page, "Test box")).toContainText("Not connected");

	// Edit: a new name; the row follows.
	await row(page, "Test box").getByRole("button", { name: "Edit Test box" }).click();
	const edit = page.getByRole("dialog", { name: "Edit server" });
	await expect(edit.getByRole("textbox", { name: "Host" })).toHaveValue("127.0.0.1");
	await edit.getByRole("textbox", { name: "Name" }).fill("Renamed box");
	await edit.getByRole("button", { name: "Save" }).click();
	await expect(row(page, "Renamed box")).toBeVisible();

	// Connect again: the key is known now, nothing is asked.
	await row(page, "Renamed box").getByRole("button", { name: "Connect Renamed box" }).click();
	await expect(row(page, "Renamed box")).toContainText("Connected");
	await expect(page.getByRole("dialog")).toHaveCount(0);

	await row(page, "Renamed box").getByRole("button", { name: "Remove Renamed box" }).click();
	await page.getByRole("button", { name: "Remove", exact: true }).click();
	await expect(servers(page).getByText("No servers yet")).toBeVisible();
	expect(errors).toEqual([]);
});

test("import from the SSH config: its concrete aliases, added once", async () => {
	const { page, errors } = app;
	writeFileSync(
		join(sshDir, "config"),
		`Include conf.d/*\nHost local\n  HostName 127.0.0.1\n  Port ${server.port}\n  User tester\n  IdentityFile ~/.ssh/id_test\nHost *\n  ServerAliveInterval 30\n`,
	);
	mkdirSync(join(sshDir, "conf.d"));
	writeFileSync(join(sshDir, "conf.d", "more"), "Host other *.corp\n  HostName other.example\n  User ops\n");
	writeFileSync(
		join(sshDir, "known_hosts"),
		`[127.0.0.1]:${server.port} ssh-ed25519 ${server.hostKey.toString("base64")}\n`,
	);
	await openServersPage(page);
	await page.getByRole("button", { name: "Add server" }).click();
	const dialog = page.getByRole("dialog", { name: "Import from SSH config" });
	await expect(dialog.getByText(`This machine · ${join(sshDir, "config")}`)).toBeVisible();
	const hosts = dialog.getByRole("group", { name: "Import from SSH config" });
	await expect(hosts.getByRole("checkbox")).toHaveCount(2);
	await expect(hosts).toContainText("other");
	await expect(hosts).toContainText("ops@other.example:22");
	await expect(dialog.getByRole("button", { name: "Add selected" })).toBeDisabled();
	await hosts.getByRole("checkbox", { name: /local/ }).check();
	await dialog.getByRole("button", { name: "Add selected" }).click();
	await expect(dialog).toBeHidden();
	await expect(row(page, "local")).toContainText(`local · SSH config · tester@127.0.0.1:${server.port}`);

	// Added once: the import lists only what is left.
	await page.getByRole("button", { name: "Add server" }).click();
	await expect(page.getByRole("group", { name: "Import from SSH config" }).getByRole("checkbox")).toHaveCount(1);
	await page.keyboard.press("Escape");

	// A known host connects through the alias without a question.
	await row(page, "local").getByRole("button", { name: "Test local" }).click();
	await expect(row(page, "local")).toContainText("Connected");
	await expect(row(page, "local")).toContainText(`home ${server.home}`);
	expect(errors).toEqual([]);
});
