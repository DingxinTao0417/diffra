// Models, sign-in and Settings end to end: the model menu from the composer and the new-session page,
// thinking levels, the default model, the sign-in dialog's browser, device code and API key flows on the
// fake providers, the providers table, defaults, custom providers, and the "no models yet" state.
import { readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { launch, openedLinks, openWorkspace, send, sidebar, startSession, transcript } from "./helpers.ts";

const mod = process.platform === "darwin" ? "Meta" : "Control";
const modelMenu = (page: Page) => page.getByRole("dialog", { name: "Model menu" });
const agentFile = (dir: string, name: string) => JSON.parse(readFileSync(join(dir, "agent", name), "utf8"));

/** Opens Settings › Models & providers from the sidebar. */
async function openSettings(page: Page) {
	await sidebar(page)
		.getByRole("button", { name: /^Settings/ })
		.click();
	await page.getByRole("navigation", { name: "Settings" }).getByRole("button", { name: "Models & providers" }).click();
	await expect(page.getByRole("heading", { name: "Models & providers" })).toBeVisible();
}

/** Opens the sign-in dialog from Settings and picks a provider. */
async function pickProvider(page: Page, name: string) {
	await page.getByRole("button", { name: "＋ Sign in to a provider" }).click();
	const dialog = page.getByRole("dialog", { name: "Sign in", exact: true });
	await dialog.getByRole("textbox", { name: "Search providers" }).fill(name);
	await dialog.getByRole("option", { name: new RegExp(name) }).click();
	await dialog.getByRole("button", { name: "Continue" }).click();
}

test("switches a session's model and its thinking level from the model menu", async () => {
	const { page, dir, errors, close } = await launch();
	await startSession(page, "first");
	await expect(transcript(page).getByText("Echo: first")).toBeVisible();

	const control = page.getByRole("button", { name: "Model: faux-1" });
	await expect(control).toHaveText("faux-1 ▾");
	await control.click();
	const menu = modelMenu(page);
	const current = menu.getByRole("option", { name: /faux-1/ });
	await expect(current).toHaveAttribute("aria-selected", "true");
	await expect(current).toContainText("✓");
	await expect(current).toContainText("faux · default");
	await expect(current).toContainText("image");
	const thinker = menu.getByRole("option", { name: /faux-think/ });
	await expect(thinker).toContainText("200k");
	await expect(thinker).toContainText("3 / 15");
	await expect(thinker).toContainText("think");
	await expect(menu.getByText("faux-1 does not think")).toBeVisible();
	await expect(menu.getByText("Enter uses it for this session")).toBeVisible();
	await thinker.click();
	await expect(menu).toBeHidden();
	await expect(page.getByRole("button", { name: "Model: faux-think" })).toBeVisible();

	// Ctrl L opens the menu; a level for the session's model applies now and becomes the model's default.
	await page.keyboard.press(`${mod}+L`);
	await expect(menu).toBeVisible();
	await expect(menu.getByText("faux-think supports off–high")).toBeVisible();
	const levels = menu.getByRole("group", { name: "Thinking level" });
	await expect(levels.getByRole("button")).toHaveText(["Off", "Minimal", "Low", "Medium", "High"]);
	await levels.getByRole("button", { name: "High" }).click();
	await expect(levels.getByRole("button", { name: "High" })).toHaveAttribute("aria-pressed", "true");
	await expect(page.getByRole("button", { name: "Model: faux-think · High" })).toBeVisible();
	await page.keyboard.press("Escape");
	await expect(menu).toBeHidden();
	expect(agentFile(dir, "settings.json").modelThinkingLevels).toEqual({ "faux/faux-think": "high" });

	await send(page, "second");
	await expect(transcript(page).getByText("Echo: second")).toBeVisible();
	expect(errors).toEqual([]);
	await close();
});

test("picks the model on the new-session page and sets the default model", async () => {
	const { page, dir, errors, close } = await launch();
	await openWorkspace(page);
	const heading = page.getByRole("heading", { name: "Work in project with faux-1" });
	await expect(heading).toBeVisible();
	await heading.getByRole("button", { name: /faux-1/ }).click();
	const menu = modelMenu(page);
	await expect(menu.getByText("Enter uses it for the new session")).toBeVisible();
	// The search narrows the list; Enter takes the highlighted row.
	await menu.getByRole("textbox", { name: "Search provider, id or name" }).fill("think");
	await expect(menu.getByRole("option")).toHaveCount(1);
	await page.keyboard.press("Enter");
	await expect(page.getByRole("heading", { name: /with faux-think/ })).toBeVisible();
	await send(page, "picked");
	await expect(transcript(page).getByText("Echo: picked")).toBeVisible();

	await page.getByRole("button", { name: "Model: faux-think" }).click();
	await menu.getByRole("button", { name: "Set as default model" }).click();
	await expect(menu.getByRole("option", { name: /faux-think/ })).toContainText("faux · default");
	await expect(menu.getByRole("button", { name: "Set as default model" })).toBeDisabled();
	await page.keyboard.press("Escape");
	expect(agentFile(dir, "settings.json")).toMatchObject({ defaultProvider: "faux", defaultModel: "faux-think" });

	await sidebar(page)
		.getByRole("button", { name: /^＋ New session/ })
		.click();
	await expect(page.getByRole("heading", { name: /with faux-think/ })).toBeVisible();
	await send(page, "with the default");
	await expect(transcript(page).getByText("Echo: with the default")).toBeVisible();
	await expect(page.getByRole("button", { name: "Model: faux-think" })).toBeVisible();
	expect(errors).toEqual([]);
	await close();
});

test("signs in through the browser with a pasted code, and signs out", async () => {
	const { app, page, dir, errors, close } = await launch();
	await openSettings(page);
	const row = page.getByRole("row", { name: /Browser Cloud/ });
	await expect(row).toContainText("Account");
	await expect(row).toContainText("Not set up");

	await pickProvider(page, "Browser Cloud");
	const browser = page.getByRole("dialog", { name: "Continue in your browser" });
	await expect(browser.getByText("Browser Cloud · Browser Cloud account")).toBeVisible();
	await expect(browser.getByText("https://example.test/authorize?client=diffra")).toBeVisible();
	await expect(browser.getByText("Waiting for the browser…")).toBeVisible();
	expect(await openedLinks(app)).toEqual(["https://example.test/authorize?client=diffra"]);
	await browser.getByRole("textbox", { name: "Paste the code the browser shows" }).fill("wrong-code");
	await browser.getByRole("button", { name: "Continue" }).click();
	const failed = page.getByRole("dialog", { name: "Sign-in failed" });
	await expect(failed.getByText("Failed to sign in to Browser Cloud: That code is not valid.")).toBeVisible();
	await failed.getByRole("button", { name: "Back to providers" }).click();

	await page
		.getByRole("dialog", { name: "Sign in", exact: true })
		.getByRole("option", { name: /Browser Cloud/ })
		.click();
	await page.getByRole("dialog", { name: "Sign in", exact: true }).getByRole("button", { name: "Continue" }).click();
	await page.getByRole("textbox", { name: "Paste the code the browser shows" }).fill("good-code");
	await page.keyboard.press("Enter");
	const done = page.getByRole("dialog", { name: /Signed in to Browser Cloud/ });
	await expect(done.getByText("Model catalog refreshed.")).toBeVisible();
	await done.getByRole("button", { name: "Done" }).click();
	await expect(row).toContainText("Signed in");
	expect(agentFile(dir, "auth.json")["e2e-browser"]).toMatchObject({ type: "oauth" });

	await row.getByRole("button", { name: "Sign out" }).click();
	await expect(row).toContainText("Not set up");
	expect(agentFile(dir, "auth.json")).not.toHaveProperty("e2e-browser");
	expect(errors).toEqual([]);
	await close();
});

test("shows a device code, goes back to the list with Esc, and signs in when it is approved", async () => {
	const { page, errors, close } = await launch();
	await openSettings(page);
	const row = page.getByRole("row", { name: /Device Hub/ });
	await row.getByRole("button", { name: "Sign in" }).click();
	const device = page.getByRole("dialog", { name: "Enter this code at example.test/device" });
	await expect(device.getByText("C4F2-91KD")).toBeVisible();
	await expect(device.getByText(/Waiting for approval · expires in 1[45]:\d\d/)).toBeVisible();
	await expect(device.getByRole("link", { name: "Copy code and open example.test/device" })).toBeVisible();
	await page.keyboard.press("Escape");

	const list = page.getByRole("dialog", { name: "Sign in", exact: true });
	await list.getByRole("button", { name: "With an account" }).click();
	await expect(list.getByRole("option", { name: /Key Works/ })).toBeHidden();
	await list.getByRole("option", { name: /Device Hub/ }).click();
	await list.getByRole("button", { name: "Continue" }).click();
	await expect(page.getByText("C4F2-91KD")).toBeVisible();
	const done = page.getByRole("dialog", { name: /Signed in to Device Hub/ });
	await expect(done).toBeVisible({ timeout: 15_000 });
	await done.getByRole("button", { name: "Done" }).click();
	await expect(row).toContainText("Subscription");
	expect(errors).toEqual([]);
	await close();
});

test("saves an API key with a second field, picks a default model, and removes the key", async () => {
	const { page, dir, errors, close } = await launch();
	// Without a usable default model, the success screen asks for one.
	writeFileSync(join(dir, "agent", "settings.json"), JSON.stringify({}));
	await openSettings(page);
	const row = page.getByRole("row", { name: /Key Works/ });
	await expect(row).toContainText("API key");
	await row.getByRole("button", { name: "Sign in" }).click();

	const key = page.getByRole("dialog", { name: "Save API key" });
	const secret = key.getByRole("textbox", { name: "API key" });
	await expect(secret).toHaveAttribute("type", "password");
	await expect(key.getByText(/Stored in ~\/\.diffra\/agent\/auth\.json/)).toBeVisible();
	await secret.fill("kw_secret");
	await key.getByRole("button", { name: "Save" }).click();
	const account = page.getByRole("dialog", { name: "Save API key" }).getByRole("textbox", { name: "Account ID" });
	await expect(account).toHaveAttribute("type", "text");
	await account.fill("acct-7");
	await page.keyboard.press("Enter");

	const done = page.getByRole("dialog", { name: /Saved API key for Key Works/ });
	await expect(done.getByText("Pick a default model")).toBeVisible();
	await done.getByRole("option", { name: /key-large/ }).click();
	await expect(done.getByText("Selected e2e-key/key-large as your default model.")).toBeVisible();
	await done.getByRole("button", { name: "Done" }).click();
	expect(agentFile(dir, "auth.json")["e2e-key"]).toEqual({
		type: "api_key",
		key: "kw_secret",
		env: { KEY_WORKS_ACCOUNT: "acct-7" },
	});
	expect(agentFile(dir, "settings.json")).toMatchObject({ defaultProvider: "e2e-key", defaultModel: "key-large" });

	await expect(row).toContainText("Stored key");
	await row.getByRole("button", { name: "Remove key" }).click();
	await expect(row).toContainText("Not set up");
	expect(errors).toEqual([]);
	await close();
});

test("sets the default model, thinking, per-model thinking and cache warming in Settings", async () => {
	const { page, dir, errors, close } = await launch();
	await openSettings(page);
	await page.getByRole("tab", { name: "Defaults" }).click();
	await page.getByRole("button", { name: "faux/faux-1 ▾" }).click();
	const menu = modelMenu(page);
	await expect(menu.getByText("Enter makes it the default model")).toBeVisible();
	await menu.getByRole("option", { name: /faux-think/ }).click();
	await expect(page.getByRole("button", { name: "faux/faux-think ▾" })).toBeVisible();

	await page.getByRole("group", { name: "Default thinking" }).getByRole("button", { name: "Low" }).click();
	await expect(
		page.getByRole("group", { name: "Default thinking" }).getByRole("button", { name: "Low" }),
	).toHaveAttribute("aria-pressed", "true");
	await page.getByRole("group", { name: "Cache warming" }).getByRole("button", { name: "Off" }).click();
	await expect(
		page.getByRole("group", { name: "Cache warming" }).getByRole("button", { name: "Off" }),
	).toHaveAttribute("aria-pressed", "true");

	await expect(page.getByText("None yet")).toBeVisible();
	await page.getByRole("tabpanel", { name: "Defaults" }).getByRole("button", { name: "Edit" }).click();
	const perModel = page.getByRole("dialog", { name: "Default thinking per model" });
	await expect(perModel.getByText("no thinking")).toBeVisible();
	await perModel.getByRole("combobox", { name: "Thinking for faux-think" }).selectOption("medium");
	await perModel.getByRole("button", { name: "Close" }).click();
	await expect(page.getByText("faux-think → medium")).toBeVisible();
	expect(agentFile(dir, "settings.json")).toMatchObject({
		defaultProvider: "faux",
		defaultModel: "faux-think",
		defaultThinkingLevel: "low",
		cacheWarming: "off",
		modelThinkingLevels: { "faux/faux-think": "medium" },
	});
	expect(errors).toEqual([]);
	await close();
});

test("adds a custom provider with models fetched from its endpoint, and shows what is wrong with an entry", async () => {
	// A local endpoint that lists two models, as an OpenAI-compatible server does.
	const requests: Array<{ url: string | undefined; authorization: string | undefined }> = [];
	const server = createServer((request, response) => {
		requests.push({ url: request.url, authorization: request.headers.authorization });
		response.setHeader("content-type", "application/json");
		response.end(JSON.stringify({ object: "list", data: [{ id: "qwen3-coder" }, { id: "llama-5" }] }));
	});
	await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
	const { port } = server.address() as AddressInfo;

	const { page, dir, errors, close } = await launch();
	writeFileSync(
		join(dir, "agent", "models.json"),
		JSON.stringify({ providers: { ollama: { api: "openai-completions", baseUrl: "localhost:11434" } } }),
	);
	await openSettings(page);
	await page.getByRole("tab", { name: "Custom providers" }).click();
	const list = page.getByRole("list", { name: "Custom providers" });
	await expect(list.getByText("baseUrl must be a URL")).toBeVisible();
	await expect(list.getByRole("button", { name: "Fix" })).toBeVisible();

	const form = page.getByRole("region", { name: "Add a custom provider" });
	await form.getByRole("textbox", { name: "Name" }).fill("my-gateway");
	await form.getByRole("textbox", { name: "Base URL" }).fill(`http://127.0.0.1:${port}/v1`);
	await form.getByRole("textbox", { name: "API key" }).fill("sk-gateway");
	await form.getByRole("button", { name: "Fetch models" }).click();
	await expect(form.getByText("2 models found")).toBeVisible();
	expect(requests).toEqual([{ url: "/v1/models", authorization: "Bearer sk-gateway" }]);
	await form.getByRole("button", { name: "Save" }).click();
	await expect(list.getByText(`http://127.0.0.1:${port}/v1 · 2 models`)).toBeVisible();
	expect(agentFile(dir, "models.json").providers["my-gateway"]).toEqual({
		api: "openai-completions",
		baseUrl: `http://127.0.0.1:${port}/v1`,
		models: [{ id: "qwen3-coder" }, { id: "llama-5" }],
	});
	expect(readFileSync(join(dir, "agent", "models.json"), "utf8")).not.toContain("sk-gateway");
	expect(agentFile(dir, "auth.json")["my-gateway"]).toEqual({ type: "api_key", key: "sk-gateway" });

	await page.getByRole("tab", { name: "Providers", exact: true }).click();
	await expect(page.getByRole("row", { name: /my-gateway/ })).toContainText("Stored key");
	server.close();
	expect(errors).toEqual([]);
	await close();
});

test("shows that there are no models yet and leads to sign-in", async () => {
	const { page, errors, close } = await launch({ env: { DIFFRA_E2E_NO_MODELS: "1" } });
	await openWorkspace(page);
	const heading = page.getByRole("heading", { name: /with no model yet/ });
	await heading.getByRole("button", { name: /no model yet/ }).click();
	const menu = modelMenu(page);
	await expect(menu.getByText("No models yet.")).toBeVisible();
	await expect(menu.getByText("Only models from signed-in providers appear here.")).toBeVisible();
	await menu.getByRole("button", { name: "Sign in", exact: true }).click();
	await expect(page.getByRole("dialog", { name: "Sign in", exact: true })).toBeVisible();
	expect(errors).toEqual([]);
	await close();
});

test("opens Settings with Ctrl comma, lists the pages not built yet, and goes back to the sessions", async () => {
	const { page, errors, close } = await launch();
	await startSession(page, "before settings");
	await expect(transcript(page).getByText("Echo: before settings")).toBeVisible();
	await page.keyboard.press(`${mod}+Comma`);
	const nav = page.getByRole("navigation", { name: "Settings" });
	await expect(nav.getByRole("button", { name: "General" })).toHaveAttribute("aria-current", "page");
	await expect(nav.getByRole("button", { name: "About & updates" })).toBeDisabled();
	await nav.getByRole("textbox", { name: "Search settings" }).fill("about");
	await expect(nav.getByRole("button", { name: "About & updates" })).toBeVisible();
	await expect(nav.getByRole("button", { name: "General" })).toBeHidden();
	await nav.getByRole("button", { name: "← Back to sessions" }).click();
	await expect(transcript(page).getByText("Echo: before settings")).toBeVisible();
	expect(errors).toEqual([]);
	await close();
});
