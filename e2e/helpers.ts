// Launches the end-to-end build (out/main/test-entry.js) on the faux model in a temporary folder, and the
// steps several specs share. The test entry answers "read <file>" with a read tool call, "slow" with a long
// streamed answer, "fail" with an error, and anything else with "Echo: <message>". Its dialogs answer from
// the environment: the folder picker with the project folder, exports save to `exports`, imports read
// DIFFRA_E2E_IMPORT, and deletions remove files instead of using the system trash.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { type ElectronApplication, _electron as electron, expect, type Page } from "@playwright/test";

const testEntry = resolve(fileURLToPath(new URL("../out/main/test-entry.js", import.meta.url)));

export interface Launched {
	app: ElectronApplication;
	page: Page;
	errors: string[];
	/** The temporary folder: app data, the agent folder, the project and exports. */
	dir: string;
	project: string;
	/** Quits the app and keeps the folder, for a relaunch. */
	quit(): Promise<void>;
	/** Quits the app and removes the folder. */
	close(): Promise<void>;
}

/** Starts the app in a new temporary folder, or again in `dir` to see what the last run left. */
export async function launch(options: { dir?: string; env?: Record<string, string> } = {}): Promise<Launched> {
	const dir = options.dir ?? mkdtempSync(join(tmpdir(), "diffra-e2e-"));
	const project = join(dir, "project");
	if (!options.dir) {
		mkdirSync(project);
		mkdirSync(join(dir, "exports"));
		writeFileSync(join(project, "hello.txt"), "hello from the file");
		writeFileSync(join(dir, "desktop-state.json"), JSON.stringify({ version: 1, settings: { language: "en" } }));
	}
	const app = await electron.launch({
		args: [testEntry, `--user-data-dir=${dir}`],
		env: {
			...process.env,
			DIFFRA_CODING_AGENT_DIR: join(dir, "agent"),
			DIFFRA_E2E_FOLDER: project,
			DIFFRA_E2E_SAVE_DIR: join(dir, "exports"),
			...options.env,
		},
	});
	const page = await app.firstWindow();
	const errors: string[] = [];
	page.on("console", (message) => {
		if (message.type() === "error") errors.push(message.text());
	});
	page.on("pageerror", (error) => errors.push(error.message));
	await page.waitForSelector(".card");
	return {
		app,
		page,
		errors,
		dir,
		project,
		quit: () => app.close(),
		close: async () => {
			await app.close();
			rmSync(dir, { recursive: true, force: true });
		},
	};
}

/** Opens the project folder as a workspace through the new-workspace dialog. */
export async function openWorkspace(page: Page, name = "project") {
	await page.getByRole("button", { name: "Open folder" }).click();
	const dialog = page.getByRole("dialog", { name: "New workspace" });
	await dialog.getByRole("textbox", { name: "Name" }).fill(name);
	await dialog.getByRole("button", { name: "Create" }).click();
	await expect(dialog).toBeHidden();
	await expect(page.getByRole("heading", { name: `Work in ${name}` })).toBeVisible();
}

/** Opens the project folder and starts a session with `text`. */
export async function startSession(page: Page, text: string) {
	await openWorkspace(page);
	await send(page, text);
}

export async function send(page: Page, text: string, keys = "Enter") {
	const box = page.getByRole("textbox", { name: "Message" });
	await box.fill(text);
	await box.press(keys);
}

export const transcript = (page: Page) => page.getByRole("log", { name: "Conversation" });
export const sidebar = (page: Page) => page.getByRole("navigation", { name: "Workspaces and sessions" });
