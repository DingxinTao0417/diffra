import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	fetchEndpointModels,
	readCustomProviders,
	removeCustomModel,
	removeCustomProvider,
	saveCustomModel,
	saveCustomProvider,
} from "./custom-providers.ts";

let root: string;
let path: string;

beforeEach(() => {
	root = mkdtempSync(join(tmpdir(), "diffra-custom-"));
	path = join(root, "models.json");
});

afterEach(() => {
	vi.unstubAllGlobals();
	rmSync(root, { recursive: true, force: true });
});

const noKey = () => false;
const read = () => JSON.parse(readFileSync(path, "utf8"));

describe("readCustomProviders", () => {
	it("lists the entries of models.json with what is wrong with them", () => {
		writeFileSync(
			path,
			JSON.stringify({
				providers: {
					"my-gateway": {
						api: "openai-completions",
						baseUrl: "https://llm.internal.example/v1",
						models: [
							{ id: "a", name: "A", contextWindow: 128000, reasoning: true, input: ["text", "image"] },
							{ id: "b" },
						],
					},
					ollama: { api: "openai-completions", baseUrl: "localhost:11434" },
					anthropic: { baseUrl: "https://proxy.example.com" },
				},
			}),
		);
		expect(readCustomProviders(path, (id) => id === "my-gateway")).toEqual({
			kind: "ok",
			providers: [
				{
					id: "my-gateway",
					api: "openai-completions",
					baseUrl: "https://llm.internal.example/v1",
					models: [
						{
							id: "a",
							name: "A",
							contextWindow: 128000,
							maxTokens: null,
							reasoning: true,
							thinkingLevels: ["off", "minimal", "low", "medium", "high"],
							image: true,
							cost: null,
						},
						{
							id: "b",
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
				{
					id: "ollama",
					api: "openai-completions",
					baseUrl: "localhost:11434",
					models: [],
					hasKey: false,
					problems: ["bad-base-url"],
				},
				{
					id: "anthropic",
					api: null,
					baseUrl: "https://proxy.example.com",
					models: [],
					hasKey: false,
					problems: [],
				},
			],
		});
	});

	it("has no providers without the file, and does not read a file with comments", () => {
		expect(readCustomProviders(path, noKey)).toEqual({ kind: "ok", providers: [] });
		writeFileSync(path, '{\n  // mine\n  "providers": {}\n}');
		expect(readCustomProviders(path, noKey)).toMatchObject({ kind: "unreadable" });
		writeFileSync(path, JSON.stringify({ models: [] }));
		expect(readCustomProviders(path, noKey)).toMatchObject({ kind: "unreadable" });
	});
});

describe("saveCustomProvider and removeCustomProvider", () => {
	it("adds an entry and creates the file", () => {
		saveCustomProvider(path, {
			id: "my-gateway",
			api: "anthropic-messages",
			baseUrl: "https://llm.example",
			models: ["m1", "m2"],
		});
		expect(read()).toEqual({
			providers: {
				"my-gateway": {
					api: "anthropic-messages",
					baseUrl: "https://llm.example",
					models: [{ id: "m1" }, { id: "m2" }],
				},
			},
		});
	});

	it("changes an entry and keeps every field it does not edit", () => {
		writeFileSync(
			path,
			JSON.stringify({
				$schema: "https://pi.dev/schemas/models.schema.json",
				providers: {
					gw: {
						api: "openai-completions",
						baseUrl: "https://old.example/v1",
						headers: { "x-team": "a" },
						models: [{ id: "kept", name: "Kept", contextWindow: 64000 }, { id: "gone" }],
					},
					other: { baseUrl: "https://other.example" },
				},
			}),
		);
		saveCustomProvider(path, {
			id: "gw",
			api: "openai-completions",
			baseUrl: "https://new.example/v1",
			models: ["kept", "new"],
		});
		expect(read()).toEqual({
			$schema: "https://pi.dev/schemas/models.schema.json",
			providers: {
				gw: {
					api: "openai-completions",
					baseUrl: "https://new.example/v1",
					headers: { "x-team": "a" },
					models: [{ id: "kept", name: "Kept", contextWindow: 64000 }, { id: "new" }],
				},
				other: { baseUrl: "https://other.example" },
			},
		});
		// Without fetched models the list stays.
		saveCustomProvider(path, {
			id: "gw",
			api: "openai-completions",
			baseUrl: "https://new.example/v1",
			models: null,
		});
		expect(read().providers.gw.models).toHaveLength(2);
		removeCustomProvider(path, "gw");
		expect(read()).toEqual({
			$schema: "https://pi.dev/schemas/models.schema.json",
			providers: { other: { baseUrl: "https://other.example" } },
		});
	});

	it("refuses a base URL that is not http or https, a missing entry, and a file it cannot read as JSON", () => {
		expect(() =>
			saveCustomProvider(path, { id: "x", api: "openai-completions", baseUrl: "file:///etc", models: null }),
		).toThrow("not an http or https URL");
		expect(() => removeCustomProvider(path, "x")).toThrow("no provider x");
		writeFileSync(path, '{ // mine\n "providers": {} }');
		expect(() =>
			saveCustomProvider(path, { id: "x", api: "openai-completions", baseUrl: "https://x.example", models: null }),
		).toThrow("plain JSON");
		expect(readFileSync(path, "utf8")).toBe('{ // mine\n "providers": {} }');
	});
});

describe("fetchEndpointModels", () => {
	function answer(body: unknown, status = 200) {
		const fetch = vi.fn(async (_url: string, _init: RequestInit) => new Response(JSON.stringify(body), { status }));
		vi.stubGlobal("fetch", fetch);
		return fetch;
	}

	it("lists an OpenAI-compatible endpoint's models with the key as a bearer token", async () => {
		const fetch = answer({ object: "list", data: [{ id: "qwen3-coder" }, { id: "llama-4" }] });
		expect(await fetchEndpointModels("openai-completions", "https://llm.example/v1/", "sk-1")).toEqual([
			"qwen3-coder",
			"llama-4",
		]);
		expect(fetch.mock.calls[0]?.[0]).toBe("https://llm.example/v1/models");
		expect(fetch.mock.calls[0]?.[1].headers).toEqual({ authorization: "Bearer sk-1" });
	});

	it("asks an Anthropic-compatible endpoint under /v1 with its headers", async () => {
		const fetch = answer({ data: [{ id: "claude-x" }], has_more: false });
		expect(await fetchEndpointModels("anthropic-messages", "https://gw.example", "k")).toEqual(["claude-x"]);
		expect(fetch.mock.calls[0]?.[0]).toBe("https://gw.example/v1/models");
		expect(fetch.mock.calls[0]?.[1].headers).toEqual({ "anthropic-version": "2023-06-01", "x-api-key": "k" });
	});

	it("reports an error status and an answer that is not a model list", async () => {
		answer({ error: "nope" }, 401);
		await expect(fetchEndpointModels("openai-completions", "https://llm.example/v1", undefined)).rejects.toThrow(
			"answered 401",
		);
		answer({ models: ["a"] });
		await expect(fetchEndpointModels("openai-completions", "https://llm.example/v1", undefined)).rejects.toThrow(
			"did not answer with a model list",
		);
	});
});

describe("saveCustomModel and removeCustomModel", () => {
	const entry = {
		id: "qwen3-coder",
		name: "Qwen 3 Coder",
		contextWindow: 262144,
		maxTokens: 32768,
		reasoning: true,
		thinkingLevels: ["off", "low", "high"] as ["off", "low", "high"],
		image: true,
		cost: { input: 0.3, output: 1.2, cacheRead: 0.03, cacheWrite: 0.3 },
	};
	const file = (models: unknown[]) => ({
		$schema: "https://pi.dev/schemas/models.schema.json",
		providers: {
			gw: { api: "openai-completions", baseUrl: "https://llm.example/v1", headers: { "x-team": "a" }, models },
			other: { baseUrl: "https://other.example", models: [{ id: "kept" }] },
		},
	});

	it("edits the one entry it was given, keeping the rest of the file as it was", () => {
		writeFileSync(
			path,
			JSON.stringify(
				file([
					{ id: "kept", name: "Kept", contextWindow: 64000, compat: { requiresThinkingAsText: true } },
					{ id: "qwen3-coder", name: "Old name", maxTokens: 8192, headers: { "x-model": "b" } },
					{ id: "last" },
				]),
			),
		);
		saveCustomModel(path, "gw", "qwen3-coder", {
			...entry,
			thinkingLevels: ["off", "low", "medium", "high", "xhigh"],
		});
		const data = read();
		expect(data).toEqual(
			file([
				{ id: "kept", name: "Kept", contextWindow: 64000, compat: { requiresThinkingAsText: true } },
				{
					id: "qwen3-coder",
					name: "Qwen 3 Coder",
					maxTokens: 32768,
					headers: { "x-model": "b" },
					contextWindow: 262144,
					reasoning: true,
					input: ["text", "image"],
					cost: { input: 0.3, output: 1.2, cacheRead: 0.03, cacheWrite: 0.3 },
					thinkingLevelMap: { minimal: null, xhigh: "xhigh", max: null },
				},
				{ id: "last" },
			]),
		);
		// The provider's own fields are left alone as well.
		expect(data.providers.gw.headers).toEqual({ "x-team": "a" });
		expect(data.providers.other).toEqual({ baseUrl: "https://other.example", models: [{ id: "kept" }] });
	});

	it("adds a model at the end, renames one in place, and writes the levels as nulls", () => {
		writeFileSync(path, JSON.stringify(file([{ id: "a" }, { id: "b" }])));
		saveCustomModel(path, "gw", null, { ...entry, id: "c", name: null, cost: null, reasoning: false, image: false });
		saveCustomModel(path, "gw", "a", { ...entry, id: "renamed", image: false, thinkingLevels: ["off", "high"] });
		const models = read().providers.gw.models;
		expect(models.map((model: { id: string }) => model.id)).toEqual(["renamed", "b", "c"]);
		expect(models[0]).toEqual({
			id: "renamed",
			name: "Qwen 3 Coder",
			contextWindow: 262144,
			maxTokens: 32768,
			reasoning: true,
			cost: { input: 0.3, output: 1.2, cacheRead: 0.03, cacheWrite: 0.3 },
			thinkingLevelMap: {
				minimal: null,
				low: null,
				medium: null,
				xhigh: null,
				max: null,
			},
		});
		// A model that does not think keeps no level map, and no price stays out of the file.
		expect(models[2]).toEqual({ id: "c", contextWindow: 262144, maxTokens: 32768 });
	});

	it("keeps a model's levels while it does not think, and gives them back when it does", () => {
		writeFileSync(path, JSON.stringify(file([{ id: "a", reasoning: true, thinkingLevelMap: { minimal: null } }])));
		saveCustomModel(path, "gw", "a", { ...entry, id: "a", reasoning: false, image: false, cost: null });
		expect(read().providers.gw.models[0]).toEqual({
			id: "a",
			name: "Qwen 3 Coder",
			contextWindow: 262144,
			maxTokens: 32768,
			thinkingLevelMap: { minimal: null },
		});
		saveCustomModel(path, "gw", "a", { ...entry, id: "a", thinkingLevels: ["off", "medium"] });
		expect(read().providers.gw.models[0].thinkingLevelMap).toEqual({
			minimal: null,
			low: null,
			high: null,
			xhigh: null,
			max: null,
		});
	});

	it("refuses numbers that are not positive whole ones, a duplicate id, and a provider it does not have", () => {
		writeFileSync(path, JSON.stringify(file([{ id: "a" }])));
		expect(() => saveCustomModel(path, "gw", null, { ...entry, id: "b", contextWindow: 0 })).toThrow("contextWindow");
		expect(() => saveCustomModel(path, "gw", null, { ...entry, id: "b", maxTokens: 1.5 })).toThrow("maxTokens");
		expect(() => saveCustomModel(path, "gw", null, { ...entry, id: "a" })).toThrow("already has a model a");
		expect(() => saveCustomModel(path, "gw", "missing", entry)).toThrow("no model missing");
		expect(() => saveCustomModel(path, "nope", null, entry)).toThrow("no provider nope");
		expect(() => removeCustomModel(path, "gw", "missing")).toThrow("no model missing");
		expect(read().providers.gw.models).toEqual([{ id: "a" }]);
	});

	it("removes one model and refuses a file it cannot edit as plain JSON", () => {
		writeFileSync(path, JSON.stringify(file([{ id: "a" }, { id: "b" }])));
		removeCustomModel(path, "gw", "a");
		expect(read().providers.gw.models).toEqual([{ id: "b" }]);
		writeFileSync(path, '{ // mine\n "providers": {} }');
		expect(() => saveCustomModel(path, "gw", null, entry)).toThrow("plain JSON");
		expect(() => removeCustomModel(path, "gw", "b")).toThrow("plain JSON");
		expect(readFileSync(path, "utf8")).toBe('{ // mine\n "providers": {} }');
	});
});

describe("model entries as the settings page reads them", () => {
	it("works out the levels the SDK supports, the image input and the price", () => {
		writeFileSync(
			path,
			JSON.stringify({
				providers: {
					gw: {
						models: [
							{ id: "plain" },
							{
								id: "partial-cost",
								cost: { input: 1 },
							},
							{
								id: "levels",
								reasoning: true,
								thinkingLevelMap: { off: null, minimal: null, high: null, xhigh: "xhigh" },
								input: ["image"],
							},
						],
					},
				},
			}),
		);
		const providers = readCustomProviders(path, noKey);
		expect(providers).toMatchObject({
			kind: "ok",
			providers: [
				{
					models: [
						{
							id: "plain",
							reasoning: false,
							thinkingLevels: ["off"],
							image: false,
							cost: null,
							name: null,
							contextWindow: null,
						},
						{ id: "partial-cost", cost: null },
						{
							id: "levels",
							reasoning: true,
							thinkingLevels: ["low", "medium", "xhigh"],
							image: true,
						},
					],
				},
			],
		});
	});
});
