import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { OAuthCredential, Provider } from "@diffra-ai/ai";
import { ModelRuntime, readStoredCredential } from "@diffra-ai/cli";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SignInOutcome, SignInState } from "../shared/models.ts";
import { SignIns } from "./sign-in.ts";
import { fakeProvider } from "./test-support.ts";

let root: string;
let agentDir: string;

beforeEach(() => {
	root = mkdtempSync(join(tmpdir(), "diffra-sign-in-"));
	agentDir = join(root, "agent");
	vi.stubEnv("DIFFRA_CODING_AGENT_DIR", agentDir);
	vi.stubEnv("DIFFRA_OFFLINE", "1");
});

afterEach(() => {
	vi.unstubAllEnvs();
	rmSync(root, { recursive: true, force: true });
});

function token(): OAuthCredential {
	return { type: "oauth", access: "a", refresh: "r", expires: Date.now() + 3_600_000 };
}
const oauthBasics = {
	refresh: async (credential: OAuthCredential) => credential,
	toAuth: async (credential: OAuthCredential) => ({ apiKey: credential.access }),
};
const models = [{ id: "m1" }];

/** Something a test resolves to let a fake provider's flow go on. */
function gate() {
	let open = () => {};
	const opened = new Promise<void>((resolve) => {
		open = resolve;
	});
	return { opened, open };
}

const callback = gate();
const approval = gate();

const providers: Provider[] = [
	fakeProvider("browser", "Browser Cloud", models, {
		oauth: {
			name: "Browser Cloud account",
			...oauthBasics,
			login: async (interaction) => {
				interaction.notify({ type: "auth_url", url: "https://example.test/authorize", instructions: "Go on." });
				const code = await interaction.prompt({
					type: "manual_code",
					message: "Paste the code",
					placeholder: "code",
				});
				if (code !== "good-code") throw new Error("That code is not valid.");
				interaction.notify({ type: "progress", message: "Exchanging the code…" });
				return token();
			},
		},
	}),
	// The browser reaches the callback, so the pasted code is no longer needed.
	fakeProvider("callback", "Callback Co", models, {
		oauth: {
			name: "Callback Co account",
			...oauthBasics,
			login: async (interaction) => {
				interaction.notify({ type: "auth_url", url: "https://example.test/callback" });
				const manual = new AbortController();
				const pasted = interaction
					.prompt({ type: "manual_code", message: "Paste", signal: manual.signal })
					.catch(() => undefined);
				await callback.opened;
				manual.abort();
				await pasted;
				return token();
			},
		},
	}),
	fakeProvider("device", "Device Hub", models, {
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
				await Promise.race([
					approval.opened,
					new Promise((_resolve, reject) =>
						interaction.signal.addEventListener("abort", () => reject(new Error("Login cancelled"))),
					),
				]);
				return token();
			},
		},
	}),
	fakeProvider("keys", "Key Works", models, {
		apiKey: {
			name: "Key Works API key",
			login: async (interaction) => {
				const key = await interaction.prompt({ type: "secret", message: "API key" });
				const account = await interaction.prompt({ type: "text", message: "Account ID", placeholder: "acct-…" });
				return { type: "api_key", key, env: { KEY_WORKS_ACCOUNT: account } };
			},
			resolve: async ({ credential }) => (credential?.key ? { auth: { apiKey: credential.key } } : undefined),
		},
	}),
	fakeProvider("choice", "Choice Co", models, {
		oauth: {
			name: "Choice Co account",
			...oauthBasics,
			login: async (interaction) => {
				const way = await interaction.prompt({
					type: "select",
					message: "How do you sign in?",
					options: [
						{ id: "a", label: "Browser" },
						{ id: "b", label: "Copy code", description: "On another machine" },
					],
				});
				return { ...token(), access: way };
			},
		},
	}),
	fakeProvider("ambient", "Ambient Cloud", models, {
		apiKey: { name: "Ambient credentials", resolve: async () => undefined },
	}),
];

const outcome: SignInOutcome = { catalog: { kind: "done" }, extraUsage: false, needsDefault: true };

async function setup() {
	const runtime = await ModelRuntime.create({
		authPath: join(agentDir, "auth.json"),
		modelsPath: join(agentDir, "models.json"),
	});
	for (const provider of providers) runtime.registerNativeProvider(provider);
	await runtime.refresh({ allowNetwork: false });
	const openUrl = vi.fn();
	const finish = vi.fn(async (_providerId: string) => outcome);
	const signIns = new SignIns({ runtime, deviceId: () => "device-1", openUrl, finish });
	const listeners: Array<() => void> = [];
	const owner = { once: (_event: "destroyed", listener: () => void) => void listeners.push(listener) };
	const start = (providerId: string, method: "oauth" | "api_key") => {
		const id = signIns.start(providerId, method, owner);
		const stream = signIns.stream(id);
		if (!stream) throw new Error("The sign-in has no stream.");
		const target = { id: 1, send: () => {}, once: () => {} };
		const state = (): SignInState => stream.subscribe(target).snapshot;
		return { id, state };
	};
	const closeWindow = () => {
		for (const listener of listeners) listener();
	};
	return { runtime, signIns, openUrl, finish, start, closeWindow };
}

describe("SignIns", () => {
	it("opens the sign-in page, takes the pasted code and ends on the success screen", async () => {
		const { runtime, signIns, openUrl, finish, start } = await setup();
		const flow = start("browser", "oauth");
		expect(flow.state()).toMatchObject({
			provider: { id: "browser", name: "Browser Cloud" },
			method: "oauth",
			methodName: "Browser Cloud account",
		});
		await vi.waitFor(() =>
			expect(flow.state().step).toMatchObject({
				kind: "browser",
				url: "https://example.test/authorize",
				instructions: "Go on.",
				paste: { message: "Paste the code", placeholder: "code", secret: false },
			}),
		);
		expect(openUrl).toHaveBeenCalledWith("https://example.test/authorize");
		const step = flow.state().step;
		if (step.kind !== "browser" || !step.paste) throw new Error("No paste field.");
		signIns.answer(flow.id, step.paste.id, "good-code");
		await vi.waitFor(() => expect(flow.state().step).toEqual({ kind: "done", outcome }));
		expect(finish).toHaveBeenCalledWith("browser");
		expect(runtime.getProviderAuthStatus("browser")).toMatchObject({ configured: true, source: "stored" });
		expect(runtime.isUsingOAuth("browser")).toBe(true);
	});

	it("fails with the provider's message", async () => {
		const { signIns, start } = await setup();
		const flow = start("browser", "oauth");
		await vi.waitFor(() => expect(flow.state().step).toMatchObject({ kind: "browser", paste: { secret: false } }));
		const step = flow.state().step;
		if (step.kind !== "browser" || !step.paste) throw new Error("No paste field.");
		signIns.answer(flow.id, step.paste.id, "bad-code");
		await vi.waitFor(() =>
			expect(flow.state().step).toEqual({ kind: "failed", reason: "error", message: "That code is not valid." }),
		);
	});

	it("takes the paste field back when the browser callback answers first", async () => {
		const { signIns, start } = await setup();
		const flow = start("callback", "oauth");
		await vi.waitFor(() => expect(flow.state().step).toMatchObject({ kind: "browser", paste: { message: "Paste" } }));
		const step = flow.state().step;
		if (step.kind !== "browser" || !step.paste) throw new Error("No paste field.");
		const fieldId = step.paste.id;
		callback.open();
		await vi.waitFor(() => expect(flow.state().step.kind).toBe("done"));
		expect(() => signIns.answer(flow.id, fieldId, "late")).toThrow("not waiting");
	});

	it("shows a device code with its expiry until the provider approves", async () => {
		const { start } = await setup();
		const flow = start("device", "oauth");
		await vi.waitFor(() =>
			expect(flow.state().step).toMatchObject({
				kind: "device",
				code: "C4F2-91KD",
				url: "https://example.test/device",
			}),
		);
		const step = flow.state().step;
		expect(step.kind === "device" && step.expiresAt).toBeGreaterThan(Date.now() + 890_000);
		approval.open();
		await vi.waitFor(() => expect(flow.state().step.kind).toBe("done"));
	});

	it("asks for a key and then the next field, one at a time, and stores both", async () => {
		const { signIns, start } = await setup();
		const flow = start("keys", "api_key");
		await vi.waitFor(() =>
			expect(flow.state().step).toMatchObject({ kind: "field", field: { message: "API key", secret: true } }),
		);
		const answer = (value: string) => {
			const step = flow.state().step;
			if (step.kind !== "field") throw new Error(`No field: ${step.kind}`);
			signIns.answer(flow.id, step.field.id, value);
		};
		answer("kw_secret");
		await vi.waitFor(() =>
			expect(flow.state().step).toMatchObject({
				kind: "field",
				field: { message: "Account ID", placeholder: "acct-…", secret: false },
			}),
		);
		answer("acct-7");
		await vi.waitFor(() => expect(flow.state().step.kind).toBe("done"));
		expect(readStoredCredential("keys", join(agentDir, "auth.json"))).toEqual({
			type: "api_key",
			key: "kw_secret",
			env: { KEY_WORKS_ACCOUNT: "acct-7" },
		});
	});

	it("offers the provider's choices and answers with the option's id", async () => {
		const { signIns, start } = await setup();
		const flow = start("choice", "oauth");
		await vi.waitFor(() =>
			expect(flow.state().step).toEqual({
				kind: "choice",
				id: expect.any(String),
				message: "How do you sign in?",
				options: [
					{ id: "a", label: "Browser", description: null },
					{ id: "b", label: "Copy code", description: "On another machine" },
				],
			}),
		);
		const step = flow.state().step;
		if (step.kind !== "choice") throw new Error("No choice.");
		signIns.answer(flow.id, step.id, "b");
		await vi.waitFor(() => expect(flow.state().step.kind).toBe("done"));
		expect(readStoredCredential("choice", join(agentDir, "auth.json"))).toMatchObject({ access: "b" });
	});

	it("stops a sign-in the dialog ends or whose window closes, so the next one can start", async () => {
		const { runtime, signIns, start, closeWindow } = await setup();
		const first = start("keys", "api_key");
		await vi.waitFor(() => expect(first.state().step.kind).toBe("field"));
		signIns.end(first.id);
		expect(signIns.stream(first.id)).toBeUndefined();

		const second = start("browser", "oauth");
		await vi.waitFor(() => expect(second.state().step).toMatchObject({ kind: "browser", paste: { secret: false } }));
		closeWindow();
		expect(signIns.stream(second.id)).toBeUndefined();
		expect(runtime.getProviderAuthStatus("keys").configured).toBe(false);
		expect(runtime.getProviderAuthStatus("browser").configured).toBe(false);

		// Each provider signs in one at a time; the stopped sign-ins no longer hold it.
		const third = start("keys", "api_key");
		await vi.waitFor(() => expect(third.state().step.kind).toBe("field"));
	});

	it("refuses a sign-in the provider does not offer", async () => {
		const { start } = await setup();
		expect(() => start("keys", "oauth")).toThrow("has no oauth sign-in");
		expect(() => start("ambient", "api_key")).toThrow("configured outside Diffra");
		expect(() => start("nobody", "oauth")).toThrow("has no oauth sign-in");
	});
});
