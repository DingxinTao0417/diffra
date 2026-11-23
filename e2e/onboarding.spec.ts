// The first-run setup end to end (S13): a fresh agent folder goes through all seven steps with the test entry's fake
// providers (Key Works signs in with a key and an account id, without a network), and a CLI user who has settings and
// a signed-in provider never sees it.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { launch, send, transcript } from "./helpers.ts";

const json = (file: string) => JSON.parse(readFileSync(file, "utf8"));

test("goes through all seven steps on a fresh agent folder and lands on the new-session page", async () => {
	const fresh = { DIFFRA_E2E_FRESH: "1", DIFFRA_E2E_NO_MODELS: "1" };
	const { app, page, dir, project, errors, quit } = await launch({ onboarding: true, env: fresh });
	mkdirSync(join(project, ".diffra"));
	writeFileSync(join(project, ".diffra", "settings.json"), "{}");
	const steps = page.getByRole("navigation", { name: "Setup steps" });
	const next = () => page.getByRole("button", { name: "Continue" }).click();

	// 1 Language: it switches the window at once.
	await expect(page.getByText("Step 1 of 7")).toBeVisible();
	await expect(steps.getByRole("button")).toHaveText([
		"1Language",
		"2Sign in to a provider",
		"3Pick a default model",
		"4Create a workspace",
		"5Trust it",
		"6Look and privacy",
		"7Check tools",
	]);
	await page.getByRole("group", { name: "Language" }).getByRole("button", { name: "中文" }).click();
	await expect(page.getByRole("heading", { name: "Diffra 用哪种语言？" })).toBeVisible();
	await page.getByRole("group", { name: "语言" }).getByRole("button", { name: "English" }).click();
	await expect(page.getByRole("heading", { name: "Which language should Diffra use?" })).toBeVisible();
	await next();

	// 2 Sign in: the provider list here, the sign-in dialog for the steps.
	await expect(page.getByRole("heading", { name: "Sign in to a model provider" })).toBeVisible();
	await expect(page.getByRole("button", { name: "Continue" })).toBeDisabled();
	await page
		.getByRole("listbox", { name: "Providers" })
		.getByRole("option", { name: /Key Works/ })
		.click();
	await page.getByRole("button", { name: "Sign in…" }).click();
	const key = page.getByRole("dialog", { name: "Save API key" });
	await key.getByRole("textbox", { name: "API key" }).fill("kw_secret");
	await key.getByRole("button", { name: "Save" }).click();
	await page.getByRole("dialog", { name: "Save API key" }).getByRole("textbox", { name: "Account ID" }).fill("acct-7");
	await page.keyboard.press("Enter");
	await page
		.getByRole("dialog", { name: /Saved API key for Key Works/ })
		.getByRole("button", { name: "Done" })
		.click();
	await expect(page.getByText("Signed in: Key Works")).toBeVisible();
	await next();

	// 3 Default model; the steps behind are checked.
	await expect(page.getByRole("heading", { name: "Pick a default model" })).toBeVisible();
	await expect(steps.getByRole("button", { name: /Sign in to a provider/ })).toHaveText("✓Sign in to a provider");
	await expect(page.getByRole("button", { name: "Continue" })).toBeDisabled();
	await page
		.getByRole("listbox", { name: "Models" })
		.getByRole("option", { name: /key-large/ })
		.click();
	await expect.poll(() => json(join(dir, "agent", "settings.json"))).toMatchObject({ defaultModel: "key-large" });
	await next();

	// 4 Workspace: no CLI sessions yet, so the folder is picked; its name gives the icon and color.
	await expect(page.getByRole("heading", { name: "Where do you want Diffra to work first?" })).toBeVisible();
	await page.getByRole("button", { name: "Choose another folder…" }).click();
	const folders = page.getByRole("group", { name: "Folders" });
	await expect(folders.getByRole("radio", { name: /project/ })).toBeChecked();
	await expect(page.getByRole("textbox", { name: "Workspace name" })).toHaveValue("project");
	await page.getByRole("textbox", { name: "Workspace name" }).fill("demo");
	await next();

	// 5 Trust: the folder has project settings nobody decided about.
	await expect(page.getByRole("heading", { name: "Trust demo?" })).toBeVisible();
	await expect(page.getByText(/It has \.diffra[\\/]settings\.json/)).toBeVisible();
	await page.getByRole("radio", { name: "Trust", exact: true }).check();
	await next();

	// 6 Look and privacy: dark, and the CLI's usage data switch, written to settings.json.
	await expect(page.getByRole("heading", { name: "How should Diffra look?" })).toBeVisible();
	await page.getByRole("group", { name: "Mode" }).getByRole("button", { name: "Dark" }).click();
	await expect.poll(() => app.evaluate(({ nativeTheme }) => nativeTheme.themeSource)).toBe("dark");
	const usage = page.getByRole("switch", { name: "Share anonymous usage data" });
	await expect(usage).toHaveAttribute("aria-checked", "false");
	await usage.click();
	await next();
	await expect.poll(() => json(join(dir, "agent", "settings.json")).enableAnalytics).toBe(true);

	// 7 Tools: the programs sessions use on this machine.
	await expect(page.getByRole("heading", { name: "Check the tools Diffra uses" })).toBeVisible();
	const tools = page.getByRole("list", { name: "Check tools" });
	await expect(tools.getByRole("listitem")).toHaveCount(6);
	await expect(tools).toContainText("ripgrep");
	await expect(tools).toContainText("GitHub CLI");
	await expect(steps.getByRole("button", { name: /Trust it/ })).toContainText("✓");
	await page.getByRole("button", { name: "Finish" }).click();

	// The workspace's new-session page; sessions run on the model picked.
	await expect(page.getByRole("button", { name: "Workspace: demo" })).toBeVisible();
	await send(page, "hello after setup");
	await expect(transcript(page).getByText("Echo: hello after setup")).toBeVisible();
	expect(json(join(dir, "desktop-state.json")).settings).toMatchObject({ onboarded: true, appearance: "dark" });
	expect(errors).toEqual([]);
	await quit();

	// Finished once, it never shows again.
	const again = await launch({ dir, env: fresh });
	await expect(again.page.getByRole("navigation", { name: "Workspaces and sessions" })).toBeVisible();
	await expect(again.page.getByRole("navigation", { name: "Setup steps" })).toBeHidden();
	await again.close();
});

test("a CLI user with settings and a signed-in provider goes straight to the app", async () => {
	const { page, errors, close } = await launch({ onboarding: true });
	await expect(page.getByRole("navigation", { name: "Workspaces and sessions" })).toBeVisible();
	await expect(page.getByRole("navigation", { name: "Setup steps" })).toBeHidden();
	expect(errors).toEqual([]);
	await close();
});
