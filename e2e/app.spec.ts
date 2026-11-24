// Launches the built app with its own data folder and checks the S0 frame end to end.
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { _electron as electron, expect, type Page, test } from "@playwright/test";
import { appEnvironment } from "./helpers.ts";

// The project folder, launched as `npm run dev` and the packaged app are, so Electron reads package.json.
// resolve() drops the trailing separator: on Windows "D:\diffra\" would escape the argument's closing quote.
const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
const windows = process.platform === "win32";
// The version the app must report: package.json's, whatever the release.
const packageVersion: string = JSON.parse(readFileSync(join(root, "package.json"), "utf8")).version;

// The real entry has no test switches: its agent folder points into the test's own folder, so nothing can reach
// the user's ~/.diffra, and DIFFRA_OFFLINE keeps the SDK from going online by itself (catalogs, tool downloads).
function frameEnvironment(dir: string): Record<string, string> {
	return { ...appEnvironment(dir), DIFFRA_CODING_AGENT_DIR: join(dir, "agent"), DIFFRA_OFFLINE: "1" };
}

async function launch(state: (dir: string) => string) {
	const dir = mkdtempSync(join(tmpdir(), "diffra-e2e-"));
	writeFileSync(join(dir, "desktop-state.json"), state(dir));
	const app = await electron.launch({ args: [root, `--user-data-dir=${dir}`], env: frameEnvironment(dir) });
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
	return { app, page, dir, errors, close };
}

// The first-run setup counts as done: these tests are about the frame (onboarding.spec.ts goes through the setup).
// The real entry keeps sessions without a folder in the user's documents; the state names a default folder in the
// test's own folder instead, so the app never asks where the documents are. No test here starts a session.
const state = (language: string) => (dir: string) =>
	JSON.stringify({
		version: 3,
		settings: { language, onboarded: true },
		workspaces: [{ id: "default", folder: join(dir, "default-folder"), default: true }],
		sessions: {},
	});
const english = state("en");

async function background(page: Page) {
	return page.evaluate(() => getComputedStyle(document.body).backgroundColor);
}

test("opens the frame: window bar, sidebar and the inset card", async () => {
	const { page, errors, close } = await launch(english);
	await expect(page.getByRole("button", { name: "Toggle sidebar" })).toBeVisible();
	await expect(page.getByRole("button", { name: "Back" })).toBeDisabled();
	await expect(page.getByText("No projects yet")).toBeVisible();
	await expect(page.getByRole("button", { name: "Add project" })).toBeVisible();
	// Without a project the new-session page starts in the default workspace.
	await expect(page.getByRole("button", { name: "Workspace: Default" })).toBeVisible();
	// Launched from the project folder, the app reads its version from package.json.
	expect(await page.evaluate(() => window.diffra.request("app.info", {}))).toMatchObject({
		value: { version: packageVersion },
	});
	if (windows) {
		for (const label of ["File", "Edit", "View", "Help"]) {
			await expect(page.getByRole("button", { name: label, exact: true })).toBeVisible();
		}
	}
	expect(errors).toEqual([]);
	await close();
});

test("shows the interface in the language from the settings", async () => {
	const { page, close } = await launch(state("zh-CN"));
	await expect(page.getByText("还没有项目")).toBeVisible();
	await expect(page.getByRole("button", { name: "显示或隐藏侧栏" })).toBeVisible();
	if (windows) await expect(page.getByRole("button", { name: "文件", exact: true })).toBeVisible();
	await close();
});

test("gives the renderer the bridge and nothing from Node", async () => {
	const { page, close } = await launch(english);
	const globals = await page.evaluate(() => [
		typeof (globalThis as { require?: unknown }).require,
		typeof (globalThis as { process?: unknown }).process,
		typeof window.diffra.request,
		typeof window.diffra.subscribe,
	]);
	expect(globals).toEqual(["undefined", "undefined", "function", "function"]);
	const unknown = await page.evaluate(() =>
		(window.diffra.request as (name: string, params: unknown) => Promise<unknown>)("fs.read", {}),
	);
	expect(unknown).toMatchObject({ kind: "error", code: "unknown_request" });
	await close();
});

test("toggles the sidebar", async () => {
	const { page, close } = await launch(english);
	await page.getByRole("button", { name: "Toggle sidebar" }).click();
	await expect(page.getByText("No projects yet")).toBeHidden();
	await page.getByRole("button", { name: "Toggle sidebar" }).click();
	await expect(page.getByText("No projects yet")).toBeVisible();
	await close();
});

test("follows the system's light and dark mode", async () => {
	const { page, close } = await launch(english);
	await page.emulateMedia({ colorScheme: "light" });
	expect(await background(page)).toBe("rgb(247, 247, 249)");
	await page.emulateMedia({ colorScheme: "dark" });
	expect(await background(page)).toBe("rgb(20, 21, 27)");
	await close();
});

test("tells the renderer when the window enters and leaves full screen", async () => {
	const { app, page, close } = await launch(english);
	const bar = page.locator(".winbar");
	await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setFullScreen(true));
	await expect(bar).toHaveClass(/fullscreen/);
	await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setFullScreen(false));
	await expect(bar).not.toHaveClass(/fullscreen/);
	await close();
});

test("saves the window size when the window closes", async () => {
	const dir = mkdtempSync(join(tmpdir(), "diffra-e2e-"));
	writeFileSync(join(dir, "desktop-state.json"), english(dir));
	const app = await electron.launch({ args: [root, `--user-data-dir=${dir}`], env: frameEnvironment(dir) });
	await app.firstWindow();
	await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setBounds({ width: 1200, height: 800 }));
	await app.close();
	const saved = JSON.parse(readFileSync(join(dir, "desktop-state.json"), "utf8"));
	expect(saved.window).toMatchObject({ width: 1200, height: 800, maximized: false });
	rmSync(dir, { recursive: true, force: true });
});

test("starts from defaults and keeps an unreadable state file aside", async () => {
	const { page, dir, close } = await launch(() => "{ not json");
	await expect(page.locator(".card")).toBeVisible();
	const files = readdirSync(dir).filter((name) => name.startsWith("desktop-state.json.invalid-"));
	expect(files).toHaveLength(1);
	await close();
});
