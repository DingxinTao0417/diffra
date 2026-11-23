// What the unit tests and the end-to-end entry set up the same way. Nothing the app ships imports it.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
	type FauxModelDefinition,
	type FauxResponseStep,
	fauxAssistantMessage,
	fauxProvider,
	type Provider,
	type ProviderAuth,
} from "@diffra-ai/ai";

/**
 * Makes new sessions in a temporary agent folder start with the faux model. The machine running the tests
 * may have real provider keys in its environment, and the SDK picks their models when the default model's
 * provider is not signed in yet: the runtime checks a newly registered provider's credentials in the
 * background, but counts a provider with a stored key as signed in from the moment it is registered.
 */
export function makeFauxTheDefault(agentDir: string): void {
	mkdirSync(agentDir, { recursive: true });
	writeFileSync(join(agentDir, "settings.json"), JSON.stringify({ defaultProvider: "faux", defaultModel: "faux-1" }));
	writeFileSync(join(agentDir, "auth.json"), JSON.stringify({ faux: { type: "api_key", key: "faux" } }));
}

/** A provider that answers like the faux model (by default "Done."), with its own name, models and sign-in. */
export function fakeProvider(
	id: string,
	name: string,
	models: FauxModelDefinition[],
	auth: ProviderAuth,
	respond: FauxResponseStep = fauxAssistantMessage("Done."),
	tokensPerSecond?: number,
): Provider {
	const handle = fauxProvider({ provider: id, models, tokensPerSecond });
	handle.setResponses(Array.from({ length: 1000 }, () => respond));
	return { ...handle.provider, name, auth };
}
