// Sign-ins that main runs for windows. The SDK drives a provider's login through two callbacks: notify()
// (a browser link, a device code, progress) and prompt() (a key, a pasted code, a choice), which waits for
// an answer. Main keeps each sign-in's state and pushes it on a `signIn` stream keyed by the sign-in's id,
// so the dialog renders whatever step the flow is at (also after it remounts); the dialog answers a prompt
// with a request. A stream fits better than one long request: the flow outlives any single call, its steps
// arrive while it waits, and a window that closes ends it.
import { randomUUID } from "node:crypto";
import type { AuthEvent, AuthPrompt } from "@diffra-ai/ai";
import { CredentialSynchronizationError, type ModelRuntime } from "@diffra-ai/cli";
import type { SignInMethod, SignInOutcome, SignInState, SignInStep } from "../shared/models.ts";
import { Stream, type StreamTarget } from "./streams.ts";

export interface SignInOptions {
	runtime: ModelRuntime;
	/** The installation id some providers ask for. */
	deviceId: () => string;
	/** Opens a sign-in page in the system browser. */
	openUrl: (url: string) => void;
	/** Runs after the credentials are saved (sync the sessions, refresh the catalog) and says what to show. */
	finish: (providerId: string) => Promise<SignInOutcome>;
}

/** The sign-ins that run, by id. */
export class SignIns {
	private readonly options: SignInOptions;
	private readonly flows = new Map<string, SignInFlow>();

	constructor(options: SignInOptions) {
		this.options = options;
	}

	/** Starts signing in to a provider; the flow ends when `owner` (the window) goes away. */
	start(providerId: string, method: SignInMethod, owner: Pick<StreamTarget, "once">): string {
		const provider = this.options.runtime.getProvider(providerId);
		const auth = method === "oauth" ? provider?.auth.oauth : provider?.auth.apiKey;
		if (!provider || !auth) throw new Error(`${providerId} has no ${method} sign-in.`);
		if (method === "api_key" && !provider.auth.apiKey?.login) {
			throw new Error(`${provider.name} is configured outside Diffra.`);
		}
		const id = randomUUID();
		const flow = new SignInFlow(id, {
			provider: { id: provider.id, name: provider.name },
			method,
			methodName: auth.name,
			notes: [],
			step: { kind: "working", progress: null },
		});
		this.flows.set(id, flow);
		owner.once("destroyed", () => this.end(id));
		flow.run(this.options);
		return id;
	}

	/** The stream of a sign-in that has not ended. */
	stream(id: string): Stream<"signIn"> | undefined {
		return this.flows.get(id)?.stream;
	}

	/** Answers the field or choice the sign-in waits for. */
	answer(id: string, fieldId: string, value: string): void {
		this.require(id).answer(fieldId, value);
	}

	/** Stops the sign-in if it still runs, and forgets it. */
	end(id: string): void {
		this.flows.get(id)?.cancel();
		this.flows.delete(id);
	}

	private require(id: string): SignInFlow {
		const flow = this.flows.get(id);
		if (!flow) throw new Error(`No sign-in ${id}.`);
		return flow;
	}
}

/** One sign-in: its state, its stream and the prompt it waits on. */
class SignInFlow {
	readonly stream: Stream<"signIn">;
	private state: SignInState;
	private readonly controller = new AbortController();
	private waiting: { id: string; resolve: (value: string) => void; reject: (error: Error) => void } | undefined;

	constructor(id: string, state: SignInState) {
		this.state = state;
		this.stream = new Stream("signIn", id, () => this.state);
	}

	run(options: SignInOptions): void {
		const { id: providerId } = this.state.provider;
		options.runtime
			.login(
				providerId,
				this.state.method,
				{
					signal: this.controller.signal,
					prompt: (prompt) => this.prompt(prompt),
					notify: (event) => this.notify(event, options.openUrl),
				},
				{ getDeviceId: options.deviceId },
			)
			.then(async () => {
				this.setStep({ kind: "finishing" });
				this.setStep({ kind: "done", outcome: await options.finish(providerId) });
			})
			.catch((error: unknown) => {
				// Providers end a login the user stopped with this message (the CLI matches it too).
				const message = error instanceof Error ? error.message : String(error);
				if (this.controller.signal.aborted || message === "Login cancelled") {
					this.setStep({ kind: "cancelled" });
				} else {
					const reason = error instanceof CredentialSynchronizationError ? "sync" : "error";
					this.setStep({ kind: "failed", reason, message });
				}
			});
	}

	answer(fieldId: string, value: string): void {
		const waiting = this.waiting;
		if (!waiting || waiting.id !== fieldId) throw new Error("The sign-in is not waiting for this answer.");
		this.waiting = undefined;
		this.setStep({ kind: "working", progress: null });
		waiting.resolve(value);
	}

	cancel(): void {
		this.controller.abort();
		this.waiting?.reject(new Error("Login cancelled"));
		this.waiting = undefined;
	}

	private prompt(prompt: AuthPrompt): Promise<string> {
		const id = randomUUID();
		return new Promise<string>((resolve, reject) => {
			if (prompt.signal?.aborted || this.controller.signal.aborted) {
				reject(new Error("Login cancelled"));
				return;
			}
			this.waiting = { id, resolve, reject };
			// The flow takes the prompt back when something else answered it, such as the browser callback
			// that beat a pasted code.
			prompt.signal?.addEventListener(
				"abort",
				() => {
					if (this.waiting?.id !== id) return;
					this.waiting = undefined;
					reject(new Error("Login cancelled"));
					this.withdraw(id);
				},
				{ once: true },
			);
			this.ask(prompt, id);
		});
	}

	private ask(prompt: AuthPrompt, id: string): void {
		const placeholder = prompt.type === "select" ? null : (prompt.placeholder ?? null);
		const step = this.state.step;
		switch (prompt.type) {
			case "manual_code": {
				const field = { id, message: prompt.message, placeholder, secret: false };
				this.setStep(step.kind === "browser" ? { ...step, paste: field } : { kind: "field", field });
				return;
			}
			case "text":
			case "secret":
				this.setStep({
					kind: "field",
					field: { id, message: prompt.message, placeholder, secret: prompt.type === "secret" },
				});
				return;
			case "select":
				this.setStep({
					kind: "choice",
					id,
					message: prompt.message,
					options: prompt.options.map((option) => ({
						id: option.id,
						label: option.label,
						description: option.description ?? null,
					})),
				});
				return;
		}
	}

	private withdraw(id: string): void {
		const step = this.state.step;
		if (step.kind === "browser" && step.paste?.id === id) this.setStep({ ...step, paste: null });
		else if ((step.kind === "field" && step.field.id === id) || (step.kind === "choice" && step.id === id)) {
			this.setStep({ kind: "working", progress: null });
		}
	}

	private notify(event: AuthEvent, openUrl: (url: string) => void): void {
		const step = this.state.step;
		switch (event.type) {
			case "info":
				this.update({
					notes: [
						...this.state.notes,
						{
							message: event.message,
							links: (event.links ?? []).map((link) => ({ url: link.url, label: link.label ?? null })),
						},
					],
				});
				return;
			case "auth_url":
				this.setStep({
					kind: "browser",
					url: event.url,
					instructions: event.instructions ?? null,
					paste: null,
					progress: null,
				});
				openUrl(event.url);
				return;
			case "device_code":
				this.setStep({
					kind: "device",
					code: event.userCode,
					url: event.verificationUri,
					expiresAt: event.expiresInSeconds === undefined ? null : Date.now() + event.expiresInSeconds * 1000,
				});
				return;
			case "progress":
				// While the browser step still takes a pasted code, progress shows under it.
				if (step.kind === "browser" && step.paste) this.setStep({ ...step, progress: event.message });
				else this.setStep({ kind: "working", progress: event.message });
				return;
		}
	}

	private setStep(step: SignInStep): void {
		this.update({ step });
	}

	private update(change: Partial<SignInState>): void {
		this.state = { ...this.state, ...change };
		this.stream.publish(this.state);
	}
}
