// Launches the end-to-end build (out/main/test-entry.js) on the faux model in a temporary folder, and the
// steps several specs share. The test entry answers "read <file>" with a read tool call, "slow" with a long
// streamed answer, "fail" with an error, and anything else with "Echo: <message>"; test-entry.ts lists the
// prompts that call other tools and the commands of its test extension. Its dialogs answer from the
// environment: the folder picker with the project folder, exports save to `exports`, imports read
// DIFFRA_E2E_IMPORT, and deletions remove files instead of using the system trash. Fake providers (Browser
// Cloud, Device Hub, Key Works) sign in without a network; links and files the app opens, files it shows in the
// file manager, GUI editors it starts, text it copies and the notifications it shows are recorded, not opened,
// started, copied or shown. The app gets a temporary folder and a git config of its own in the test's folder; gh is
// the test entry's fake, and a terminal editor is its fake nano. Sessions started without a folder run in
// `default-folder` in the test's folder (the test entry names it), never in the user's documents.
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { type ElectronApplication, _electron as electron, expect, type Page } from "@playwright/test";

const testEntry = resolve(fileURLToPath(new URL("../out/main/test-entry.js", import.meta.url)));

// The app under test gets no provider credentials from the environment, so no test can reach a real
// provider, and the providers table starts the same on every machine.
const CREDENTIAL = /API_KEY|_TOKEN|_SECRET|ACCESS_KEY|^AWS_|^AZURE_|^GOOGLE_|^ANTHROPIC_|^OPENAI_/i;
// Nor the machine's own editor: Open in editor starts what a test sets, or the test entry's fake nano.
const EDITOR = /^(VISUAL|EDITOR)$/i;
// Nor the git settings the shell that runs the tests carries: VS Code sets `GIT_CONFIG_PARAMETERS`, and with its
// `safe.bareRepository=explicit` git refuses the bare repositories the tests push to.
const GIT_SETTING = /^GIT_CONFIG_(PARAMETERS|COUNT|KEY_|VALUE_)/;
const environment: Record<string, string> = Object.fromEntries(
	Object.entries(process.env).filter(
		(entry): entry is [string, string] =>
			entry[1] !== undefined && !CREDENTIAL.test(entry[0]) && !EDITOR.test(entry[0]) && !GIT_SETTING.test(entry[0]),
	),
);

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

/**
 * Starts the app in a new temporary folder, or again in `dir` to see what the last run left. `settings` are
 * the CLI's user settings to start with (such as `approvalMode` or `sandbox`), next to the faux model as the
 * default. The first-run setup counts as done unless `onboarding` asks for it.
 */
export async function launch(
	options: {
		dir?: string;
		env?: Record<string, string>;
		settings?: Record<string, unknown>;
		onboarding?: boolean;
	} = {},
): Promise<Launched> {
	const dir = options.dir ?? temporaryFolder();
	const project = join(dir, "project");
	if (!options.dir) {
		mkdirSync(project);
		mkdirSync(join(dir, "exports"));
		writeFileSync(join(project, "hello.txt"), "hello from the file");
		writeFileSync(
			join(dir, "desktop-state.json"),
			JSON.stringify({ version: 1, settings: { language: "en", onboarded: !options.onboarding } }),
		);
		writeFileSync(join(dir, "gitconfig"), "[user]\n\tname = Diffra Test\n\temail = test@example.invalid\n");
	}
	const env = appEnvironment(dir);
	if (options.settings) {
		// As the test entry sets up a new agent folder (test-support.ts), with these settings added.
		mkdirSync(join(dir, "agent"), { recursive: true });
		writeFileSync(
			join(dir, "agent", "settings.json"),
			JSON.stringify({ defaultProvider: "faux", defaultModel: "faux-1", ...options.settings }),
		);
		writeFileSync(join(dir, "agent", "auth.json"), JSON.stringify({ faux: { type: "api_key", key: "faux" } }));
	}
	const app = await electron.launch({
		args: [testEntry, `--user-data-dir=${dir}`],
		env: {
			...env,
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
			// A shell that was just started can hold the folder for a moment after the app ended it.
			rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
		},
	};
}

/**
 * A folder for one test, outside the user's home folder. `tmpdir()` is under the home on Windows, and the CLI's
 * project trust check walks up from a session's folder: it would find the user's own `.agents/skills` and make
 * every test project ask for trust. The shared folder is writable for every user; on the other systems the temp
 * folder is outside the home already.
 */
function temporaryFolder(): string {
	const base = tmpdir();
	const withinHome = relative(homedir(), base);
	if (withinHome === "" || withinHome.startsWith("..") || isAbsolute(withinHome)) {
		return mkdtempSync(join(base, "diffra-e2e-"));
	}
	const shared = join(process.env.PUBLIC ?? "C:\\Users\\Public", "diffra-e2e");
	mkdirSync(shared, { recursive: true });
	return mkdtempSync(join(shared, "run-"));
}

/**
 * The environment an app under test starts with in the test's folder `dir`: the machine's without credentials or
 * its editor, and a temporary folder and home folder of its own, made here.
 */
export function appEnvironment(dir: string): Record<string, string> {
	mkdirSync(join(dir, "tmp"), { recursive: true });
	mkdirSync(join(dir, "home"), { recursive: true });
	return { ...environment, ...isolated(dir) };
}

// The app's temporary files (the SDK writes background commands' output there) go to the test's folder and go
// with it; so does its home folder, where the SDK finds the user's own skills (`~/.agents/skills`); git reads only
// the test's config, never the machine's identity, hooks or credential helpers.
function isolated(dir: string): Record<string, string> {
	const temp = join(dir, "tmp");
	const home = join(dir, "home");
	return {
		TEMP: temp,
		TMP: temp,
		TMPDIR: temp,
		HOME: home,
		USERPROFILE: home,
		GIT_CONFIG_GLOBAL: join(dir, "gitconfig"),
		GIT_CONFIG_NOSYSTEM: "1",
	};
}

/** Runs git in a test's folder with the config the app under test reads; returns what it printed. */
export function git(dir: string, cwd: string, ...args: string[]): string {
	return execFileSync("git", args, { cwd, encoding: "utf8", env: { ...environment, ...isolated(dir) } });
}

/** Opens the project folder as a workspace through the sidebar's Add project and the new-workspace dialog. */
export async function openWorkspace(page: Page, name = "project") {
	await sidebar(page).getByRole("button", { name: "Add project" }).click();
	const dialog = page.getByRole("dialog", { name: "New workspace" });
	await dialog.getByRole("textbox", { name: "Name" }).fill(name);
	await dialog.getByRole("button", { name: "Create" }).click();
	await expect(dialog).toBeHidden();
	await expect(page.getByRole("button", { name: `Workspace: ${name}` })).toBeVisible();
}

/** Opens the project folder and starts a session with `text`. */
export async function startSession(page: Page, text: string) {
	await openWorkspace(page);
	await send(page, text);
}

export async function send(page: Page, text: string, keys = "Enter") {
	const box = page.getByRole("textbox", { name: "Message", exact: true });
	await box.fill(text);
	await box.press(keys);
}

export const transcript = (page: Page) => page.getByRole("log", { name: "Conversation" });
export const sidebar = (page: Page) => page.getByRole("navigation", { name: "Projects and sessions" });
/** The session overview card, over the conversation while it is open. */
export const overview = (page: Page) => page.getByRole("complementary", { name: "Overview" });

/** Opens the overview card with its button in the session's title bar, and waits until it took the focus. */
export async function openOverview(page: Page) {
	await page.getByRole("button", { name: "Overview", exact: true }).click();
	await expect(overview(page)).toBeFocused();
}

/** A button of the session's title bar: Terminal, Browser, Files, Changes, Side task, Overview or Panel. */
export const titleButton = (page: Page, name: string) =>
	page.locator(".titlebar").getByRole("button", { name, exact: true });

/** Opens a tab of the session's panel with its button in the title bar. */
export async function openPane(page: Page, name: "Terminal" | "Browser" | "Files" | "Changes" | "Side task") {
	await titleButton(page, name).click();
}

/** The links the app asked the system browser to open. */
export function openedLinks(app: ElectronApplication): Promise<string[] | undefined> {
	return app.evaluate(() => (globalThis as { diffraE2eOpened?: string[] }).diffraE2eOpened);
}

/** The files and folders the app asked the system to open. */
export function openedPaths(app: ElectronApplication): Promise<string[] | undefined> {
	return app.evaluate(() => (globalThis as { diffraE2eOpenedPaths?: string[] }).diffraE2eOpenedPaths);
}

/** The text the app put on the clipboard. */
export function copiedTexts(app: ElectronApplication): Promise<string[] | undefined> {
	return app.evaluate(() => (globalThis as { diffraE2eCopied?: string[] }).diffraE2eCopied);
}

/** The files the app asked Explorer or the Finder to show. */
export function revealedPaths(app: ElectronApplication): Promise<string[] | undefined> {
	return app.evaluate(() => (globalThis as { diffraE2eRevealed?: string[] }).diffraE2eRevealed);
}

/** The GUI editors Open in editor would have started: program, arguments, the file (maybe with a line), folder. */
export function startedEditors(
	app: ElectronApplication,
): Promise<Array<{ program: string; args: string[]; target: string; cwd: string }> | undefined> {
	return app.evaluate(
		() =>
			(
				globalThis as {
					diffraE2eEditors?: Array<{ program: string; args: string[]; target: string; cwd: string }>;
				}
			).diffraE2eEditors,
	);
}

/** The titles and texts of the system notifications the app showed. */
export function notices(app: ElectronApplication): Promise<Array<{ title: string; body: string }>> {
	return app.evaluate(() =>
		((globalThis as { diffraE2eNotices?: Array<{ title: string; body: string }> }).diffraE2eNotices ?? []).map(
			({ title, body }) => ({ title, body }),
		),
	);
}
