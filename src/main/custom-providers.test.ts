import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	fetchEndpointModels,
	readCustomProviders,
	removeCustomProvider,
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
						models: [{ id: "a" }, { id: "b" }],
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
					models: 2,
					hasKey: true,
					problems: [],
				},
				{
					id: "ollama",
					api: "openai-completions",
					baseUrl: "localhost:11434",
					models: 0,
					hasKey: false,
					problems: ["bad-base-url"],
				},
				{
					id: "anthropic",
					api: null,
					baseUrl: "https://proxy.example.com",
					models: 0,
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
