// Main process entry for the end-to-end tests: the app with the faux models from @diffra-ai/ai, fake
// providers whose sign-ins run every step the sign-in dialog shows, system dialogs answered from the
// environment (DIFFRA_E2E_FOLDER for the folder picker, DIFFRA_E2E_SAVE_DIR for exports, DIFFRA_E2E_IMPORT for
// the file to import), deletions that remove the files instead of filling the user's system trash, and
// browser links recorded instead of opened. DIFFRA_E2E_NO_MODELS leaves the faux models out, for the "no
// models yet" state. electron-vite builds it only in e2e mode; it is never packaged.
import { existsSync } from "node:fs";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import {
	type AssistantMessage,
	type FauxModelDefinition,
	fauxAssistantMessage,
	fauxToolCall,
	type OAuthCredential,
	type Provider,
	type ProviderAuth,
	type TranscriptContext,
} from "@diffra-ai/ai";
import { startApp } from "./app.ts";
import { fakeProvider, makeFauxTheDefault } from "./test-support.ts";

// Sessions write to the agent folder; the tests must never touch the user's real ~/.diffra.
const agentDir = process.env.DIFFRA_CODING_AGENT_DIR;
if (!agentDir) throw new Error("Set DIFFRA_CODING_AGENT_DIR to a temporary folder.");
// No catalog refreshes over the network.
process.env.DIFFRA_OFFLINE = "1";

// Sessions start with the faux model unless a test picks another; a relaunch keeps what the last run set.
if (!existsSync(join(agentDir, "settings.json"))) makeFauxTheDefault(agentDir);

const SLOW_ANSWER = Array.from({ length: 60 }, (_, line) => `Line ${line + 1} of a slow answer.`).join("\n");

/** Answers by the last message: "read <file>" calls the read tool, "slow" streams for a while, "fail" fails. */
function respond(context: TranscriptContext): AssistantMessage {
	const last = context.messages.at(-1);
	if (last?.role === "toolResult") {
		const text = last.content.map((part) => (part.type === "text" ? part.text : "")).join("");
		return fauxAssistantMessage(`The file says: ${text.trim()}`);
	}
	const prompt =
		last?.role !== "user"
			? ""
			: typeof last.content === "string"
				? last.content
				: last.content.map((part) => (part.type === "text" ? part.text : "")).join("");
	const read = /^read (\S+)/.exec(prompt);
	if (read?.[1]) return fauxAssistantMessage([fauxToolCall("read", { path: read[1] })], { stopReason: "toolUse" });
	if (prompt.startsWith("slow")) return fauxAssistantMessage(SLOW_ANSWER);
	if (prompt.startsWith("fail"))
		return fauxAssistantMessage("", { stopReason: "error", errorMessage: "Faux failure" });
	return fauxAssistantMessage(`Echo: ${prompt}`);
}

/** A provider that answers like the faux model, with its own name, models and sign-in. */
function fake(id: string, name: string, models: FauxModelDefinition[], auth: ProviderAuth): Provider {
	// At this speed the slow answer streams for about four seconds: time to steer, queue or stop it.
	return fakeProvider(id, name, models, auth, respond, 80);
}

const free = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };

const faux = fake(
	"faux",
	"faux",
	[
		{ id: "faux-1", name: "Faux Model", input: ["text", "image"], cost: free, contextWindow: 128_000 },
		{
			id: "faux-think",
			name: "Faux Thinker",
			reasoning: true,
			input: ["text"],
			cost: { input: 3, output: 15, cacheRead: 0, cacheWrite: 0 },
			contextWindow: 200_000,
		},
	],
	{ apiKey: { name: "Faux", resolve: async () => ({ auth: {} }) } },
);

// Credentials of the fake providers; nothing reads them but the fake providers themselves.
function token(): OAuthCredential {
	return { type: "oauth", access: "e2e-access", refresh: "e2e-refresh", expires: Date.now() + 3_600_000 };
}
const oauthBasics = {
	refresh: async (credential: OAuthCredential) => credential,
	toAuth: async (credential: OAuthCredential) => ({ apiKey: credential.access }),
};

// Opens the sign-in page and takes the code pasted back; only "good-code" signs in.
const browserCloud = fake(
	"e2e-browser",
	"Browser Cloud",
	[{ id: "browser-pro", reasoning: true, input: ["text", "image"], cost: { ...free, input: 3, output: 15 } }],
	{
		oauth: {
			name: "Browser Cloud account",
			...oauthBasics,
			login: async (interaction) => {
				interaction.notify({
					type: "auth_url",
					url: "https://example.test/authorize?client=diffra",
					instructions: "Complete sign-in in your browser.",
				});
				const code = await interaction.prompt({
					type: "manual_code",
					message: "Paste the code the browser shows",
					placeholder: "code#state",
					signal: interaction.signal,
				});
				if (code.trim() !== "good-code") throw new Error("That code is not valid.");
				interaction.notify({ type: "progress", message: "Exchanging the code…" });
				return token();
			},
		},
	},
);

// Shows a device code and is approved after a few seconds, unless the sign-in is cancelled first.
const deviceHub = fake(
	"e2e-device",
	"Device Hub",
	[{ id: "device-mini", input: ["text"], cost: free, contextWindow: 64_000 }],
	{
		oauth: {
			name: "Device Hub subscription",
			isSubscription: true,
			...oauthBasics,
			login: async (interaction) => {
				interaction.notify({
					type: "device_code",
					userCode: "C4F2-91KD",
					verificationUri: "https://example.test/device",
					expiresInSeconds: 900,
				});
				await sleep(3000, undefined, { signal: interaction.signal });
				return token();
			},
		},
	},
);

// Asks for a key and then an account id, like providers whose keys come with more fields.
const keyWorks = fake(
	"e2e-key",
	"Key Works",
	[{ id: "key-large", reasoning: true, input: ["text"], cost: { ...free, input: 0.6, output: 2.4 } }],
	{
		apiKey: {
			name: "Key Works API key",
			login: async (interaction) => {
				const key = await interaction.prompt({ type: "secret", message: "API key", placeholder: "kw_…" });
				const account = await interaction.prompt({ type: "text", message: "Account ID", placeholder: "acct-…" });
				return { type: "api_key", key, env: { KEY_WORKS_ACCOUNT: account } };
			},
			resolve: async ({ credential }) =>
				credential?.key ? { auth: { apiKey: credential.key }, source: "stored credential" } : undefined,
		},
	},
);

// The links the app opened, for tests to read in the main process with app.evaluate().
const opened: string[] = [];
(globalThis as { diffraE2eOpened?: string[] }).diffraE2eOpened = opened;

startApp({
	registerProviders: (runtime) => {
		if (!process.env.DIFFRA_E2E_NO_MODELS) runtime.registerNativeProvider(faux);
		for (const provider of [browserCloud, deviceHub, keyWorks]) runtime.registerNativeProvider(provider);
	},
	dialogs: {
		pickFolder: async () => process.env.DIFFRA_E2E_FOLDER,
		saveFile: async (_window, name) => {
			const folder = process.env.DIFFRA_E2E_SAVE_DIR;
			return folder ? join(folder, name) : undefined;
		},
		openSessionFile: async () => process.env.DIFFRA_E2E_IMPORT,
	},
	trash: (path) => rm(path, { recursive: true, force: true }),
	openExternal: (url) => opened.push(url),
});
