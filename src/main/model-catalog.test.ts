import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ModelRuntime } from "@diffra-ai/cli";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ModelsSnapshot } from "../shared/models.ts";
import { describeModel, ModelCatalog, refreshCatalogs } from "./model-catalog.ts";
import { ModelSettings } from "./model-settings.ts";
import type { StreamTarget } from "./streams.ts";
import { fakeProvider, makeFauxTheDefault } from "./test-support.ts";

let root: string;
let agentDir: string;

beforeEach(() => {
	root = mkdtempSync(join(tmpdir(), "diffra-catalog-"));
	agentDir = join(root, "agent");
	vi.stubEnv("DIFFRA_CODING_AGENT_DIR", agentDir);
	vi.stubEnv("DIFFRA_OFFLINE", "1");
	vi.stubEnv("ENV_CO_KEY", "from-the-environment");
	makeFauxTheDefault(agentDir);
});

afterEach(() => {
	vi.unstubAllEnvs();
	vi.unstubAllGlobals();
	rmSync(root, { recursive: true, force: true });
});

const free = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };

function register(runtime: ModelRuntime) {
	runtime.registerNativeProvider(
		fakeProvider(
			"faux",
			"faux",
			[
				{ id: "faux-1", input: ["text", "image"], cost: free, contextWindow: 128_000 },
				{ id: "faux-think", reasoning: true, input: ["text"], cost: { ...free, input: 3, output: 15 } },
			],
			{ apiKey: { name: "Faux", resolve: async () => ({ auth: {} }) } },
		),
	);
	runtime.registerNativeProvider(
		fakeProvider("keys", "Key Works", [{ id: "key-large", cost: free }], {
			apiKey: {
				name: "Key Works API key",
				login: async (interaction) => ({
					type: "api_key",
					key: await interaction.prompt({ type: "secret", message: "API key" }),
				}),
				resolve: async ({ credential }) => (credential?.key ? { auth: { apiKey: credential.key } } : undefined),
			},
		}),
	);
	runtime.registerNativeProvider(
		fakeProvider("env-co", "Env Co", [{ id: "env-model", cost: free }], {
			apiKey: {
				name: "Env Co API key",
				login: async () => ({ type: "api_key", key: "unused" }),
				resolve: async ({ ctx, credential }) => {
					const key = credential?.key ?? (await ctx.env("ENV_CO_KEY"));
					return key ? { auth: { apiKey: key }, source: credential?.key ? undefined : "ENV_CO_KEY" } : undefined;
				},
			},
		}),
	);
	runtime.registerNativeProvider(
		fakeProvider("cloud", "Ambient Cloud", [{ id: "cloud-model", cost: free }], {
			apiKey: { name: "Cloud credentials", resolve: async () => undefined },
		}),
	);
}

async function create() {
	const catalog = await ModelCatalog.create({
		agentDir,
		settings: new ModelSettings(agentDir),
		registerProviders: register,
	});
	// The runtime checks the credentials of providers registered in it in the background, and the SDK offers
	// no way to wait for that: wait until it found the environment variable.
	await vi.waitFor(async () => {
		await catalog.update();
		expect(catalog.runtime.hasConfiguredAuth("env-co")).toBe(true);
	});
	return catalog;
}

/** Signs in to the fake key provider the way the API-key sign-in does. */
function signInWithKey(catalog: ModelCatalog, key: string) {
	return catalog.runtime.login("keys", "api_key", { prompt: async () => key, notify: () => {} });
}

/** Subscribes like a window and keeps what the `models` stream sends. */
function watch(catalog: ModelCatalog) {
	const sent: ModelsSnapshot[] = [];
	const window: StreamTarget = {
		id: 1,
		send: (_channel, message) => sent.push((message as { event: ModelsSnapshot }).event),
		once: () => {},
	};
	catalog.stream.subscribe(window);
	return sent;
}

describe("ModelCatalog", () => {
	it("lists the providers with how they sign in and where their credentials come from", async () => {
		const catalog = await create();
		const snapshot = catalog.stream.subscribe({ id: 1, send: () => {}, once: () => {} }).snapshot;
		const provider = (id: string) => snapshot.providers.find((entry) => entry.id === id);
		expect(provider("keys")).toEqual({
			id: "keys",
			name: "Key Works",
			account: null,
			apiKey: { kind: "login", name: "Key Works API key" },
			status: { kind: "none" },
			extraUsage: false,
		});
		expect(provider("env-co")?.status).toEqual({ kind: "environment", label: "ENV_CO_KEY" });
		expect(provider("faux")?.status).toEqual({ kind: "stored-key" });
		expect(provider("cloud")).toMatchObject({ apiKey: { kind: "ambient", name: "Cloud credentials" } });
		// The SDK's own providers are there too, with an account and a key.
		expect(provider("anthropic")).toMatchObject({
			name: "Anthropic",
			account: { subscription: true },
			apiKey: { kind: "login" },
		});
		const names = snapshot.providers.map(({ name }) => name);
		expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b)));
		expect(snapshot.defaults.model).toEqual({ provider: "faux", id: "faux-1" });
		expect(snapshot.custom).toEqual({ kind: "ok", providers: [] });
	});

	it("lists the models of providers with credentials, with their context, price and thinking levels", async () => {
		const catalog = await create();
		const models = catalog.models();
		expect(models.find((model) => model.id === "faux-think")).toEqual({
			provider: "faux",
			providerName: "faux",
			id: "faux-think",
			name: "faux-think",
			contextWindow: 128_000,
			price: { input: 3, output: 15 },
			thinkingLevels: ["off", "minimal", "low", "medium", "high"],
			image: false,
		});
		expect(models.find((model) => model.id === "faux-1")).toMatchObject({
			price: null,
			thinkingLevels: ["off"],
			image: true,
		});
		expect(models.some((model) => model.provider === "env-co")).toBe(true);
		expect(models.some((model) => model.provider === "keys")).toBe(false);
	});

	it("publishes the providers again after a sign-in and a sign-out", async () => {
		const catalog = await create();
		const sent = watch(catalog);
		await signInWithKey(catalog, "kw_1");
		await catalog.update();
		expect(sent.at(-1)?.providers.find(({ id }) => id === "keys")?.status).toEqual({ kind: "stored-key" });
		expect(sent.at(-1)?.models.some(({ id }) => id === "key-large")).toBe(true);
		await catalog.signOut("keys");
		await catalog.update();
		expect(sent.at(-1)?.providers.find(({ id }) => id === "keys")?.status).toEqual({ kind: "none" });
		expect(JSON.parse(readFileSync(join(agentDir, "auth.json"), "utf8"))).not.toHaveProperty("keys");
	});

	it("says whether the success screen should ask for a default model", async () => {
		const catalog = await create();
		expect(catalog.outcome("keys", { kind: "done" })).toEqual({
			catalog: { kind: "done" },
			extraUsage: false,
			needsDefault: false,
		});
		await catalog.settings.setDefaultModel({ provider: "keys", id: "key-large" });
		await catalog.update();
		expect(catalog.outcome("keys", { kind: "timed-out" })).toMatchObject({ needsDefault: true });
	});

	it("adds a custom provider with its key, refuses another provider's name, and removes it", async () => {
		const catalog = await create();
		await catalog.saveCustom(
			{ id: "my-gateway", api: "openai-completions", baseUrl: "https://llm.example/v1", models: ["qwen3-coder"] },
			"sk-gateway",
		);
		await catalog.update();
		const snapshot = catalog.stream.subscribe({ id: 1, send: () => {}, once: () => {} }).snapshot;
		expect(snapshot.custom).toEqual({
			kind: "ok",
			providers: [
				{
					id: "my-gateway",
					api: "openai-completions",
					baseUrl: "https://llm.example/v1",
					models: [
						{
							id: "qwen3-coder",
							name: null,
							contextWindow: null,
							maxTokens: null,
							reasoning: false,
							thinkingLevels: ["off"],
							image: false,
							cost: null,
						},
					],
					hasKey: true,
					problems: [],
				},
			],
		});
		expect(snapshot.providers.find(({ id }) => id === "my-gateway")?.status).toEqual({ kind: "stored-key" });
		expect(snapshot.models.some(({ provider, id }) => provider === "my-gateway" && id === "qwen3-coder")).toBe(true);
		// The key is in auth.json, not in models.json.
		expect(readFileSync(join(agentDir, "models.json"), "utf8")).not.toContain("sk-gateway");

		await expect(
			catalog.saveCustom(
				{ id: "anthropic", api: "anthropic-messages", baseUrl: "https://x.example", models: null },
				null,
			),
		).rejects.toThrow("already a provider");

		await catalog.removeCustom("my-gateway");
		await catalog.update();
		const after = catalog.stream.subscribe({ id: 1, send: () => {}, once: () => {} }).snapshot;
		expect(after.custom).toEqual({ kind: "ok", providers: [] });
		expect(JSON.parse(readFileSync(join(agentDir, "auth.json"), "utf8"))).not.toHaveProperty("my-gateway");
	});

	it("fetches an endpoint's models with the stored key when none is given", async () => {
		const catalog = await create();
		await catalog.saveCustom(
			{ id: "my-gateway", api: "openai-completions", baseUrl: "https://llm.example/v1", models: null },
			"sk-stored",
		);
		const fetch = vi.fn(async () => new Response(JSON.stringify({ data: [{ id: "m" }] })));
		vi.stubGlobal("fetch", fetch);
		expect(await catalog.fetchModels("my-gateway", "openai-completions", "https://llm.example/v1", null)).toEqual([
			"m",
		]);
		expect(fetch).toHaveBeenCalledWith("https://llm.example/v1/models", {
			headers: { authorization: "Bearer sk-stored" },
			signal: expect.any(AbortSignal),
		});
	});

	it("reports how a catalog refresh ended", async () => {
		const catalog = await create();
		expect(await refreshCatalogs(catalog.runtime, ["faux"])).toEqual({ kind: "done" });
		const model = catalog.runtime.getModel("faux", "faux-1");
		if (!model) throw new Error("No faux model.");
		expect(describeModel(model, catalog.runtime)).toMatchObject({ provider: "faux", id: "faux-1" });
	});
});
