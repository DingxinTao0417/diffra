// Custom providers: the provider entries of ~/.diffra/agent/models.json as the settings page lists and edits
// them, the model list of an OpenAI- or Anthropic-compatible endpoint, and the provider's key, which goes to
// auth.json through the SDK's own API-key sign-in. Diffra rewrites models.json only while it is plain JSON,
// so it never drops comments a person wrote; the SDK reads the file again after each change.
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { ModelRuntime } from "@diffra-ai/cli";
import { type Static, Type } from "typebox";
import { Compile } from "typebox/compile";
import {
	type CustomApi,
	type CustomModel,
	type CustomModelCost,
	type CustomModelEntry,
	type CustomProvider,
	type CustomProviders,
	THINKING_LEVELS,
} from "../shared/models.ts";

/** A provider entry to save. Null models keep the entry's model list. */
export interface CustomProviderEntry {
	id: string;
	api: CustomApi;
	baseUrl: string;
	models: string[] | null;
}

// Only the fields Diffra reads or writes; the SDK validates the whole file and keeps every other field.
const ModelCost = Type.Object({
	input: Type.Optional(Type.Number()),
	output: Type.Optional(Type.Number()),
	cacheRead: Type.Optional(Type.Number()),
	cacheWrite: Type.Optional(Type.Number()),
});
const ModelEntry = Type.Object({
	id: Type.String(),
	name: Type.Optional(Type.String()),
	contextWindow: Type.Optional(Type.Number()),
	maxTokens: Type.Optional(Type.Number()),
	reasoning: Type.Optional(Type.Boolean()),
	thinkingLevelMap: Type.Optional(Type.Record(Type.String(), Type.Union([Type.String(), Type.Null()]))),
	input: Type.Optional(Type.Array(Type.Union([Type.Literal("text"), Type.Literal("image")]))),
	cost: Type.Optional(ModelCost),
});
/** A model entry of the file: the fields above, and every other one it holds, which Diffra keeps as it is. */
type ModelRow = Static<typeof ModelEntry> & Record<string, unknown>;
const ProviderEntry = Type.Object({
	api: Type.Optional(Type.String()),
	baseUrl: Type.Optional(Type.String()),
	models: Type.Optional(Type.Array(ModelEntry)),
});
const ModelsFile = Type.Object({ providers: Type.Record(Type.String(), ProviderEntry) });
const validateModelsFile = Compile(ModelsFile);
type ModelsFileData = Static<typeof ModelsFile>;

/** The entries of models.json; `hasKey` says whether a provider has a key from any source. */
export function readCustomProviders(path: string, hasKey: (id: string) => boolean): CustomProviders {
	const file = readModelsFile(path);
	if (file.kind === "unreadable") return file;
	const providers = Object.entries(file.data.providers).map(
		([id, entry]): CustomProvider => ({
			id,
			api: entry.api ?? null,
			baseUrl: entry.baseUrl ?? null,
			models: (entry.models ?? []).map(modelOf),
			hasKey: hasKey(id),
			problems: entry.baseUrl !== undefined && !isWebUrl(entry.baseUrl) ? ["bad-base-url"] : [],
		}),
	);
	return { kind: "ok", providers };
}

/** Adds the entry or changes its API, base URL and models; every other field of the entry stays. */
export function saveCustomProvider(path: string, entry: CustomProviderEntry): void {
	if (!isWebUrl(entry.baseUrl)) throw new Error(`${entry.baseUrl} is not an http or https URL.`);
	const data = editableFile(path);
	// The entry keeps the fields the schema above does not name, such as headers and modelOverrides.
	const existing = data.providers[entry.id] ?? {};
	// Models the endpoint still lists keep what was written for them (names, prices, limits).
	const models = entry.models
		? entry.models.map((id) => existing.models?.find((model) => model.id === id) ?? { id })
		: existing.models;
	data.providers[entry.id] = { ...existing, api: entry.api, baseUrl: entry.baseUrl, ...(models ? { models } : {}) };
	writeModelsFile(path, data);
}

/** Removes the entry. */
export function removeCustomProvider(path: string, id: string): void {
	const data = editableFile(path);
	if (!(id in data.providers)) throw new Error(`models.json has no provider ${id}.`);
	delete data.providers[id];
	writeModelsFile(path, data);
}

/**
 * Adds a model to a provider or changes one: the entry named `originalId` (null adds), with the fields the dialog
 * edits written and its other fields kept as they are.
 */
export function saveCustomModel(
	path: string,
	providerId: string,
	originalId: string | null,
	model: CustomModelEntry,
): void {
	for (const [field, value] of [
		["contextWindow", model.contextWindow],
		["maxTokens", model.maxTokens],
	] as const) {
		if (value !== null && (!Number.isInteger(value) || value < 1)) {
			throw new Error(`${field} must be a positive whole number.`);
		}
	}
	if (model.cost && Object.values(model.cost).some((value) => !Number.isFinite(value) || value < 0)) {
		throw new Error("Prices must be numbers of at least 0.");
	}
	const data = editableFile(path);
	const provider = data.providers[providerId];
	if (!provider) throw new Error(`models.json has no provider ${providerId}.`);
	// The entries keep the fields this file does not name, such as headers or compat.
	const models = (provider.models ?? []) as ModelRow[];
	const index = originalId === null ? -1 : models.findIndex((entry) => entry.id === originalId);
	if (originalId !== null && index < 0) throw new Error(`${providerId} has no model ${originalId}.`);
	if (models.some((entry, at) => at !== index && entry.id === model.id)) {
		throw new Error(`${providerId} already has a model ${model.id}.`);
	}
	const row = index < 0 ? ({} as ModelRow) : (models[index] as ModelRow);
	const next: ModelRow = { ...row, id: model.id };
	setField(next, "name", model.name?.trim() || null);
	setField(next, "contextWindow", model.contextWindow);
	setField(next, "maxTokens", model.maxTokens);
	setField(next, "reasoning", model.reasoning ? true : null);
	setField(next, "input", model.image ? ["text", "image"] : null);
	setField(next, "cost", model.cost);
	// The levels stay as they were while the model does not think, so turning thinking back on finds them again.
	if (model.reasoning) setField(next, "thinkingLevelMap", levelMap(row.thinkingLevelMap, model.thinkingLevels));
	if (index < 0) models.push(next);
	else models[index] = next;
	provider.models = models;
	writeModelsFile(path, data);
}

/** Removes a model from a provider; the provider itself stays, also when that was its last model. */
export function removeCustomModel(path: string, providerId: string, modelId: string): void {
	const data = editableFile(path);
	const provider = data.providers[providerId];
	if (!provider) throw new Error(`models.json has no provider ${providerId}.`);
	const models = provider.models ?? [];
	const kept = models.filter((entry) => entry.id !== modelId);
	if (kept.length === models.length) throw new Error(`${providerId} has no model ${modelId}.`);
	provider.models = kept;
	writeModelsFile(path, data);
}

/** Stores the provider's key in auth.json, as the CLI's API-key sign-in does. */
export async function storeApiKey(runtime: ModelRuntime, providerId: string, apiKey: string): Promise<void> {
	await runtime.login(providerId, "api_key", {
		signal: AbortSignal.timeout(15_000),
		// The sign-in of a models.json provider asks for one secret: the key.
		prompt: async (prompt) => {
			if (prompt.type !== "secret") throw new Error(`${providerId} asked for more than a key: ${prompt.message}`);
			return apiKey;
		},
		notify: () => {},
	});
}

// Both APIs answer GET <models URL> with { data: [{ id }, ...] }.
const ModelList = Type.Object({ data: Type.Array(Type.Object({ id: Type.String({ minLength: 1 }) })) });
const validateModelList = Compile(ModelList);

/** The model ids an endpoint lists. */
export async function fetchEndpointModels(
	api: CustomApi,
	baseUrl: string,
	apiKey: string | undefined,
): Promise<string[]> {
	if (!isWebUrl(baseUrl)) throw new Error(`${baseUrl} is not an http or https URL.`);
	const base = baseUrl.replace(/\/+$/, "");
	// OpenAI-compatible base URLs end in the API version (…/v1); the Anthropic SDK adds /v1 itself.
	const url = api === "anthropic-messages" ? `${base}/v1/models` : `${base}/models`;
	const headers: Record<string, string> =
		api === "anthropic-messages"
			? { "anthropic-version": "2023-06-01", ...(apiKey ? { "x-api-key": apiKey } : {}) }
			: apiKey
				? { authorization: `Bearer ${apiKey}` }
				: {};
	const response = await fetch(url, { headers, signal: AbortSignal.timeout(15_000) });
	if (!response.ok) throw new Error(`${url} answered ${response.status} ${response.statusText}`.trim());
	let body: unknown;
	try {
		body = await response.json();
	} catch {
		throw new Error(`${url} did not answer with JSON.`);
	}
	// Trust boundary: a network response.
	if (!validateModelList.Check(body)) throw new Error(`${url} did not answer with a model list.`);
	return body.data.map((model) => model.id);
}

type ModelsFileRead = { kind: "ok"; data: ModelsFileData } | { kind: "unreadable"; message: string };

// Trust boundary: a file people edit by hand; a missing file has no providers.
function readModelsFile(path: string): ModelsFileRead {
	if (!existsSync(path)) return { kind: "ok", data: { providers: {} } };
	let parsed: unknown;
	try {
		parsed = JSON.parse(readFileSync(path, "utf8").replace(/^﻿/, ""));
	} catch (error) {
		return { kind: "unreadable", message: error instanceof Error ? error.message : String(error) };
	}
	if (!validateModelsFile.Check(parsed)) return { kind: "unreadable", message: `${path} has no "providers" object.` };
	return { kind: "ok", data: parsed };
}

function editableFile(path: string): ModelsFileData {
	const file = readModelsFile(path);
	if (file.kind === "unreadable") throw new Error(`Diffra edits models.json only as plain JSON: ${file.message}`);
	return file.data;
}

// Written to a temp file and renamed into place, keeping the file's permissions: it may hold keys.
function writeModelsFile(path: string, data: ModelsFileData): void {
	mkdirSync(dirname(path), { recursive: true });
	const temp = `${path}.tmp`;
	const mode = existsSync(path) ? statSync(path).mode & 0o777 : 0o600;
	writeFileSync(temp, `${JSON.stringify(data, null, 2)}\n`, { mode });
	renameSync(temp, path);
}

function isWebUrl(value: string): boolean {
	try {
		const { protocol } = new URL(value);
		return protocol === "http:" || protocol === "https:";
	} catch {
		return false;
	}
}

// A model entry as the settings page and the model menu show it.
function modelOf(entry: ModelRow): CustomModel {
	const reasoning = entry.reasoning === true;
	const map = entry.thinkingLevelMap ?? {};
	const levels = reasoning
		? THINKING_LEVELS.filter((level) => {
				const mapped = map[level];
				// As the SDK works them out: null marks a level unsupported, and xhigh and max are unsupported until mapped.
				if (mapped === null) return false;
				if (level === "xhigh" || level === "max") return mapped !== undefined;
				return true;
			})
		: ["off" as const];
	return {
		id: entry.id,
		name: entry.name ?? null,
		contextWindow: entry.contextWindow ?? null,
		maxTokens: entry.maxTokens ?? null,
		reasoning,
		thinkingLevels: [...levels],
		image: entry.input?.includes("image") ?? false,
		cost: costOf(entry.cost),
	};
}

// The four rates, or nothing: the SDK wants all of them when a cost is written.
function costOf(cost: Static<typeof ModelCost> | undefined): CustomModelCost | null {
	if (!cost) return null;
	const { input, output, cacheRead, cacheWrite } = cost;
	if (input === undefined || output === undefined || cacheRead === undefined || cacheWrite === undefined) return null;
	return { input, output, cacheRead, cacheWrite };
}

// Writes the field, or takes it out of the entry when there is nothing to say.
function setField(row: ModelRow, field: string, value: unknown): void {
	if (value === null || value === undefined) delete row[field];
	else row[field] = value;
}

/**
 * The levels the dialog picked as models.json says them: a level left out is null, and xhigh and max need a value of
 * their own. Unmapped levels use the provider's default, so an entry with every level through high keeps no map.
 */
function levelMap(existing: unknown, levels: readonly string[]): Record<string, string | null> | null {
	const map: Record<string, string | null> = {};
	if (typeof existing === "object" && existing !== null) {
		for (const [key, value] of Object.entries(existing)) {
			if (typeof value === "string" || value === null) map[key] = value;
		}
	}
	for (const level of THINKING_LEVELS) {
		if (!levels.includes(level)) map[level] = null;
		else if (level === "xhigh" || level === "max") map[level] = typeof map[level] === "string" ? map[level] : level;
		else if (map[level] === null) delete map[level];
	}
	return Object.keys(map).length === 0 ? null : map;
}
