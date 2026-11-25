// Models, providers and sign-in as windows see them: the model menu's rows, the providers table, the
// model defaults, custom providers from models.json, and the state of one sign-in that main runs.

/** Thinking levels, from none to the most; a model supports a subset. */
export const THINKING_LEVELS = ["off", "minimal", "low", "medium", "high", "xhigh", "max"] as const;
export type ThinkingLevel = (typeof THINKING_LEVELS)[number];

/** When prompt caches are kept warm: never, while a run goes on, or also between runs. */
export type CacheWarming = "off" | "streaming" | "idle";

/** The two APIs a custom provider can speak. */
export const CUSTOM_APIS = ["openai-completions", "anthropic-messages"] as const;
export type CustomApi = (typeof CUSTOM_APIS)[number];

/** A model by its provider and id. */
export interface ModelRef {
	provider: string;
	id: string;
}

/** A chat model as the model menu lists it. */
export interface ModelSummary {
	provider: string;
	providerName: string;
	id: string;
	name: string;
	/** In tokens. */
	contextWindow: number;
	/** USD per million tokens; null when the catalog has no price. */
	price: { input: number; output: number } | null;
	/** The levels the model supports; only "off" when it does not think. */
	thinkingLevels: ThinkingLevel[];
	/** Whether it reads images. */
	image: boolean;
}

/** Where a provider's credentials come from, as the SDK reports it. */
export type ProviderStatus =
	| { kind: "none" }
	| { kind: "signed-in"; subscription: boolean }
	| { kind: "stored-key" }
	/** An environment variable or ambient credentials such as an AWS profile; the label names them. */
	| { kind: "environment"; label: string | null }
	| { kind: "models-json" };

/** A provider and the ways to sign in to it. */
export interface ProviderSummary {
	id: string;
	name: string;
	/** Sign-in with an account, such as "Anthropic (Claude Pro/Max)"; `subscription` when a plan backs it. */
	account: { name: string; subscription: boolean } | null;
	/** An API key the user enters ("login"), or credentials only the environment provides ("ambient"). */
	apiKey: { kind: "login"; name: string } | { kind: "ambient"; name: string } | null;
	status: ProviderStatus;
	/** A subscription sign-in whose use by other tools is billed per token as extra usage (Anthropic). */
	extraUsage: boolean;
}

export interface ModelDefaults {
	/** The model new sessions start with; null lets the SDK choose. */
	model: ModelRef | null;
	thinking: ThinkingLevel | null;
	/** Thinking level per model, by "provider/id". */
	modelThinking: Record<string, ThinkingLevel>;
	cacheWarming: CacheWarming;
}

/** What a models.json model entry says about itself; null where the entry leaves a field out. */
export interface CustomModel {
	id: string;
	/** Display name; null when the entry has none. */
	name: string | null;
	/** Tokens; null when the entry leaves the SDK's default. */
	contextWindow: number | null;
	maxTokens: number | null;
	reasoning: boolean;
	/** The thinking levels the model supports, worked out as the SDK works them out; ["off"] when it does not think. */
	thinkingLevels: ThinkingLevel[];
	/** Whether it reads images. */
	image: boolean;
	/** USD per million tokens; null when the entry sets no price. */
	cost: CustomModelCost | null;
}

/** What a model costs per million tokens, as models.json writes it. */
export interface CustomModelCost {
	input: number;
	output: number;
	cacheRead: number;
	cacheWrite: number;
}

/** A model entry to save: null leaves a field out of the entry. */
export interface CustomModelEntry {
	id: string;
	name: string | null;
	contextWindow: number | null;
	maxTokens: number | null;
	reasoning: boolean;
	thinkingLevels: ThinkingLevel[];
	image: boolean;
	cost: CustomModelCost | null;
}

/** What the settings page can't use in a models.json entry. */
export type CustomProviderProblem = "bad-base-url";

/** A provider entry of models.json. */
export interface CustomProvider {
	id: string;
	api: string | null;
	baseUrl: string | null;
	/** Its model entries, in the file's order. */
	models: CustomModel[];
	/** Whether a key is stored or configured for it. */
	hasKey: boolean;
	problems: CustomProviderProblem[];
}

/** The entries of models.json; Diffra edits the file only while it is plain JSON. */
export type CustomProviders = { kind: "ok"; providers: CustomProvider[] } | { kind: "unreadable"; message: string };

/** Everything the settings page and the model controls show about models and providers. */
export interface ModelsSnapshot {
	providers: ProviderSummary[];
	/** Models of the providers that have credentials. */
	models: ModelSummary[];
	defaults: ModelDefaults;
	custom: CustomProviders;
	/** What the SDK reports about models.json and provider setup, in its words. */
	error: string | null;
}

/** How a refresh of the model catalogs ended. */
export type CatalogRefresh = { kind: "done" } | { kind: "timed-out" } | { kind: "failed"; providers: string[] };

export type SignInMethod = "oauth" | "api_key";

/** A value the provider asks for: a key, an account id, or the code a browser shows. */
export interface SignInField {
	id: string;
	message: string;
	placeholder: string | null;
	secret: boolean;
}

/** One step of a sign-in, in the order a provider's flow goes through them. */
export type SignInStep =
	| { kind: "working"; progress: string | null }
	/** The sign-in page is open in the browser; `paste` takes the code when the browser is elsewhere. */
	| { kind: "browser"; url: string; instructions: string | null; paste: SignInField | null; progress: string | null }
	/** Enter `code` at `url`; `expiresAt` in milliseconds since the epoch. */
	| { kind: "device"; code: string; url: string; expiresAt: number | null }
	| { kind: "field"; field: SignInField }
	| {
			kind: "choice";
			id: string;
			message: string;
			options: Array<{ id: string; label: string; description: string | null }>;
	  }
	/** Credentials are saved; the model catalog refreshes. */
	| { kind: "finishing" }
	| { kind: "done"; outcome: SignInOutcome }
	/** `sync`: saved, but the models could not be updated. */
	| { kind: "failed"; reason: "error" | "sync"; message: string }
	| { kind: "cancelled" };

/** What the success screen says after a sign-in. */
export interface SignInOutcome {
	catalog: CatalogRefresh;
	extraUsage: boolean;
	/** No default model is set, or its provider has no credentials. */
	needsDefault: boolean;
}

/** One sign-in that main runs for a window. */
export interface SignInState {
	provider: { id: string; name: string };
	method: SignInMethod;
	/** The sign-in method's name, such as "Anthropic (Claude Pro/Max)". */
	methodName: string;
	/** Information the provider showed on the way. */
	notes: Array<{ message: string; links: Array<{ url: string; label: string | null }> }>;
	step: SignInStep;
}

/** The key per-model thinking levels are stored under. */
export function modelKey(model: ModelRef): string {
	return `${model.provider}/${model.id}`;
}
