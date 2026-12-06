// The app's own model runtime, for what no session owns: the providers table and its statuses, the models
// of signed-in providers, sign-in and sign-out, and the `models` stream the settings page and the model
// controls follow. Sessions have their own runtimes; after a change here the session host syncs them.
import { join } from "node:path";
import { type Api, getSupportedThinkingLevels, type Model } from "@diffra-ai/ai";
import { ModelRuntime } from "@diffra-ai/cli";
import type {
	CatalogRefresh,
	CustomApi,
	CustomModelEntry,
	ModelSummary,
	ModelsSnapshot,
	ProviderStatus,
	ProviderSummary,
	SignInOutcome,
} from "../shared/models.ts";
import {
	type CustomProviderEntry,
	fetchEndpointModels,
	readCustomProviders,
	removeCustomModel,
	removeCustomProvider,
	saveCustomModel,
	saveCustomProvider,
	storeApiKey,
} from "./custom-providers.ts";
import type { ModelSettings } from "./model-settings.ts";
import { Stream } from "./streams.ts";

export interface ModelCatalogOptions {
	agentDir: string;
	settings: ModelSettings;
	/** Registers extra providers in a model runtime; the end-to-end entry adds its fake providers. */
	registerProviders?: (runtime: ModelRuntime) => void;
}

// How long a catalog refresh, a sign-out or the first availability check may take.
const MODEL_TIMEOUT_MS = 15_000;
// Anthropic's subscription sign-in draws from extra usage, billed per token, when a tool other than Claude
// uses it; the SDK names the setting that turns the warning off after it (warnings.anthropicExtraUsage).
const EXTRA_USAGE_PROVIDER = "anthropic";

/** Providers, models and defaults as the app sees them, with the stream that publishes them. */
export class ModelCatalog {
	readonly runtime: ModelRuntime;
	readonly settings: ModelSettings;
	readonly stream: Stream<"models">;
	readonly modelsPath: string;
	private current: ModelsSnapshot;

	private constructor(runtime: ModelRuntime, settings: ModelSettings, modelsPath: string) {
		this.runtime = runtime;
		this.settings = settings;
		this.modelsPath = modelsPath;
		this.current = this.build();
		this.stream = new Stream("models", null, () => this.current);
	}

	/** Loads the providers, cached catalogs and credentials without going to the network. */
	static async create(options: ModelCatalogOptions): Promise<ModelCatalog> {
		const modelsPath = join(options.agentDir, "models.json");
		const runtime = await ModelRuntime.create({
			authPath: join(options.agentDir, "auth.json"),
			modelsPath,
			signal: AbortSignal.timeout(MODEL_TIMEOUT_MS),
		});
		if (options.registerProviders) {
			options.registerProviders(runtime);
			await runtime.refresh({ allowNetwork: false });
		}
		await options.settings.reload();
		return new ModelCatalog(runtime, options.settings, modelsPath);
	}

	/** Builds the snapshot again from the runtime, models.json and the settings file, and publishes it. */
	async update(): Promise<void> {
		await this.settings.reload();
		this.current = this.build();
		this.stream.publish(this.current);
	}

	/** Reads models.json and the stored credentials again. */
	async reload(): Promise<void> {
		await this.runtime.refresh({ allowNetwork: false });
		await this.update();
	}

	/** The models of signed-in providers. */
	models(): ModelSummary[] {
		return this.runtime.getAvailableSnapshot().map((model) => describeModel(model, this.runtime));
	}

	/**
	 * The model for a request no session owns: the default model, or for `fast` the `fastModel` setting when it names
	 * a known model (`provider/id` or an id alone), else the default; the first signed-in model without a default.
	 */
	modelFor(kind: "default" | "fast"): Model<Api> | undefined {
		const available = this.runtime.getAvailableSnapshot();
		const reference = kind === "fast" ? this.settings.fastModel() : null;
		if (reference !== null) {
			const slash = reference.indexOf("/");
			const exact =
				slash > 0 ? this.runtime.getModel(reference.slice(0, slash), reference.slice(slash + 1)) : undefined;
			if (exact) return exact;
			const byId = available.filter((model) => model.id === reference);
			if (byId.length === 1) return byId[0];
		}
		const fallback = this.settings.defaults().model;
		return (fallback && this.runtime.getModel(fallback.provider, fallback.id)) ?? available[0];
	}

	/** Removes the provider's stored sign-in or key; environment variables and models.json stay. */
	async signOut(providerId: string): Promise<void> {
		await this.runtime.logout(providerId, { signal: AbortSignal.timeout(MODEL_TIMEOUT_MS) });
	}

	/** Refreshes one provider's catalog after it was signed in to. */
	refreshProvider(providerId: string): Promise<CatalogRefresh> {
		return refreshCatalogs(this.runtime, [providerId]);
	}

	/**
	 * Adds or changes a models.json provider and stores its key. A new entry may not take the name of a
	 * provider that comes from elsewhere (built in, or registered by the app).
	 */
	async saveCustom(entry: CustomProviderEntry, apiKey: string | null): Promise<void> {
		const custom = readCustomProviders(this.modelsPath, () => false);
		const listed = custom.kind === "ok" && custom.providers.some(({ id }) => id === entry.id);
		if (!listed && this.runtime.getProvider(entry.id)) throw new Error(`${entry.id} is already a provider.`);
		saveCustomProvider(this.modelsPath, entry);
		await this.runtime.refresh({ allowNetwork: false });
		if (apiKey) await storeApiKey(this.runtime, entry.id, apiKey);
	}

	/** Adds a model to a models.json provider or changes one, and reads the file again. */
	async saveCustomModel(providerId: string, originalId: string | null, model: CustomModelEntry): Promise<void> {
		saveCustomModel(this.modelsPath, providerId, originalId, model);
		await this.runtime.refresh({ allowNetwork: false });
	}

	/** Removes a model from a models.json provider, and reads the file again. */
	async removeCustomModel(providerId: string, modelId: string): Promise<void> {
		removeCustomModel(this.modelsPath, providerId, modelId);
		await this.runtime.refresh({ allowNetwork: false });
	}

	/** Removes a models.json provider and the key Diffra stored for it. */
	async removeCustom(id: string): Promise<void> {
		if (this.runtime.getProviderAuthStatus(id).source === "stored") await this.signOut(id);
		removeCustomProvider(this.modelsPath, id);
		await this.runtime.refresh({ allowNetwork: false });
	}

	/** The models an endpoint lists; without a key, with the stored key of provider `id`. */
	async fetchModels(id: string | null, api: CustomApi, baseUrl: string, apiKey: string | null): Promise<string[]> {
		const key = apiKey ?? (id ? (await this.runtime.getAuth(id))?.auth.apiKey : undefined);
		return fetchEndpointModels(api, baseUrl, key);
	}

	/** What the success screen of a sign-in says. */
	outcome(providerId: string, catalog: CatalogRefresh): SignInOutcome {
		const { model } = this.current.defaults;
		const usable =
			model !== null && this.current.models.some((m) => m.provider === model.provider && m.id === model.id);
		return {
			catalog,
			extraUsage: this.current.providers.some((provider) => provider.id === providerId && provider.extraUsage),
			needsDefault: !usable,
		};
	}

	private build(): ModelsSnapshot {
		const warn = this.settings.extraUsageWarning();
		const providers = this.runtime
			.getProviders()
			.map((provider): ProviderSummary => {
				const { oauth, apiKey } = provider.auth;
				const subscription = this.runtime.isUsingSubscription(provider.id);
				return {
					id: provider.id,
					name: provider.name,
					account: oauth ? { name: oauth.name, subscription: oauth.isSubscription === true } : null,
					apiKey: apiKey ? { kind: apiKey.login ? "login" : "ambient", name: apiKey.name } : null,
					status: this.status(provider.id),
					extraUsage: warn && subscription && provider.id === EXTRA_USAGE_PROVIDER,
				};
			})
			.sort((a, b) => a.name.localeCompare(b.name));
		return {
			providers,
			models: this.models(),
			defaults: this.settings.defaults(),
			custom: readCustomProviders(this.modelsPath, (id) => this.runtime.getProviderAuthStatus(id).configured),
			error: this.runtime.getError() ?? null,
		};
	}

	private status(providerId: string): ProviderStatus {
		const status = this.runtime.getProviderAuthStatus(providerId);
		if (!status.configured) return { kind: "none" };
		switch (status.source) {
			case "stored":
			case "runtime":
				return this.runtime.isUsingOAuth(providerId)
					? { kind: "signed-in", subscription: this.runtime.isUsingSubscription(providerId) }
					: { kind: "stored-key" };
			case "environment":
				return { kind: "environment", label: status.label ?? null };
			default:
				return { kind: "models-json" };
		}
	}
}

/** A model as the model menu lists it; the runtime names its provider. */
export function describeModel(model: Model<Api>, runtime: ModelRuntime): ModelSummary {
	const { input, output } = model.cost;
	return {
		provider: model.provider,
		providerName: runtime.getProvider(model.provider)?.name ?? model.provider,
		id: model.id,
		name: model.name,
		contextWindow: model.contextWindow,
		price: input === 0 && output === 0 ? null : { input, output },
		thinkingLevels: getSupportedThinkingLevels(model),
		image: model.input.includes("image"),
	};
}

/**
 * Refreshes model catalogs over the network, all of them or the given providers', within the timeout.
 * Providers that fail keep their cached models.
 */
export async function refreshCatalogs(runtime: ModelRuntime, providers?: string[]): Promise<CatalogRefresh> {
	const result = await runtime.refresh({ providers, signal: AbortSignal.timeout(MODEL_TIMEOUT_MS) });
	if (result.aborted) return { kind: "timed-out" };
	if (result.errors.size > 0) return { kind: "failed", providers: [...result.errors.keys()] };
	return { kind: "done" };
}
