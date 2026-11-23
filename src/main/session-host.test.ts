import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	type FauxProviderHandle,
	type FauxResponseStep,
	fauxAssistantMessage,
	fauxProvider,
	fauxToolCall,
} from "@diffra-ai/ai";
import { builtInExtensions, type InlineExtension, ModelRuntime } from "@diffra-ai/cli";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Decision } from "../shared/decisions.ts";
import { applySessionEvent, type SessionEvent, type SessionSnapshot } from "../shared/session.ts";
import { translate } from "../shared/strings.ts";
import { ModelSettings } from "./model-settings.ts";
import { SessionHost } from "./session-host.ts";
import type { StreamTarget } from "./streams.ts";
import { fakeProvider, makeFauxTheDefault } from "./test-support.ts";

let root: string;
let workspace: { id: string; folder: string };
let host: SessionHost | undefined;

beforeEach(() => {
	root = mkdtempSync(join(tmpdir(), "diffra-host-"));
	workspace = { id: "w1", folder: join(root, "project") };
	mkdirSync(workspace.folder);
	writeFileSync(join(workspace.folder, "hello.txt"), "hello from the file");
	// Sessions, settings and credentials go to a temporary agent folder, never the user's ~/.diffra.
	vi.stubEnv("DIFFRA_CODING_AGENT_DIR", join(root, "agent"));
	makeFauxTheDefault(join(root, "agent"));
});

afterEach(async () => {
	await host?.dispose();
	host = undefined;
	vi.unstubAllEnvs();
	rmSync(root, { recursive: true, force: true });
});

// A slow answer streams long enough to steer, queue or stop it.
const SLOW = Array.from({ length: 40 }, (_, line) => `Line ${line + 1}.`).join("\n");

function start(
	responses: FauxResponseStep[],
	extensionFactories: InlineExtension[] = [],
	faux?: FauxProviderHandle,
	trusted = true,
) {
	const provider = faux ?? fauxProvider();
	provider.setResponses(responses);
	const changes = vi.fn();
	const unseen = vi.fn();
	const decided: Decision[] = [];
	host = new SessionHost({
		t: (key, values) => translate("en", key, values),
		onChange: changes,
		onUnseenRun: unseen,
		onDecision: (_id, decision) => decided.push(decision),
		trusted: () => trusted,
		extensionFactories,
		registerProviders: (modelRuntime) => modelRuntime.registerNativeProvider(provider.provider),
	});
	return { host, changes, unseen, decided };
}

// The CLI's approval modes and its question tool, without the extensions that make side requests to the
// model (memory, for one), which would take answers meant for the session from the faux provider.
const approvals = builtInExtensions.filter(({ name }) => name === "approval" || name === "questions");

/** Waits until the session has an open decision and returns it. */
async function opened(view: { current: () => SessionSnapshot }): Promise<Decision> {
	await vi.waitFor(() => expect(view.current().decisions).toHaveLength(1), { timeout: 10_000 });
	const decision = view.current().decisions[0];
	if (!decision) throw new Error("No decision.");
	return decision;
}

/** Subscribes like a window would and keeps every event it receives. */
function watch(target: SessionHost, id: string) {
	const stream = target.stream(id);
	if (!stream) throw new Error(`No stream for ${id}`);
	const events: SessionEvent[] = [];
	const window: StreamTarget = {
		id: 1,
		send: (_channel, message) => events.push((message as { event: SessionEvent }).event),
		once: () => {},
	};
	const initial = stream.subscribe(window).snapshot;
	return {
		events,
		initial,
		current: (): SessionSnapshot => stream.subscribe(window).snapshot,
	};
}

describe("SessionHost", () => {
	it("runs a turn with a tool call, streams it to subscribers, and settles", async () => {
		const { host, changes } = start([
			fauxAssistantMessage([fauxToolCall("read", { path: "hello.txt" })], { stopReason: "toolUse" }),
			fauxAssistantMessage("The file says hello."),
		]);
		const id = await host.create(workspace.id, workspace.folder);
		const view = watch(host, id);
		host.prompt(id, "read hello.txt");
		// prompt() returns before the run starts; wait for its last answer, then for the run to settle.
		await vi.waitFor(() => expect(view.current().items.at(-1)).toMatchObject({ text: "The file says hello." }), {
			timeout: 10_000,
		});
		await vi.waitFor(() => expect(view.current().running).toBe(false));
		const snapshot = view.current();
		expect(snapshot.items).toEqual([
			{ kind: "user", id: expect.any(String), text: "read hello.txt", images: 0 },
			{
				kind: "tool",
				id: expect.any(String),
				name: "read",
				summary: "hello.txt",
				status: "done",
				output: expect.stringContaining("hello from the file"),
			},
			{ kind: "text", id: expect.any(String), text: "The file says hello." },
		]);
		// What the window received, applied to its snapshot, is exactly what main holds.
		expect(view.events.reduce(applySessionEvent, view.initial)).toEqual(snapshot);
		expect(snapshot.model).toMatchObject({ provider: "faux" });
		expect(host.list()).toEqual([
			{
				id,
				workspaceId: "w1",
				cwd: workspace.folder,
				file: expect.stringContaining(".jsonl"),
				title: "read hello.txt",
				state: "idle",
				active: expect.any(Number),
			},
		]);
		expect(changes).toHaveBeenCalled();
	});

	it("steers a running turn and queues a follow-up for after it", async () => {
		const { host } = start(
			[fauxAssistantMessage(SLOW), fauxAssistantMessage("Steered."), fauxAssistantMessage("Followed up.")],
			[],
			fauxProvider({ tokensPerSecond: 60 }),
		);
		const id = await host.create(workspace.id, workspace.folder);
		const view = watch(host, id);
		host.prompt(id, "start");
		await vi.waitFor(() => expect(view.current().running).toBe(true));
		host.prompt(id, "now");
		host.followUp(id, "later");
		await vi.waitFor(() => expect(view.current().queue).toEqual({ steering: ["now"], followUp: ["later"] }));
		await vi.waitFor(() => expect(host.list()[0]?.state).toBe("idle"), { timeout: 20_000 });
		const items = view.current().items;
		expect(items.filter((item) => item.kind === "user").map((item) => item.text)).toEqual(["start", "now", "later"]);
		expect(items.at(-1)).toMatchObject({ kind: "text", text: "Followed up." });
		expect(view.current().queue).toEqual({ steering: [], followUp: [] });
	}, 30_000);

	it("stops a run and says so in the transcript", async () => {
		const { host } = start([fauxAssistantMessage(SLOW)], [], fauxProvider({ tokensPerSecond: 20 }));
		const id = await host.create(workspace.id, workspace.folder);
		const view = watch(host, id);
		host.prompt(id, "start");
		await vi.waitFor(() => expect(view.current().running).toBe(true));
		await host.abort(id);
		await vi.waitFor(() => expect(view.current().running).toBe(false));
		expect(view.current().items.at(-1)).toMatchObject({ kind: "notice", level: "info", text: "Stopped" });
		expect(host.list()[0]?.state).toBe("idle");
	});

	it("marks a session failed when its run ends in an error", async () => {
		const { host } = start([fauxAssistantMessage("", { stopReason: "error", errorMessage: "boom" })]);
		const id = await host.create(workspace.id, workspace.folder);
		const view = watch(host, id);
		host.prompt(id, "go");
		await vi.waitFor(() => expect(host.list()[0]?.state).toBe("failed"), { timeout: 10_000 });
		expect(view.current().items.at(-1)).toMatchObject({ kind: "notice", level: "error", text: "boom" });
	});

	it("binds extensions in desktop mode and asks what they ask in the decision area", async () => {
		const asker: InlineExtension = (diffra) => {
			diffra.registerCommand("ask", {
				handler: async (_args, ctx) => {
					const answer = await ctx.ui.select("Pick one", ["a", "b"]);
					ctx.ui.notify(`mode ${ctx.mode}, has UI ${ctx.hasUI}, answer ${String(answer)}`, "info");
				},
			});
		};
		const { host, decided } = start([], [asker]);
		const id = await host.create(workspace.id, workspace.folder);
		const view = watch(host, id);
		host.prompt(id, "/ask");
		const decision = await opened(view);
		expect(decision).toMatchObject({ kind: "select", title: "Pick one", options: ["a", "b"], closesAt: null });
		expect(decided).toEqual([decision]);
		expect(host.list()[0]?.state).toBe("waiting");
		expect(() => host.answerDecision(id, decision.id, { kind: "select", value: "c" })).toThrow("does not fit");
		host.answerDecision(id, decision.id, { kind: "select", value: "b" });
		await vi.waitFor(() => expect(view.current().items).toHaveLength(1));
		expect(view.current().items).toEqual([
			{ kind: "notice", id: expect.any(String), level: "info", text: "mode desktop, has UI true, answer b" },
		]);
		expect(view.current().decisions).toEqual([]);
		expect(host.list()[0]?.state).toBe("idle");
		expect(view.events.reduce(applySessionEvent, view.initial)).toEqual(view.current());
	});

	it("asks before an edit in Ask mode, remembers edits for the session, and tells the agent about a denial", async () => {
		const write = (path: string, id: string) =>
			fauxAssistantMessage([fauxToolCall("write", { path, content: `${path} written` }, { id })], {
				stopReason: "toolUse",
			});
		const { host } = start(
			[
				write("one.txt", "w1"),
				fauxAssistantMessage("Wrote one."),
				write("two.txt", "w2"),
				fauxAssistantMessage("Wrote two."),
				write("three.txt", "w3"),
				fauxAssistantMessage("Wrote three."),
			],
			approvals,
		);
		const id = await host.create(workspace.id, workspace.folder);
		const view = watch(host, id);
		expect(view.initial.approval).toEqual({ mode: "yolo", prePlanMode: null, trusted: true });
		host.setApprovalMode(id, "default");
		expect(view.current().approval.mode).toBe("default");

		host.prompt(id, "write one");
		const first = await opened(view);
		expect(first).toMatchObject({
			kind: "approval",
			approval: {
				kind: "tool-call",
				toolName: "write",
				subject: {
					kind: "edit",
					path: "one.txt",
					diff: { lines: [{ kind: "add", number: 1, text: "one.txt written" }] },
				},
				cause: { kind: "mode" },
				remember: { kind: "edits" },
			},
		});
		expect(host.list()[0]?.state).toBe("waiting");
		host.answerDecision(id, first.id, { kind: "approval", answer: { kind: "once" } });
		await vi.waitFor(() => expect(view.current().items.at(-1)).toMatchObject({ text: "Wrote one." }), {
			timeout: 10_000,
		});
		expect(readFileSync(join(workspace.folder, "one.txt"), "utf8")).toBe("one.txt written");

		host.prompt(id, "write two");
		const second = await opened(view);
		host.answerDecision(id, second.id, { kind: "approval", answer: { kind: "always" } });
		await vi.waitFor(() => expect(view.current().items.at(-1)).toMatchObject({ text: "Wrote two." }), {
			timeout: 10_000,
		});
		// Edits are allowed for the rest of the session without changing the mode.
		host.prompt(id, "write three");
		await vi.waitFor(() => expect(view.current().items.at(-1)).toMatchObject({ text: "Wrote three." }), {
			timeout: 10_000,
		});
		expect(view.current().decisions).toEqual([]);
		expect(existsSync(join(workspace.folder, "three.txt"))).toBe(true);
		expect(view.current().approval.mode).toBe("default");
		expect(view.events.reduce(applySessionEvent, view.initial)).toEqual(view.current());
	}, 30_000);

	it("tells the agent the user denied a call, with the user's note", async () => {
		const { host } = start(
			[
				fauxAssistantMessage([fauxToolCall("write", { path: "x.txt", content: "x" }, { id: "w1" })], {
					stopReason: "toolUse",
				}),
				fauxAssistantMessage("Understood."),
			],
			approvals,
		);
		const id = await host.create(workspace.id, workspace.folder);
		const view = watch(host, id);
		host.setApprovalMode(id, "default");
		host.prompt(id, "write x");
		const decision = await opened(view);
		host.answerDecision(id, decision.id, { kind: "approval", answer: { kind: "deny", feedback: "use y.txt" } });
		await vi.waitFor(() => expect(view.current().items.at(-1)).toMatchObject({ text: "Understood." }), {
			timeout: 10_000,
		});
		expect(view.current().items).toContainEqual({
			kind: "tool",
			id: "w1",
			name: "write",
			summary: "x.txt",
			status: "failed",
			output: expect.stringContaining("The user said: use y.txt"),
		});
		expect(existsSync(join(workspace.folder, "x.txt"))).toBe(false);
	}, 30_000);

	it("closes what the run asked when the run stops", async () => {
		const { host } = start(
			[fauxAssistantMessage([fauxToolCall("write", { path: "x.txt", content: "x" })], { stopReason: "toolUse" })],
			approvals,
		);
		const id = await host.create(workspace.id, workspace.folder);
		const view = watch(host, id);
		host.setApprovalMode(id, "default");
		host.prompt(id, "write x");
		await opened(view);
		await host.abort(id);
		await vi.waitFor(() => expect(view.current().running).toBe(false));
		expect(view.current().decisions).toEqual([]);
		expect(host.list()[0]?.state).toBe("idle");
	}, 30_000);

	it("approves a plan from plan mode into another mode, with the plan card in the transcript", async () => {
		const plan = ["# IPC layer", "", "1. One", "2. Two"].join("\n");
		const { host } = start(
			[
				fauxAssistantMessage([fauxToolCall("exit_plan_mode", { plan }, { id: "p1" })], {
					stopReason: "toolUse",
				}),
				fauxAssistantMessage("Implementing."),
			],
			approvals,
		);
		const id = await host.create(workspace.id, workspace.folder);
		const view = watch(host, id);
		host.setApprovalMode(id, "default");
		host.setApprovalMode(id, "plan");
		expect(view.current().approval).toEqual({ mode: "plan", prePlanMode: "default", trusted: true });
		host.prompt(id, "plan it");
		const decision = await opened(view);
		expect(decision).toMatchObject({ kind: "plan", toolCallId: "p1", previousMode: "default" });
		const file = decision.kind === "plan" ? decision.planFile : null;
		expect(file).toBe(join(workspace.folder, ".diffra", "plans", "ipc-layer.md"));
		expect(host.planFile(id, decision.id)).toBe(file);
		expect(view.current().items.at(-1)).toMatchObject({ kind: "plan", id: "p1", status: { kind: "waiting" } });
		host.answerDecision(id, decision.id, { kind: "plan", answer: { kind: "approve", mode: "auto", goal: false } });
		await vi.waitFor(() => expect(view.current().items.at(-1)).toMatchObject({ text: "Implementing." }), {
			timeout: 10_000,
		});
		expect(view.current().items).toContainEqual({
			kind: "plan",
			id: "p1",
			plan,
			status: { kind: "approved", mode: "auto", goal: false },
		});
		expect(view.current().approval).toEqual({ mode: "auto", prePlanMode: null, trusted: true });
		expect(view.events.reduce(applySessionEvent, view.initial)).toEqual(view.current());
	}, 30_000);

	it("waits for answers to the agent's questions, and leaves plan mode back to the mode before it", async () => {
		const { host } = start(
			[
				fauxAssistantMessage(
					[
						fauxToolCall(
							"ask_user_question",
							{ questions: [{ question: "Which?", header: "Pick", options: [{ label: "A" }, { label: "B" }] }] },
							{ id: "q1" },
						),
					],
					{ stopReason: "toolUse" },
				),
				fauxAssistantMessage("Thanks."),
			],
			approvals,
		);
		const id = await host.create(workspace.id, workspace.folder);
		const view = watch(host, id);
		host.prompt(id, "ask me");
		const decision = await opened(view);
		expect(decision).toMatchObject({ kind: "questions", questions: [{ question: "Which?", multiSelect: false }] });
		expect(host.list()[0]?.state).toBe("question");
		host.answerDecision(id, decision.id, { kind: "questions", answers: [{ kind: "options", labels: ["B"] }] });
		await vi.waitFor(() => expect(view.current().items.at(-1)).toMatchObject({ text: "Thanks." }), {
			timeout: 10_000,
		});
		expect(view.current().items).toContainEqual(
			expect.objectContaining({
				kind: "questions",
				status: { kind: "answered", answers: [{ kind: "options", labels: ["B"] }] },
			}),
		);

		host.setApprovalMode(id, "auto");
		host.setApprovalMode(id, "plan");
		host.leavePlanMode(id);
		expect(view.current().approval.mode).toBe("auto");
	}, 30_000);

	it("offers Full access only in a trusted project", async () => {
		const { host } = start([], [], undefined, false);
		const id = await host.create(workspace.id, workspace.folder);
		const view = watch(host, id);
		expect(view.initial.approval.trusted).toBe(false);
		host.setApprovalMode(id, "default");
		expect(() => host.setApprovalMode(id, "yolo")).toThrow("trusted projects only");
		expect(view.current().approval.mode).toBe("default");
	});

	it("follows the runtime to a new session: the old stream says where it moved", async () => {
		const fresh: InlineExtension = (diffra) => {
			diffra.registerCommand("fresh", { handler: async (_args, ctx) => void (await ctx.newSession()) });
		};
		const { host } = start([fauxAssistantMessage("First."), fauxAssistantMessage("Second.")], [fresh]);
		const id = await host.create(workspace.id, workspace.folder);
		const view = watch(host, id);
		host.prompt(id, "one");
		await vi.waitFor(() => expect(view.current().items.at(-1)).toMatchObject({ text: "First." }));
		host.prompt(id, "/fresh");
		await vi.waitFor(() => expect(view.events.at(-1)).toMatchObject({ kind: "moved" }));
		const moved = view.events.at(-1);
		const next = moved?.kind === "moved" ? moved.sessionId : "";
		expect(next).not.toBe(id);
		expect(host.isOpen(id)).toBe(false);
		expect(host.list()).toEqual([expect.objectContaining({ id: next, title: null })]);
		const nextView = watch(host, next);
		expect(nextView.initial.items).toEqual([]);
		host.prompt(next, "two");
		await vi.waitFor(() => expect(nextView.current().items.at(-1)).toMatchObject({ text: "Second." }));
		expect(host.list()[0]?.title).toBe("two");
		expect(nextView.events.reduce(applySessionEvent, nextView.initial)).toEqual(nextView.current());
	});

	it("opens a session file again after the app restarted, with its transcript", async () => {
		const first = start([fauxAssistantMessage("First.")]).host;
		const id = await first.create(workspace.id, workspace.folder);
		first.prompt(id, "one");
		await vi.waitFor(() => expect(first.list()[0]?.title).toBe("one"));
		await vi.waitFor(() => expect(first.list()[0]?.state).toBe("idle"), { timeout: 10_000 });
		const file = first.list()[0]?.file;
		await first.dispose();
		if (!file) throw new Error("The session was not saved.");

		const { host } = start([fauxAssistantMessage("Again.")]);
		expect(await host.open(file, workspace.id)).toBe(id);
		const view = watch(host, id);
		expect(view.initial.items.map((item) => (item.kind === "user" || item.kind === "text" ? item.text : ""))).toEqual(
			["one", "First."],
		);
		host.prompt(id, "two");
		await vi.waitFor(() => expect(view.current().items.at(-1)).toMatchObject({ text: "Again." }));
	});

	it("reports a run that ends while no window shows the session", async () => {
		const { host, unseen } = start([fauxAssistantMessage("Done.")]);
		const id = await host.create(workspace.id, workspace.folder);
		host.prompt(id, "go");
		await vi.waitFor(() => expect(unseen).toHaveBeenCalledWith(id), { timeout: 10_000 });
	});
});

describe("SessionHost models", () => {
	const keys = fakeProvider("keys", "Key Works", [{ id: "key-large" }], {
		apiKey: {
			name: "Key Works API key",
			login: async (interaction) => ({
				type: "api_key",
				key: await interaction.prompt({ type: "secret", message: "API key" }),
			}),
			resolve: async ({ credential }) => (credential?.key ? { auth: { apiKey: credential.key } } : undefined),
		},
	});

	function startWithModels() {
		const faux = fakeProvider("faux", "faux", [{ id: "faux-1" }, { id: "faux-think", reasoning: true }], {
			apiKey: { name: "Faux", resolve: async () => ({ auth: {} }) },
		});
		host = new SessionHost({
			t: (key, values) => translate("en", key, values),
			onChange: () => {},
			onUnseenRun: () => {},
			onDecision: () => {},
			trusted: () => true,
			extensionFactories: [],
			registerProviders: (runtime) => {
				runtime.registerNativeProvider(faux);
				runtime.registerNativeProvider(keys);
			},
		});
		return host;
	}

	it("switches a session's model and thinking level, and tells its windows", async () => {
		const host = startWithModels();
		const id = await host.create(workspace.id, workspace.folder);
		const view = watch(host, id);
		expect(view.initial.model).toMatchObject({ provider: "faux", id: "faux-1", thinkingLevels: ["off"] });
		await host.setModel(id, { provider: "faux", id: "faux-think" });
		expect(view.current().model).toMatchObject({
			id: "faux-think",
			thinkingLevels: ["off", "minimal", "low", "medium", "high"],
		});
		host.applyThinking(id, { provider: "faux", id: "faux-think" }, "high");
		expect(view.current().thinking).toBe("high");
		// A level for another model leaves the session's alone.
		host.applyThinking(id, { provider: "faux", id: "faux-1" }, "low");
		expect(view.current().thinking).toBe("high");
		expect(view.events.reduce(applySessionEvent, view.initial)).toEqual(view.current());
		await expect(host.setModel(id, { provider: "faux", id: "nope" })).rejects.toThrow("No model faux/nope");
	});

	it("starts a session with the model picked for it", async () => {
		const host = startWithModels();
		const id = await host.create(workspace.id, workspace.folder, { provider: "faux", id: "faux-think" });
		expect(watch(host, id).initial.model?.id).toBe("faux-think");
		expect(host.models(id).map((model) => model.id)).toEqual(expect.arrayContaining(["faux-1", "faux-think"]));
	});

	it("sees a provider the app signed in to or out of after the session opened", async () => {
		const host = startWithModels();
		const id = await host.create(workspace.id, workspace.folder);
		expect(host.models(id).some((model) => model.provider === "keys")).toBe(false);
		const app = await ModelRuntime.create({
			authPath: join(root, "agent", "auth.json"),
			modelsPath: join(root, "agent", "models.json"),
		});
		app.registerNativeProvider(keys);
		await app.login("keys", "api_key", { prompt: async () => "kw_1", notify: () => {} });
		await host.syncModels(["keys"]);
		expect(host.models(id).some((model) => model.id === "key-large")).toBe(true);
		await host.setModel(id, { provider: "keys", id: "key-large" });
		await app.logout("keys");
		await host.syncModels(["keys"]);
		expect(host.models(id).some((model) => model.provider === "keys")).toBe(false);
	});

	it("reads the thinking levels the app saved", async () => {
		const host = startWithModels();
		const id = await host.create(workspace.id, workspace.folder);
		await new ModelSettings(join(root, "agent")).setModelThinking({ provider: "faux", id: "faux-think" }, "low");
		await host.reloadSettings();
		await host.setModel(id, { provider: "faux", id: "faux-think" });
		expect(watch(host, id).current().thinking).toBe("low");
	});
});
