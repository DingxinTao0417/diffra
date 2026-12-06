import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	type AssistantMessage,
	type FauxProviderHandle,
	type FauxResponseFactory,
	type FauxResponseStep,
	fauxAssistantMessage,
	fauxProvider,
	fauxToolCall,
	type JsonObject,
	type TranscriptContext,
} from "@diffra-ai/ai";
import { builtInExtensions, DEFAULT_COMPACTION_SETTINGS, type InlineExtension, ModelRuntime } from "@diffra-ai/cli";
import { Type } from "typebox";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Decision } from "../shared/decisions.ts";
import {
	applySessionEvent,
	applySideTaskEvent,
	type SessionEvent,
	type SessionSnapshot,
	type SideTaskEvent,
	type TranscriptItem,
} from "../shared/session.ts";
import { translate } from "../shared/strings.ts";
import { COMMIT_MESSAGE_PROMPT } from "./commit-message.ts";
import { ImageStore } from "./image-store.ts";
import { ModelSettings } from "./model-settings.ts";
import { SessionHost } from "./session-host.ts";
import type { StreamTarget } from "./streams.ts";
import type { Pty, SpawnPty } from "./terminal-service.ts";
import { fakeProvider, makeFauxTheDefault } from "./test-support.ts";
import { TranscriptMapper } from "./transcript.ts";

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

function heldAnswer() {
	let resolve: (answer: AssistantMessage) => void = () => {};
	const promise = new Promise<AssistantMessage>((finish) => {
		resolve = finish;
	});
	return { promise, resolve };
}

function start(
	responses: FauxResponseStep[],
	extensionFactories: InlineExtension[] = [],
	faux?: FauxProviderHandle,
	trusted = true,
	spawnPty?: SpawnPty,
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
		spawnPty,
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

/** The transcript without the rows that close a turn (the files it edited, the reply's actions). */
function shown(snapshot: SessionSnapshot): TranscriptItem[] {
	return snapshot.items.filter((item) => item.kind !== "actions" && item.kind !== "turn_files");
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
		// Answers made when they are asked for, as a provider's are: the SDK times no answer older than its request.
		const { host, changes } = start([
			() => fauxAssistantMessage([fauxToolCall("read", { path: "hello.txt" })], { stopReason: "toolUse" }),
			() => fauxAssistantMessage("The file says hello."),
		]);
		const id = await host.create(workspace.id, workspace.folder);
		const view = watch(host, id);
		host.prompt(id, "read hello.txt");
		// prompt() returns before the run starts; wait for its last answer, then for the run to settle.
		await vi.waitFor(() => expect(shown(view.current()).at(-1)).toMatchObject({ text: "The file says hello." }), {
			timeout: 10_000,
		});
		await vi.waitFor(() => expect(view.current().running).toBe(false));
		const snapshot = view.current();
		const reply = snapshot.items.at(-1);
		expect(snapshot.items).toEqual([
			{
				kind: "user",
				id: expect.any(String),
				text: "read hello.txt",
				images: [],
				files: [],
				skill: null,
				at: expect.any(Number),
			},
			{
				kind: "tool",
				id: expect.any(String),
				step: { kind: "read", path: "hello.txt", lines: null },
				status: "done",
				output: expect.stringContaining("hello from the file"),
				cut: null,
				images: [],
				approval: null,
				startedAt: expect.any(Number),
				durationMs: expect.any(Number),
			},
			{ kind: "text", id: expect.any(String), text: "The file says hello." },
			{
				kind: "actions",
				id: expect.any(String),
				entryId: expect.any(String),
				at: expect.any(Number),
				// Two requests to the one model; the faux model counts tokens and charges nothing.
				usage: {
					wallMs: expect.any(Number),
					models: [{ provider: "faux", id: "faux-1", thinking: "off", requests: 2 }],
					tokens: expect.objectContaining({ reasoning: null, cost: 0, costReported: false }),
					modelMs: expect.any(Number),
					toolMs: expect.any(Number),
					firstTokenMs: expect.any(Number),
				},
			},
		]);
		// The same sums come from the session file, but for the first token's wait, which only a live run has.
		const live = reply?.kind === "actions" ? reply.usage : undefined;
		expect(live?.tokens?.total).toBeGreaterThan(0);
		const again = new TranscriptMapper({
			t: (key, values) => translate("en", key, values),
			cwd: workspace.folder,
			lastReply: () => undefined,
			images: new ImageStore(1024, () => []),
		}).itemsFor(host.agentSession(id).sessionManager.getBranch(), [], false);
		const stored = again.at(-1);
		expect(stored?.kind === "actions" ? stored.usage : undefined).toEqual({
			...live,
			wallMs: expect.any(Number),
			firstTokenMs: null,
		});
		// The reply's row forks at the reply's entry on the branch.
		const entry = host.forkPoints(id).length === 1 && reply?.kind === "actions" ? reply.entryId : "";
		expect(entry).not.toBe("");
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
				// The system prompt, the message, the tool call, its result and the answer.
				messageCount: 5,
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
		const items = shown(view.current());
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
		expect(shown(view.current()).at(-1)).toMatchObject({ kind: "notice", level: "info", text: "Stopped" });
		expect(host.list()[0]?.state).toBe("idle");
	});

	it("marks a session failed when its run ends in an error", async () => {
		const { host } = start([fauxAssistantMessage("", { stopReason: "error", errorMessage: "boom" })]);
		const id = await host.create(workspace.id, workspace.folder);
		const view = watch(host, id);
		host.prompt(id, "go");
		await vi.waitFor(() => expect(host.list()[0]?.state).toBe("failed"), { timeout: 10_000 });
		expect(shown(view.current()).at(-1)).toMatchObject({ kind: "notice", level: "error", text: "boom" });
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
		await vi.waitFor(() => expect(shown(view.current()).at(-1)).toMatchObject({ text: "Wrote one." }), {
			timeout: 10_000,
		});
		expect(readFileSync(join(workspace.folder, "one.txt"), "utf8")).toBe("one.txt written");

		host.prompt(id, "write two");
		const second = await opened(view);
		host.answerDecision(id, second.id, { kind: "approval", answer: { kind: "always" } });
		await vi.waitFor(() => expect(shown(view.current()).at(-1)).toMatchObject({ text: "Wrote two." }), {
			timeout: 10_000,
		});
		// Edits are allowed for the rest of the session without changing the mode.
		host.prompt(id, "write three");
		await vi.waitFor(() => expect(shown(view.current()).at(-1)).toMatchObject({ text: "Wrote three." }), {
			timeout: 10_000,
		});
		expect(view.current().decisions).toEqual([]);
		expect(existsSync(join(workspace.folder, "three.txt"))).toBe(true);
		expect(view.current().approval.mode).toBe("default");
		expect(view.events.reduce(applySessionEvent, view.initial)).toEqual(view.current());
		const records = (items: TranscriptItem[]) =>
			items.flatMap((item) => (item.kind === "tool" ? [[item.id, item.approval]] : []));
		const expected = [
			["w1", { subject: "one.txt", answer: { kind: "once" } }],
			["w2", { subject: "two.txt", answer: { kind: "always" } }],
			["w3", null],
		];
		expect(records(view.current().items)).toEqual(expected);
		const again = new TranscriptMapper({
			t: (key, values) => translate("en", key, values),
			cwd: workspace.folder,
			lastReply: () => undefined,
			images: new ImageStore(1024, () => []),
		}).itemsFor(host.agentSession(id).sessionManager.getBranch(), [], false);
		expect(records(again)).toEqual(expected);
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
		await vi.waitFor(() => expect(shown(view.current()).at(-1)).toMatchObject({ text: "Understood." }), {
			timeout: 10_000,
		});
		expect(view.current().items).toContainEqual({
			kind: "tool",
			id: "w1",
			step: { kind: "write", path: "x.txt" },
			status: "failed",
			output: expect.stringContaining("The user said: use y.txt"),
			cut: null,
			images: [],
			approval: { subject: "x.txt", answer: { kind: "deny", note: "use y.txt" } },
			startedAt: expect.any(Number),
			durationMs: expect.any(Number),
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
		// The plan's card knows its file from the approval, after it too.
		expect(host.planFile(id, "p1")).toBe(file);
		expect(shown(view.current()).at(-1)).toMatchObject({ kind: "plan", id: "p1", status: { kind: "waiting" }, file });
		host.answerDecision(id, decision.id, { kind: "plan", answer: { kind: "approve", mode: "auto", goal: false } });
		await vi.waitFor(() => expect(shown(view.current()).at(-1)).toMatchObject({ text: "Implementing." }), {
			timeout: 10_000,
		});
		expect(view.current().items).toContainEqual({
			kind: "plan",
			id: "p1",
			plan,
			status: { kind: "approved", mode: "auto", goal: false },
			file,
		});
		expect(host.planFile(id, "p1")).toBe(file);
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
		await vi.waitFor(() => expect(shown(view.current()).at(-1)).toMatchObject({ text: "Thanks." }), {
			timeout: 10_000,
		});
		expect(view.current().items).toContainEqual(
			expect.objectContaining({
				kind: "questions",
				status: { kind: "answered", answers: [{ kind: "options", labels: ["B"] }], timedOut: null },
			}),
		);

		host.setApprovalMode(id, "auto");
		host.setApprovalMode(id, "plan");
		host.leavePlanMode(id);
		expect(view.current().approval.mode).toBe("auto");
	}, 30_000);

	it("answers questions nobody answered with their recommended options, and the card says so after a reload", async () => {
		const asked = {
			questions: [
				{ question: "Which?", header: "Pick", options: [{ label: "A" }, { label: "B" }], recommended: 1 },
				{ question: "Where?", header: "Place", options: [{ label: "Here" }, { label: "There" }], recommended: 0 },
			],
		};
		let told = "";
		const { host } = start(
			[
				fauxAssistantMessage([fauxToolCall("ask_user_question", asked, { id: "q1" })], { stopReason: "toolUse" }),
				(context) => {
					const result = context.messages.findLast((message) => message.role === "toolResult");
					told = result?.role === "toolResult" ? JSON.stringify(result.content) : "";
					return fauxAssistantMessage("Going on.");
				},
			],
			approvals,
		);
		const id = await host.create(workspace.id, workspace.folder);
		const view = watch(host, id);
		host.prompt(id, "ask me");
		const decision = await opened(view);
		host.answerDecision(id, decision.id, { kind: "recommended", seconds: 60 });
		await vi.waitFor(() => expect(shown(view.current()).at(-1)).toMatchObject({ text: "Going on." }), {
			timeout: 10_000,
		});
		expect(told).toContain("B");
		const card = {
			kind: "questions",
			id: "q1",
			status: {
				kind: "answered",
				answers: [
					{ kind: "options", labels: ["B"] },
					{ kind: "options", labels: ["Here"] },
				],
				timedOut: 60,
			},
		};
		expect(view.current().items).toContainEqual(expect.objectContaining(card));
		const again = new TranscriptMapper({
			t: (key, values) => translate("en", key, values),
			cwd: workspace.folder,
			lastReply: () => undefined,
			images: new ImageStore(1024, () => []),
		}).itemsFor(host.agentSession(id).sessionManager.getBranch(), [], false);
		expect(again).toContainEqual(expect.objectContaining(card));
	}, 30_000);

	it("takes a lone queued message back to edit, removes it or steers with it, and takes several back only together", async () => {
		const { host } = start(
			[fauxAssistantMessage(SLOW), fauxAssistantMessage("Steered."), fauxAssistantMessage("After.")],
			[],
			fauxProvider({ tokensPerSecond: 60 }),
		);
		const id = await host.create(workspace.id, workspace.folder);
		const view = watch(host, id);
		host.prompt(id, "start");
		await vi.waitFor(() => expect(view.current().running).toBe(true));
		const waits = (...followUp: string[]) =>
			vi.waitFor(() => expect(view.current().queue).toEqual({ steering: [], followUp }));
		host.followUp(id, "draft");
		await waits("draft");
		expect(host.takeQueue(id, { kind: "edit", steer: false, text: "draft" })).toEqual(["draft"]);
		expect(view.current().queue).toEqual({ steering: [], followUp: [] });
		host.followUp(id, "never mind");
		await waits("never mind");
		expect(host.takeQueue(id, { kind: "remove", steer: false, text: "never mind" })).toEqual([]);
		host.followUp(id, "one");
		host.followUp(id, "two");
		await waits("one", "two");
		// The SDK clears its queue only whole: one of two cannot come off alone.
		expect(() => host.takeQueue(id, { kind: "edit", steer: false, text: "one" })).toThrow("The queue changed");
		expect(view.current().queue.followUp).toEqual(["one", "two"]);
		expect(host.takeQueue(id, { kind: "take-all" })).toEqual(["one", "two"]);
		host.followUp(id, "now please");
		await waits("now please");
		expect(() => host.takeQueue(id, { kind: "send-now", steer: false, text: "something else" })).toThrow();
		expect(host.takeQueue(id, { kind: "send-now", steer: false, text: "now please" })).toEqual([]);
		await vi.waitFor(() => expect(view.current().queue).toEqual({ steering: ["now please"], followUp: [] }));
		await vi.waitFor(() => expect(host.list()[0]?.state).toBe("idle"), { timeout: 20_000 });
		const users = shown(view.current()).filter((item) => item.kind === "user");
		expect(users.map((item) => item.text)).toEqual(["start", "now please"]);
	}, 30_000);

	it("offers Full access only in a trusted project", async () => {
		const { host } = start([], [], undefined, false);
		const id = await host.create(workspace.id, workspace.folder);
		const view = watch(host, id);
		expect(view.initial.approval.trusted).toBe(false);
		// The default mode is Full access (the CLI's), which a folder that is not trusted starts in Ask instead of.
		expect(view.initial.approval.mode).toBe("default");
		host.setApprovalMode(id, "default");
		expect(() => host.setApprovalMode(id, "yolo")).toThrow("trusted projects only");
		expect(view.current().approval.mode).toBe("default");
	});

	it("starts a session in the tier and plan mode the new-session page picked", async () => {
		const { host } = start([], approvals);
		const id = await host.create(workspace.id, workspace.folder, null, { tier: "auto", plan: true });
		expect(watch(host, id).initial.approval).toEqual({ mode: "plan", prePlanMode: "auto", trusted: true });
	});

	it("refuses to start with Full access in a project that is not trusted, and starts no session", async () => {
		const { host } = start([], approvals, undefined, false);
		await expect(host.create(workspace.id, workspace.folder, null, { tier: "yolo", plan: false })).rejects.toThrow(
			"trusted projects only",
		);
		expect(host.activity()).toEqual([]);
	});

	it("follows the runtime to a new session: the old stream says where it moved", async () => {
		const fresh: InlineExtension = (diffra) => {
			diffra.registerCommand("fresh", { handler: async (_args, ctx) => void (await ctx.newSession()) });
		};
		const { host } = start([fauxAssistantMessage("First."), fauxAssistantMessage("Second.")], [fresh]);
		const id = await host.create(workspace.id, workspace.folder);
		const view = watch(host, id);
		host.prompt(id, "one");
		await vi.waitFor(() => expect(shown(view.current()).at(-1)).toMatchObject({ text: "First." }));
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
		await vi.waitFor(() => expect(shown(nextView.current()).at(-1)).toMatchObject({ text: "Second." }));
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
		expect(view.initial.items.map((item) => item.kind)).toEqual(["user", "text", "actions"]);
		expect(view.initial.items.map((item) => (item.kind === "user" || item.kind === "text" ? item.text : ""))).toEqual(
			["one", "First.", ""],
		);
		host.prompt(id, "two");
		await vi.waitFor(() => expect(shown(view.current()).at(-1)).toMatchObject({ text: "Again." }));
	});

	it("reports a run that ends while no window shows the session", async () => {
		const { host, unseen } = start([fauxAssistantMessage("Done.")]);
		const id = await host.create(workspace.id, workspace.folder);
		host.prompt(id, "go");
		await vi.waitFor(() => expect(unseen).toHaveBeenCalledWith(id), { timeout: 10_000 });
	});
});

describe("SessionHost turns, compaction and messages", () => {
	// A 1×1 PNG: the SDK decodes and resizes images before the model sees them.
	const PIXEL = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

	function settings(extra: Record<string, unknown>) {
		writeFileSync(
			join(root, "agent", "settings.json"),
			JSON.stringify({ defaultProvider: "faux", defaultModel: "faux-1", ...extra }),
		);
	}

	async function settled(view: { current: () => SessionSnapshot }) {
		await vi.waitFor(() => expect(view.current().items.at(-1)?.kind).toBe("actions"), { timeout: 10_000 });
		await vi.waitFor(() => expect(view.current().running).toBe(false));
	}

	it("records the files each turn edited, refuses an undo that would lose a later change, and undoes", async () => {
		const edit = (from: string, to: string) =>
			fauxAssistantMessage([fauxToolCall("edit", { path: "hello.txt", edits: [{ oldText: from, newText: to }] })], {
				stopReason: "toolUse",
			});
		const { host } = start([
			edit("hello", "goodbye"),
			fauxAssistantMessage("Edited."),
			edit("goodbye", "farewell"),
			fauxAssistantMessage("Edited again."),
		]);
		const file = join(workspace.folder, "hello.txt");
		const id = await host.create(workspace.id, workspace.folder);
		const view = watch(host, id);
		host.prompt(id, "edit once");
		await settled(view);
		host.prompt(id, "edit twice");
		await vi.waitFor(
			() => expect(view.current().items.filter((item) => item.kind === "turn_files")).toHaveLength(2),
			{
				timeout: 10_000,
			},
		);
		await settled(view);
		const [first, second] = view.current().items.filter((item) => item.kind === "turn_files");
		if (first?.kind !== "turn_files" || second?.kind !== "turn_files") throw new Error("No turn cards.");
		expect(first).toMatchObject({
			files: [{ path: "hello.txt", kind: "modified", additions: 1, deletions: 1, undoable: true }],
			undone: false,
		});
		expect(readFileSync(file, "utf8")).toBe("farewell from the file");

		expect(host.undoPreview(id, first.turnId)).toEqual({
			files: [{ path: "hello.txt", kind: "modified", blocked: "later-turn" }],
			designs: [],
			commands: [],
			refusal: "blocked",
		});
		expect(host.undoPreview(id, second.turnId)).toEqual({
			files: [{ path: "hello.txt", kind: "modified", blocked: null }],
			designs: [],
			commands: [],
			refusal: null,
		});
		expect(await host.undoTurn(id, first.turnId)).toEqual({
			kind: "refused",
			reason: "later-turn",
			paths: ["hello.txt"],
		});
		writeFileSync(file, "changed by hand");
		expect(await host.undoTurn(id, second.turnId)).toEqual({
			kind: "refused",
			reason: "changed-on-disk",
			paths: ["hello.txt"],
		});
		writeFileSync(file, "farewell from the file");
		expect(await host.undoTurn(id, second.turnId)).toEqual({ kind: "undone" });
		expect(await host.undoTurn(id, first.turnId)).toEqual({ kind: "undone" });
		expect(readFileSync(file, "utf8")).toBe("hello from the file");
		expect(host.undoPreview(id, first.turnId).refusal).toBe("already-undone");
		expect(view.current().items.filter((item) => item.kind === "turn_files")).toMatchObject([
			{ undone: true },
			{ undone: true },
		]);
		expect(host.turnFile(id, first.turnId, "hello.txt")).toBe(file);
		expect(() => host.turnFile(id, first.turnId, "other.txt")).toThrow("The turn changed no file other.txt.");
		expect(view.events.reduce(applySessionEvent, view.initial)).toEqual(view.current());
	}, 30_000);

	it("compacts the context into a summary row, shows the compaction meanwhile, and says when it fails", async () => {
		settings({ compaction: { keepRecentTokens: 1 } });
		// The summary takes a moment, long enough to send a message meanwhile.
		const summary = () =>
			new Promise<AssistantMessage>((resolve) =>
				setTimeout(() => resolve(fauxAssistantMessage("## Goal\nTest the desktop.")), 300),
			);
		const { host } = start([
			fauxAssistantMessage("First."),
			fauxAssistantMessage("Second."),
			summary,
			summary,
			fauxAssistantMessage("After."),
		]);
		const id = await host.create(workspace.id, workspace.folder);
		const view = watch(host, id);
		host.prompt(id, "one");
		await settled(view);
		host.prompt(id, "two");
		await vi.waitFor(() => expect(shown(view.current()).at(-1)).toMatchObject({ text: "Second." }), {
			timeout: 10_000,
		});
		await settled(view);
		host.compact(id, "keep the goal");
		// A message sent while the context is compacted waits in the queue until the compaction ends.
		await vi.waitFor(() => expect(view.current().activity).toEqual({ kind: "compacting" }));
		host.prompt(id, "after");
		expect(view.current().queue.followUp).toEqual(["after"]);
		await vi.waitFor(() => expect(view.current().items.some((item) => item.kind === "summary")).toBe(true), {
			timeout: 10_000,
		});
		await vi.waitFor(() => expect(shown(view.current()).at(-1)).toMatchObject({ text: "After." }), {
			timeout: 10_000,
		});
		await settled(view);
		expect(view.current().queue.followUp).toEqual([]);
		expect(view.current().items.find((item) => item.kind === "summary")).toEqual({
			kind: "summary",
			id: expect.any(String),
			source: "compaction",
			text: expect.stringContaining("## Goal\nTest the desktop."),
			tokensBefore: expect.any(Number),
			read: expect.any(Array),
			modified: expect.any(Array),
		});
		expect(view.events).toContainEqual({ kind: "activity", activity: { kind: "compacting" } });
		expect(view.current().activity).toEqual({ kind: "idle" });

		host.compact(id, null);
		await vi.waitFor(() =>
			expect(view.current().items.at(-1)).toMatchObject({
				kind: "notice",
				level: "error",
				text: /^Compaction failed/,
			}),
		);
		expect(view.events.reduce(applySessionEvent, view.initial)).toEqual(view.current());
	}, 30_000);

	it("retries a request that failed with an overload, with a retry line and the session retrying meanwhile", async () => {
		settings({ retry: { baseDelayMs: 50 } });
		const { host } = start([
			fauxAssistantMessage("", { stopReason: "error", errorMessage: "529 overloaded" }),
			fauxAssistantMessage("Recovered."),
		]);
		const id = await host.create(workspace.id, workspace.folder);
		const view = watch(host, id);
		host.prompt(id, "hello");
		await vi.waitFor(() => expect(shown(view.current()).at(-1)).toMatchObject({ text: "Recovered." }), {
			timeout: 10_000,
		});
		expect(shown(view.current())).toContainEqual({
			kind: "notice",
			id: expect.any(String),
			level: "warning",
			text: "Retrying (1/3) in 1s · 529 overloaded",
		});
		expect(view.events).toContainEqual({
			kind: "activity",
			activity: expect.objectContaining({ kind: "retrying", attempt: 1, maxAttempts: 3, error: "529 overloaded" }),
		});
		expect(view.current().activity).toEqual({ kind: "idle" });
	});

	it("sends attached images to the model with the message, and names them in the transcript", async () => {
		let images = -1;
		const { host } = start([
			(context) => {
				const last = context.messages.findLast((message) => message.role === "user");
				images =
					last && typeof last.content !== "string"
						? last.content.filter((part) => part.type === "image").length
						: 0;
				return fauxAssistantMessage("Seen.");
			},
		]);
		const id = await host.create(workspace.id, workspace.folder);
		const view = watch(host, id);
		host.prompt(id, 'What is this?\n\n<file name="dot.png"></file>', [{ mimeType: "image/png", data: PIXEL }]);
		await vi.waitFor(() => expect(shown(view.current()).at(-1)).toMatchObject({ text: "Seen." }), {
			timeout: 10_000,
		});
		expect(images).toBe(1);
		expect(view.current().items[0]).toEqual({
			kind: "user",
			id: expect.any(String),
			text: "What is this?",
			images: [{ id: expect.stringMatching(/^u:0:/), mimeType: "image/png", bytes: expect.any(Number) }],
			files: ["dot.png"],
			skill: null,
			at: expect.any(Number),
		});
		const attached = view.current().items[0];
		const imageId = attached?.kind === "user" ? (attached.images[0]?.id ?? "") : "";
		expect(host.image(id, imageId)).toMatchObject({ mimeType: "image/png", data: expect.any(String) });
		expect(() => host.image(id, "u:0:1")).toThrow("This image is no longer available.");
		expect(JSON.stringify(view.events)).not.toContain(PIXEL);
	});

	it("names the images a tool returned on its step, and gives them by id, also from the session file", async () => {
		writeFileSync(join(workspace.folder, "dot.png"), Buffer.from(PIXEL, "base64"));
		const { host } = start([
			fauxAssistantMessage([fauxToolCall("read", { path: "dot.png" }, { id: "r1" })], { stopReason: "toolUse" }),
			fauxAssistantMessage("A dot."),
		]);
		const id = await host.create(workspace.id, workspace.folder);
		const view = watch(host, id);
		host.prompt(id, "look at dot.png");
		await vi.waitFor(() => expect(shown(view.current()).at(-1)).toMatchObject({ text: "A dot." }), {
			timeout: 10_000,
		});
		const step = view.current().items.find((item) => item.kind === "tool");
		expect(step).toMatchObject({ id: "r1", images: [{ id: "t:0:r1", mimeType: "image/png" }] });
		expect(host.image(id, "t:0:r1")).toMatchObject({ mimeType: "image/png" });
		const file = host.list()[0]?.file;
		if (!file) throw new Error("No session file.");
		await host.close(id);
		const reopened = await host.open(file, workspace.id);
		const again = watch(host, reopened)
			.current()
			.items.find((item) => item.kind === "tool");
		expect(again).toMatchObject({ id: "r1", images: [{ id: "t:0:r1", mimeType: "image/png" }] });
		expect(host.image(reopened, "t:0:r1")).toMatchObject({ mimeType: "image/png" });
	}, 30_000);

	it("lists the session's commands: its extensions' commands and prompt templates", async () => {
		mkdirSync(join(root, "agent", "prompts"), { recursive: true });
		writeFileSync(
			join(root, "agent", "prompts", "fix-tests.md"),
			"---\ndescription: Fix failing tests\n---\nFix them.",
		);
		const deploy: InlineExtension = (diffra) => {
			diffra.registerCommand("deploy", { description: "Deploy the app", handler: async () => {} });
		};
		const { host } = start([], [deploy]);
		const id = await host.create(workspace.id, workspace.folder);
		expect(host.commands(id)).toEqual(
			expect.arrayContaining([
				{ name: "deploy", description: "Deploy the app", source: "extension", hint: null },
				{ name: "fix-tests", description: "Fix failing tests", source: "prompt", hint: null },
			]),
		);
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

	it("marks a model or thinking change in the conversation once it began, live as from the session file", async () => {
		const host = startWithModels();
		const id = await host.create(workspace.id, workspace.folder);
		const view = watch(host, id);
		const notices = (snapshot: SessionSnapshot) =>
			snapshot.items.flatMap((item) => (item.kind === "notice" ? [item.text] : []));
		// Before the first message the session only gets the model it starts with.
		await host.setModel(id, { provider: "faux", id: "faux-think" });
		host.applyThinking(id, { provider: "faux", id: "faux-think" }, "high");
		expect(view.current().items).toEqual([]);
		host.prompt(id, "hello");
		await vi.waitFor(() => expect(view.current().items.at(-1)).toMatchObject({ kind: "actions" }), {
			timeout: 10_000,
		});
		host.applyThinking(id, { provider: "faux", id: "faux-think" }, "low");
		// The level follows the model: one that does not think runs at Off.
		await host.setModel(id, { provider: "faux", id: "faux-1" });
		const changes = ["Thinking level: High → Low", "Model changed: faux-think → faux-1", "Thinking level: Low → Off"];
		expect(notices(view.current())).toEqual(changes);
		expect(view.current().items.at(-1)).toMatchObject({ kind: "notice", level: "info" });
		expect(view.events.reduce(applySessionEvent, view.initial)).toEqual(view.current());
		const file = host.list()[0]?.file;
		if (!file) throw new Error("No session file.");
		await host.close(id);
		expect(notices(watch(host, await host.open(file, workspace.id)).initial)).toEqual(changes);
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

describe("SessionHost step output", () => {
	it("gives the file the SDK kept a step's whole output in, by the step's id, and no other path", async () => {
		// Where the SDK writes the output it cut (output-files.ts): the system's temporary folder.
		const kept = join(tmpdir(), "diffra-bash-0123456789abcdef.log");
		writeFileSync(kept, "all of it");
		const truncation = { truncated: true, truncatedBy: "lines", totalLines: 3000, outputLines: 2000 };
		const tools: InlineExtension = (diffra) => {
			const register = (name: string, fullOutputPath: string) =>
				diffra.registerTool({
					name,
					label: name,
					description: "Prints a lot",
					parameters: Type.Object({}),
					execute: async () => ({
						content: [{ type: "text", text: "the end" }],
						details: { truncation, fullOutputPath },
					}),
				});
			register("kept_output", kept);
			// A result can name any path, and so can a session file from elsewhere.
			register("forged_output", join(workspace.folder, "hello.txt"));
		};
		try {
			const { host } = start(
				[
					fauxAssistantMessage(
						[fauxToolCall("kept_output", {}, { id: "k1" }), fauxToolCall("forged_output", {}, { id: "f1" })],
						{ stopReason: "toolUse" },
					),
					fauxAssistantMessage("Done."),
				],
				[tools],
			);
			const id = await host.create(workspace.id, workspace.folder);
			const view = watch(host, id);
			host.prompt(id, "print");
			await vi.waitFor(() => expect(shown(view.current()).at(-1)).toMatchObject({ text: "Done." }), {
				timeout: 10_000,
			});
			const cut = { tool: { unit: "lines", hidden: 1000, total: 3000 }, characters: 0, full: true };
			expect(view.current().items).toMatchObject([
				{ kind: "user" },
				{ kind: "tool", id: "k1", status: "done", cut },
				{ kind: "tool", id: "f1", status: "done", cut },
				{ kind: "text" },
				{ kind: "actions" },
			]);
			// The snapshot says only that a file exists: no path crosses to a window.
			expect(JSON.stringify(view.current())).not.toContain("0123456789abcdef");
			expect(host.stepOutput(id, "k1")).toBe(kept);
			expect(() => host.stepOutput(id, "f1")).toThrow("This step has no full output.");
			expect(() => host.stepOutput(id, "nope")).toThrow("This step has no full output.");
			rmSync(kept);
			expect(() => host.stepOutput(id, "k1")).toThrow("The full output is no longer on disk.");
		} finally {
			rmSync(kept, { force: true });
		}
	});
});

describe("SessionHost panel and overview", () => {
	// The text of a message the faux model gets, without its images.
	const text = (content: string | ReadonlyArray<{ type: string; text?: string }>) =>
		typeof content === "string" ? content : content.map((part) => part.text ?? "").join("");

	it("keeps each session's panel, which Diffra opens tabs in without taking the user's", async () => {
		const { host } = start([
			fauxAssistantMessage([fauxToolCall("show_pane", { pane: "changes" })], { stopReason: "toolUse" }),
			fauxAssistantMessage("The changes are in the panel."),
		]);
		const id = await host.create(workspace.id, workspace.folder);
		const view = watch(host, id);
		// A session starts without a tab; its panel shows empty, hides again, and has nothing to pop out.
		const empty = { shown: false, tabs: [], active: null, unseen: [], poppedOut: false };
		expect(view.initial.panel).toEqual(empty);
		expect(host.togglePanel(id)).toEqual({ ...empty, shown: true });
		expect(host.setPoppedOut(id, true)).toEqual({ ...empty, shown: true });
		expect(host.togglePanel(id)).toEqual(empty);
		host.openPane(id, "files");
		host.prompt(id, "show me the changes");
		await vi.waitFor(
			() => expect(shown(view.current()).at(-1)).toMatchObject({ text: "The changes are in the panel." }),
			{
				timeout: 10_000,
			},
		);
		// Changes opens behind Files, which the user has on screen, with a dot.
		expect(view.current().panel).toMatchObject({
			tabs: [{ kind: "files" }, { kind: "changes" }],
			active: "files",
			unseen: ["changes"],
		});
		expect(shown(view.current())).toContainEqual(
			expect.objectContaining({
				kind: "tool",
				step: { kind: "other", name: "show_pane", summary: "" },
				status: "done",
			}),
		);
		host.seeTab(id, { kind: "changes" });
		expect(view.current().panel.unseen).toEqual([]);
		host.openPane(id, "side-task");
		expect(host.closeTab(id, { kind: "side-task" })).toMatchObject({
			tabs: [{ kind: "files" }, { kind: "changes" }],
			active: "changes",
		});
		// A window names only tabs the panel has.
		expect(() => host.selectTab(id, { kind: "side-task" })).toThrow("The panel has no tab side-task.");
		expect(() => host.closeTab(id, { kind: "terminal", id: "t9" })).toThrow("The panel has no tab terminal:t9.");
		host.selectTab(id, { kind: "files" });
		expect(view.current().panel.active).toBe("files");
		expect(host.togglePanel(id)).toMatchObject({ shown: false });
		host.setPoppedOut(id, true);
		expect(view.current().panel).toMatchObject({ shown: true, poppedOut: true });
		expect(view.events.reduce(applySessionEvent, view.initial)).toEqual(view.current());
	});

	it("lists what the agent read, newest first and each once, and reads the list again from the session file", async () => {
		writeFileSync(join(workspace.folder, "notes.md"), "notes");
		const read = (path: string) => fauxAssistantMessage([fauxToolCall("read", { path })], { stopReason: "toolUse" });
		const { host } = start([
			read("hello.txt"),
			fauxAssistantMessage("One."),
			read("notes.md"),
			fauxAssistantMessage("Two."),
			read("missing.txt"),
			fauxAssistantMessage("Three."),
			read("hello.txt"),
			fauxAssistantMessage("Four."),
		]);
		const id = await host.create(workspace.id, workspace.folder);
		const view = watch(host, id);
		expect(view.initial.sources).toEqual([]);
		for (const reply of ["One.", "Two.", "Three.", "Four."]) {
			host.prompt(id, "read on");
			await vi.waitFor(() => expect(shown(view.current()).at(-1)).toMatchObject({ text: reply }), {
				timeout: 10_000,
			});
		}
		// The file that could not be read is no source; the one read twice is listed once, first.
		const sources = [
			{ kind: "file", path: "hello.txt" },
			{ kind: "file", path: "notes.md" },
		];
		expect(view.current().sources).toEqual(sources);
		// One event per call that read something, none that carries the list.
		expect(view.events.filter((event) => event.kind === "source")).toHaveLength(3);
		expect(view.events.reduce(applySessionEvent, view.initial)).toEqual(view.current());
		const file = host.list()[0]?.file;
		if (!file) throw new Error("No session file.");
		await host.close(id);
		expect(watch(host, await host.open(file, workspace.id)).initial.sources).toEqual(sources);
	});

	it("lists background commands, streams their output and stops one", async () => {
		const { host } = start([
			fauxAssistantMessage(
				[fauxToolCall("bash", { command: "while true; do echo tick; sleep 0.2; done", run_in_background: true })],
				{ stopReason: "toolUse" },
			),
			fauxAssistantMessage("Started."),
		]);
		const id = await host.create(workspace.id, workspace.folder);
		const view = watch(host, id);
		host.prompt(id, "start the ticker");
		await vi.waitFor(() => expect(view.current().commands).toMatchObject([{ status: "running", shell: "bash" }]), {
			timeout: 10_000,
		});
		const commandId = view.current().commands[0]?.id ?? "";
		const output = host.outputStream(id, commandId);
		if (!output) throw new Error("No output stream.");
		const chunks: string[] = [];
		const window: StreamTarget = {
			id: 2,
			send: (_channel, message) => chunks.push((message as { event: string }).event),
			once: () => {},
		};
		const before = output.subscribe(window).snapshot;
		await vi.waitFor(() => expect(before + chunks.join("")).toContain("tick\ntick"), { timeout: 10_000 });
		host.stopCommand(id, commandId);
		await vi.waitFor(() =>
			expect(view.current().commands[0]).toMatchObject({ status: "stopped", endedAt: expect.any(Number) }),
		);
		expect(() => host.stopCommand(id, commandId)).toThrow("not running");
		expect(host.outputStream(id, "nope")).toBeUndefined();
		expect(view.events.reduce(applySessionEvent, view.initial)).toEqual(view.current());
	});

	it("shows the statuses and widgets extensions set, without their terminal colors", async () => {
		const display: InlineExtension = {
			name: "display",
			factory: (diffra) => {
				diffra.registerCommand("deploy", {
					handler: async (_args, ctx) => {
						ctx.ui.setStatus("deploy", ctx.ui.theme.fg("accent", "staging is up"));
						ctx.ui.setWidget("checks", ["Checks", ctx.ui.theme.fg("success", "✓ lint")]);
					},
				});
			},
		};
		const { host } = start([], [display]);
		const id = await host.create(workspace.id, workspace.folder);
		const view = watch(host, id);
		host.prompt(id, "/deploy");
		await vi.waitFor(() => expect(view.current().statuses).toEqual([{ key: "deploy", text: "staging is up" }]));
		expect(view.current().widgets).toEqual([{ key: "checks", lines: ["Checks", "✓ lint"] }]);
	});

	it("keeps the session's context use and cost, and the cost of tools and summaries in its details", async () => {
		const { host } = start([fauxAssistantMessage("Hello.")]);
		const id = await host.create(workspace.id, workspace.folder);
		const view = watch(host, id);
		host.prompt(id, "hello");
		await vi.waitFor(() => expect(shown(view.current()).at(-1)).toMatchObject({ text: "Hello." }), {
			timeout: 10_000,
		});
		const usage = view.current().usage;
		expect(usage).toMatchObject({ cost: 0, cacheWarming: { mode: expect.any(String) } });
		expect(usage?.contextWindow).toBeGreaterThan(0);
		expect(usage?.compactAt).toBe(((usage?.contextWindow ?? 0) * DEFAULT_COMPACTION_SETTINGS.thresholdPercent) / 100);
		expect(host.details(id)).toMatchObject({
			messages: { user: 1, assistant: 1 },
			costs: [{ model: "faux/faux-1", cost: 0 }],
			toolsCost: 0,
			cacheWarming: { mode: expect.any(String), state: { kind: expect.any(String) } },
		});
	});

	it("logs a subagent's own calls and answer, and stops one that runs in the background", async () => {
		const agents = builtInExtensions.filter(({ name }) => name === "agents");
		const long = Array.from({ length: 400 }, (_, line) => `Line ${line + 1} of a long answer.`).join("\n");
		// Every request gets its answer by its last message, so the parent and its subagents may ask in any order.
		const respond = (context: TranscriptContext): AssistantMessage => {
			const last = context.messages.at(-1);
			const call = (name: string, args: JsonObject) =>
				fauxAssistantMessage([fauxToolCall(name, args)], { stopReason: "toolUse" });
			if (last?.role === "toolResult") {
				return fauxAssistantMessage(last.toolName === "read" ? "It says hello." : "Delegated.");
			}
			const prompt = last ? text(last.content) : "";
			if (prompt === "delegate") {
				return call("agent", { description: "Read hello", prompt: "read hello.txt", run_in_background: false });
			}
			if (prompt === "read hello.txt") return call("read", { path: "hello.txt" });
			if (prompt === "delegate in the background") {
				return call("agent", { description: "Take long", prompt: "take your time", run_in_background: true });
			}
			if (prompt === "take your time") return fauxAssistantMessage(long);
			return fauxAssistantMessage("Noted.");
		};
		const { host } = start(
			Array.from({ length: 20 }, () => respond),
			agents,
			fauxProvider({ tokensPerSecond: 100 }),
		);
		const id = await host.create(workspace.id, workspace.folder);
		const view = watch(host, id);
		const agent = (description: string) =>
			view.current().items.find((item) => item.kind === "agent" && item.description === description);
		host.prompt(id, "delegate");
		await vi.waitFor(() => expect(agent("Read hello")).toMatchObject({ status: "done" }), { timeout: 15_000 });
		const done = agent("Read hello")?.id ?? "";
		const log = host.subagentStream(id, done)?.subscribe({ id: 3, send: () => {}, once: () => {} }).snapshot;
		expect(log).toEqual({
			task: "read hello.txt",
			calls: [
				expect.objectContaining({
					step: { kind: "read", path: "hello.txt", lines: null },
					status: "done",
					output: "hello from the file",
				}),
			],
			answer: "It says hello.",
		});
		expect(() => host.stopAgent(id, done)).toThrow("in the background");

		await vi.waitFor(() => expect(view.current().running).toBe(false), { timeout: 10_000 });
		host.prompt(id, "delegate in the background");
		await vi.waitFor(() => expect(agent("Take long")).toMatchObject({ status: "background" }), { timeout: 10_000 });
		host.stopAgent(id, agent("Take long")?.id ?? "");
		await vi.waitFor(() => expect(agent("Take long")).toMatchObject({ status: "cancelled" }), { timeout: 15_000 });
	});

	it.each(["done", "cancelled", "failed"] as const)(
		"publishes a background subagent's %s status while the parent is still answering",
		async (status) => {
			const parent = heldAnswer();
			const child = heldAnswer();
			const parentRequested = vi.fn();
			const childRequested = vi.fn();
			const respond: FauxResponseFactory = (context) => {
				const last = context.messages.at(-1);
				if (last?.role === "toolResult" && last.toolName === "agent") {
					parentRequested();
					return parent.promise;
				}
				if (last?.role === "user" && text(last.content) === "check the file") {
					childRequested();
					return child.promise;
				}
				if (last?.role === "user" && text(last.content) === "delegate") {
					return fauxAssistantMessage(
						[
							fauxToolCall("agent", {
								description: "Check file",
								prompt: "check the file",
								run_in_background: true,
							}),
						],
						{ stopReason: "toolUse" },
					);
				}
				return fauxAssistantMessage("Noted.");
			};
			const { host } = start(
				Array.from({ length: 12 }, () => respond),
				builtInExtensions.filter(({ name }) => name === "agents"),
			);
			const id = await host.create(workspace.id, workspace.folder);
			const view = watch(host, id);
			const snapshot = () => view.events.reduce(applySessionEvent, view.initial);
			const agent = () => snapshot().items.find((item) => item.kind === "agent");
			const notices = () => snapshot().items.filter((item) => item.kind === "notice");
			try {
				host.prompt(id, "delegate");
				await vi.waitFor(
					() => {
						expect(parentRequested).toHaveBeenCalled();
						expect(childRequested).toHaveBeenCalled();
						expect(agent()).toMatchObject({ status: "background" });
					},
					{ timeout: 10_000 },
				);
				if (status === "cancelled") host.stopAgent(id, agent()?.id ?? "");
				child.resolve(
					status === "failed"
						? fauxAssistantMessage("", { stopReason: "error", errorMessage: "Provider unavailable" })
						: fauxAssistantMessage("File checked."),
				);
				await vi.waitFor(() => expect(agent()).toMatchObject({ status, durationMs: expect.any(Number) }), {
					timeout: 10_000,
				});
				expect(snapshot().running).toBe(true);
				expect(notices()).toHaveLength(0);
				const finished = agent();
				parent.resolve(fauxAssistantMessage("Parent answer."));
				await vi.waitFor(() => expect(snapshot().running).toBe(false), { timeout: 10_000 });
				expect(notices()).toHaveLength(1);
				expect(agent()).toEqual(finished);
			} finally {
				child.resolve(fauxAssistantMessage("File checked."));
				parent.resolve(fauxAssistantMessage("Parent answer."));
			}
		},
		30_000,
	);

	it("answers a side question from a copy of the conversation on the fast model, and Clear forgets it", async () => {
		writeFileSync(
			join(root, "agent", "settings.json"),
			JSON.stringify({ defaultProvider: "faux", defaultModel: "faux-1", fastModel: "faux/faux-fast" }),
		);
		const respond: FauxResponseFactory = (context, _options, _state, model) => {
			const asked = context.messages.flatMap((message) => (message.role === "user" ? [text(message.content)] : []));
			if (asked.at(-1) === "What is my number?") {
				const told = asked.find((said) => said.startsWith("My number is"));
				return fauxAssistantMessage(`${model.id}: ${told ?? "you never said"}`);
			}
			return fauxAssistantMessage("Noted.");
		};
		const faux = fauxProvider({ models: [{ id: "faux-1" }, { id: "faux-fast" }] });
		const { host } = start(
			Array.from({ length: 10 }, () => respond),
			[],
			faux,
		);
		const id = await host.create(workspace.id, workspace.folder);
		const view = watch(host, id);
		host.prompt(id, "My number is 42.");
		await vi.waitFor(() => expect(shown(view.current()).at(-1)).toMatchObject({ text: "Noted." }), {
			timeout: 10_000,
		});
		const items = view.current().items.length;

		const side = host.sideStream(id);
		if (!side) throw new Error("No side task.");
		const events: SideTaskEvent[] = [];
		const initial = side.subscribe({
			id: 4,
			send: (_channel, message) => events.push((message as { event: SideTaskEvent }).event),
			once: () => {},
		}).snapshot;
		expect(initial).toEqual({ items: [], running: false, model: "faux-fast" });
		await host.sideSend(id, "What is my number?");
		const current = () => events.reduce(applySideTaskEvent, initial);
		await vi.waitFor(() => expect(current().items.at(-1)?.kind).toBe("actions"), { timeout: 10_000 });
		expect(current().items.filter((item) => item.kind === "user" || item.kind === "text")).toMatchObject([
			{ kind: "user", text: "What is my number?" },
			{ kind: "text", text: "faux-fast: My number is 42." },
		]);
		// The session itself never heard the question.
		expect(view.current().items).toHaveLength(items);
		host.sideClear(id);
		expect(current()).toEqual({ items: [], running: false, model: "faux-fast" });
	});
});

/** A shell in a pseudoterminal that prints `$ `, echoes each command line and answers `echo` commands. */
const fakeShell: SpawnPty = () => {
	const listeners = new Set<(data: string) => void>();
	const emit = (data: string) => {
		for (const listener of listeners) listener(data);
	};
	const pty: Pty = {
		onData: (listener) => listeners.add(listener),
		onExit: () => {},
		write: (data) => {
			if (!data.endsWith("\r")) return;
			const command = data.slice(0, -1);
			const said = /^echo (.+)$/.exec(command)?.[1];
			setTimeout(() => emit(`${command}\r\n${said ? `${said}\r\n` : ""}$ `), 20);
		},
		resize: () => {},
		kill: () => {},
	};
	setTimeout(() => emit("$ "), 10);
	return pty;
};

describe("SessionHost terminal", () => {
	it("asks before terminal_run in Ask mode, runs it in a new tab with the Terminal pane, and terminal_read reads it", async () => {
		let tabName = "";
		const call = (name: string, args: JsonObject) =>
			fauxAssistantMessage([fauxToolCall(name, args)], { stopReason: "toolUse" });
		const { host } = start(
			[
				call("terminal_run", { command: "echo hello from the tab" }),
				fauxAssistantMessage("Ran it."),
				() => call("terminal_read", { tab: tabName }),
				fauxAssistantMessage("Read it."),
			],
			approvals,
			undefined,
			true,
			fakeShell,
		);
		const id = await host.create(workspace.id, workspace.folder);
		const view = watch(host, id);
		host.setApprovalMode(id, "default");
		host.openPane(id, "side-task");
		host.prompt(id, "run it in the terminal");
		const decision = await opened(view);
		// Until the SDK knows the tool runs a shell command (C28), it asks as for any other tool, without "always",
		// which would allow every later command.
		expect(decision).toMatchObject({
			kind: "approval",
			approval: {
				kind: "tool-call",
				toolName: "terminal_run",
				subject: { kind: "tool", input: expect.stringContaining("echo hello from the tab") },
				remember: null,
			},
		});
		expect(view.current().terminals.tabs).toEqual([]);
		host.answerDecision(id, decision.id, { kind: "approval", answer: { kind: "once" } });
		await vi.waitFor(() => expect(shown(view.current()).at(-1)).toMatchObject({ text: "Ran it." }), {
			timeout: 10_000,
		});
		const { tabs, active, unseen } = view.current().terminals;
		tabName = tabs[0]?.name ?? "";
		expect(tabs).toEqual([
			{
				kind: "shell",
				id: "t1",
				name: expect.stringMatching(/^\S+ 1$/),
				shell: expect.any(String),
				status: { kind: "running" },
				openedBy: "diffra",
			},
		]);
		// The user had Side task on screen: Diffra's tab waits behind it in the strip, with a dot.
		expect({ active, unseen }).toEqual({ active: "t1", unseen: ["t1"] });
		expect(view.current().panel).toMatchObject({
			tabs: [{ kind: "side-task" }, { kind: "terminal", id: "t1" }],
			active: "side-task",
			unseen: ["terminal:t1"],
		});
		const run = shown(view.current()).find((item) => item.kind === "tool");
		expect(run).toMatchObject({
			step: { kind: "terminal-run", tab: tabName, command: "echo hello from the tab" },
			status: "done",
			output: `Ran in ${tabName}; the prompt is back. Output:\nhello from the tab`,
		});

		host.prompt(id, "read the tab");
		await vi.waitFor(() => expect(shown(view.current()).at(-1)).toMatchObject({ text: "Read it." }), {
			timeout: 10_000,
		});
		// terminal_read only reads: it never asks.
		expect(view.current().decisions).toEqual([]);
		expect(
			shown(view.current())
				.filter((item) => item.kind === "tool")
				.at(-1),
		).toMatchObject({
			step: { kind: "terminal-read", tab: tabName, lines: 40 },
			status: "done",
			output: "$ echo hello from the tab\nhello from the tab\n$",
		});
		expect(view.events.reduce(applySessionEvent, view.initial)).toEqual(view.current());
	});

	it("opens the Terminal pane with a tab, streams a tab's output, and ends the tabs with the session", async () => {
		const killed: string[] = [];
		const spawn: SpawnPty = (shell, options) => {
			const pty = fakeShell(shell, options);
			return { ...pty, kill: () => killed.push(shell.kind) };
		};
		const { host } = start([], [], undefined, true, spawn);
		const id = await host.create(workspace.id, workspace.folder);
		const view = watch(host, id);
		expect(host.terminalShells(id).length).toBeGreaterThan(0);
		host.openPane(id, "terminal");
		const tab = view.current().terminals.tabs[0];
		expect(tab).toMatchObject({ kind: "shell", id: "t1", openedBy: "user" });
		expect(view.current().terminals).toMatchObject({ active: "t1", unseen: [] });
		// Opening the pane again shows the tab it has.
		host.openPane(id, "terminal");
		expect(view.current().terminals.tabs).toHaveLength(1);
		expect(view.current().panel).toMatchObject({ shown: true, tabs: [{ kind: "terminal", id: "t1" }] });
		const stream = host.terminalStream(id, "t1");
		if (!stream) throw new Error("No terminal stream.");
		const received: string[] = [];
		const window: StreamTarget = {
			id: 3,
			send: (_channel, message) => {
				const output = (message as { event: { kind: string; data?: string } }).event;
				if (output.kind === "data") received.push(output.data ?? "");
			},
			once: () => {},
		};
		await vi.waitFor(() => expect(stream.subscribe(window).snapshot).toBe("$ "));
		host.writeTerminal(id, "t1", "echo typed\r");
		await vi.waitFor(() => expect(received.join("")).toContain("typed\r\n$ "));
		expect(host.terminalStream(id, "nope")).toBeUndefined();
		// A new tab goes after the last and shows; closing the tab on screen shows its neighbor in the strip.
		host.openPane(id, "changes");
		expect(host.openTerminal(id, null)).toBe("t2");
		expect(view.current().panel).toMatchObject({
			tabs: [{ kind: "terminal", id: "t1" }, { kind: "changes" }, { kind: "terminal", id: "t2" }],
			active: "terminal:t2",
		});
		host.selectTab(id, { kind: "terminal", id: "t1" });
		expect(view.current().terminals.active).toBe("t1");
		expect(host.closeTab(id, { kind: "terminal", id: "t1" })).toMatchObject({
			tabs: [{ kind: "changes" }, { kind: "terminal", id: "t2" }],
			active: "changes",
		});
		expect(killed).toHaveLength(1);
		expect(view.current().terminals.tabs).toMatchObject([{ id: "t2" }]);
		expect(view.events.reduce(applySessionEvent, view.initial)).toEqual(view.current());
		await host.close(id);
		expect(killed).toHaveLength(2);
	});

	it("opens a shell step's output without spawning a shell, and drops its tab if the step leaves the branch", async () => {
		const spawn = vi.fn<SpawnPty>(() => {
			throw new Error("Unexpected shell");
		});
		const { host } = start(
			[
				() => fauxAssistantMessage("First reply."),
				() => fauxAssistantMessage([fauxToolCall("bash", { command: "echo one" })], { stopReason: "toolUse" }),
				() => fauxAssistantMessage("Printed."),
			],
			[],
			undefined,
			true,
			spawn,
		);
		const id = await host.create(workspace.id, workspace.folder);
		const view = watch(host, id);
		host.prompt(id, "first idea");
		await vi.waitFor(() => {
			expect(shown(view.current()).at(-1)).toMatchObject({ text: "First reply." });
			expect(view.current().running).toBe(false);
		});
		host.prompt(id, "second idea");
		await vi.waitFor(() => {
			expect(shown(view.current()).at(-1)).toMatchObject({ text: "Printed." });
			expect(view.current().running).toBe(false);
		});
		const step = view.current().items.find((item) => item.kind === "tool");
		if (!step) throw new Error("No shell step.");
		const source = { kind: "step", id: step.id } as const;
		const tabId = `step:${step.id}`;
		expect(view.current().panel).toMatchObject({ shown: false, tabs: [] });
		host.showCommand(id, source);
		host.showCommand(id, source);
		expect(view.current().terminals).toEqual({
			tabs: [{ kind: "command", id: tabId, source, name: "echo one" }],
			active: tabId,
			unseen: [],
		});
		expect(() => host.writeTerminal(id, tabId, "not a shell")).toThrow("No shell tab");
		const before = host.tree(id).entries.find((entry) => entry.kind === "user" && entry.text === "second idea");
		if (!before) throw new Error("No branch point.");
		await host.navigateTree(id, before.id, null);
		expect(view.current().panel).toMatchObject({ shown: false, tabs: [] });
		expect(() => host.showCommand(id, source)).toThrow("on this branch");
		expect(spawn).not.toHaveBeenCalled();
	});

	it("tracks a background command without a tab, and opens its read-only tab on request", async () => {
		const { host } = start([
			fauxAssistantMessage([fauxToolCall("bash", { command: "echo started; sleep 30", run_in_background: true })], {
				stopReason: "toolUse",
			}),
			fauxAssistantMessage("Started."),
		]);
		const id = await host.create(workspace.id, workspace.folder);
		const view = watch(host, id);
		host.prompt(id, "start it");
		await vi.waitFor(() => expect(view.current().commands).toMatchObject([{ status: "running" }]), {
			timeout: 10_000,
		});
		const commandId = view.current().commands[0]?.id ?? "";
		const source = { kind: "background", id: commandId } as const;
		const tab = { kind: "command", id: `command:${commandId}`, source, name: "echo started; sleep 30" };
		expect(view.current().terminals).toEqual({ tabs: [], active: null, unseen: [] });
		expect(view.current().panel).toMatchObject({ shown: false, tabs: [], unseen: [] });
		const strip = { kind: "terminal", id: tab.id };
		host.showCommand(id, source);
		host.closeTab(id, { kind: "terminal", id: tab.id });
		expect(view.current().terminals.tabs).toEqual([]);
		expect(view.current().panel.tabs).toEqual([]);
		expect(view.current().commands[0]?.status).toBe("running");
		host.showCommand(id, source);
		host.showCommand(id, source);
		expect(view.current().terminals).toEqual({ tabs: [tab], active: tab.id, unseen: [] });
		expect(view.current().panel).toMatchObject({
			shown: true,
			active: `terminal:${tab.id}`,
			tabs: [strip],
			unseen: [],
		});
		host.stopCommand(id, commandId);
		expect(view.events.reduce(applySessionEvent, view.initial)).toEqual(view.current());
	});
});

describe("SessionHost changes", () => {
	const text = (content: string | ReadonlyArray<{ type: string; text?: string }>) =>
		typeof content === "string" ? content : content.map((part) => part.text ?? "").join("");

	it("drafts a commit message on the fast model, outside the conversation, and knows the last turn's files", async () => {
		writeFileSync(
			join(root, "agent", "settings.json"),
			JSON.stringify({ defaultProvider: "faux", defaultModel: "faux-1", fastModel: "faux/faux-fast" }),
		);
		const respond: FauxResponseFactory = (context, _options, _state, model) => {
			const system = context.messages.find((message) => message.role === "system");
			if (system && text(system.content) === COMMIT_MESSAGE_PROMPT) {
				const asked = text(context.messages.findLast((message) => message.role === "user")?.content ?? "");
				return fauxAssistantMessage(`${model.id}: ${asked.includes("todo.done") ? "fix: list done todos" : "?"}`);
			}
			if (context.messages.at(-1)?.role === "toolResult") return fauxAssistantMessage("Written.");
			return fauxAssistantMessage([fauxToolCall("write", { path: "todo.txt", content: "done\n" })], {
				stopReason: "toolUse",
			});
		};
		const faux = fauxProvider({ models: [{ id: "faux-1" }, { id: "faux-fast" }] });
		const { host } = start(
			Array.from({ length: 10 }, () => respond),
			[],
			faux,
		);
		const id = await host.create(workspace.id, workspace.folder);
		const view = watch(host, id);
		expect(host.lastTurnFiles(id)).toEqual([]);
		host.prompt(id, "write the todo file");
		await vi.waitFor(() => expect(view.current().items.some((item) => item.kind === "turn_files")).toBe(true), {
			timeout: 10_000,
		});
		expect(host.lastTurnFiles(id)).toEqual([join(workspace.folder, "todo.txt")]);
		const items = view.current().items.length;
		const message = await host.draftCommitMessage(id, {
			stat: " todo.txt | 1 +",
			diff: "+todo.done",
			recent: [],
		});
		expect(message).toBe("faux-fast: fix: list done todos");
		expect(view.current().items).toHaveLength(items);
	});

	// A 1×1 PNG, as the SDK decodes images before the model sees them.
	const PIXEL = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

	it("replays designs the tools wrote, opens the Design tab, undoes a turn's designs and sends comments with images", async () => {
		const deck = "<section data-slide><h1>One</h1></section>";
		const { host } = start([
			() =>
				fauxAssistantMessage(
					[
						fauxToolCall("design_write", { name: "pitch", title: "Pitch", kind: "deck", html: deck }),
						fauxToolCall("design_edit", { name: "pitch", edits: [{ oldText: "One", newText: "Uno" }] }),
						fauxToolCall("design_edit", { name: "pitch", edits: [{ oldText: "missing", newText: "x" }] }),
					],
					{ stopReason: "toolUse" },
				),
			() => fauxAssistantMessage("Drew it."),
			() => fauxAssistantMessage([fauxToolCall("design_read", { name: "pitch" })], { stopReason: "toolUse" }),
			() => fauxAssistantMessage("Read it."),
			() => fauxAssistantMessage("Will do."),
		]);
		const id = await host.create(workspace.id, workspace.folder);
		const view = watch(host, id);
		host.prompt(id, "make a deck");
		await vi.waitFor(() => expect(shown(view.current()).at(-1)).toMatchObject({ text: "Drew it." }), {
			timeout: 10_000,
		});
		const designs = view.current().designs;
		expect(designs.designs).toEqual([
			expect.objectContaining({ name: "pitch", kind: "deck", slides: 1, viewports: [] }),
		]);
		expect(host.design(id, "pitch").html).toBe("<section data-slide><h1>Uno</h1></section>");
		expect(view.current().panel.tabs).toContainEqual({ kind: "design" });
		expect(designs.token).not.toBe("");
		expect(host.designSession(designs.token)?.designs.get("pitch")?.title).toBe("Pitch");
		expect(host.designSession("other")).toBeUndefined();
		const turnId = designs.undoTurn ?? "";
		expect(host.undoPreview(id, turnId)).toMatchObject({ files: [], designs: [{ name: "pitch", blocked: false }] });

		host.prompt(id, "read it");
		await vi.waitFor(() => expect(shown(view.current()).at(-1)).toMatchObject({ text: "Read it." }), {
			timeout: 10_000,
		});
		expect(await host.undoTurn(id, turnId)).toEqual({ kind: "undone" });
		expect(view.current().designs.designs).toEqual([]);
		expect(view.current().designs.undoTurn).toBeNull();
		expect(await host.undoTurn(id, turnId)).toMatchObject({ kind: "refused", reason: "already-undone" });

		// A design comment needs a design and an artboard it has.
		host.putDesigns(
			id,
			[{ name: "home", title: "Home", kind: "prototype", html: "<h1>x</h1>", viewports: ["phone"] }],
			{},
			"in",
		);
		const comment = {
			design: "home",
			board: { kind: "viewport" as const, viewport: "phone" as const },
			selector: "h1",
			html: "<h1>x</h1>",
			text: "Bigger.",
			images: [{ mimeType: "image/png" as const, data: PIXEL }],
		};
		expect(() => host.addDesignComment(id, { ...comment, board: { kind: "viewport", viewport: "desktop" } })).toThrow(
			"no artboard",
		);
		host.addDesignComment(id, comment);
		const saved = view.current().comments[0];
		expect(saved).toMatchObject({ kind: "design", design: "home", selector: "h1", sent: false });
		const imageId = saved?.kind === "design" ? (saved.images[0]?.id ?? "") : "";
		expect(host.image(id, imageId).data).toBe(PIXEL);
		host.sendComments(id);
		await vi.waitFor(() => expect(shown(view.current()).at(-1)).toMatchObject({ text: "Will do." }), {
			timeout: 10_000,
		});
		const sent = shown(view.current()).findLast((item) => item.kind === "user");
		expect(sent).toMatchObject({ text: expect.stringContaining("Design home (phone), element `h1`") });
		expect(sent?.kind === "user" && sent.images).toHaveLength(1);
		expect(view.events.reduce(applySessionEvent, view.initial)).toEqual(view.current());
	});

	it("gives a run's designs to the turn that started it, not to a steering or follow-up message", async () => {
		const write = (name: string) =>
			fauxToolCall("design_write", { name, title: name, kind: "prototype", html: "<h1>x</h1>" });
		const answers = () => [
			() => fauxAssistantMessage(SLOW),
			() => fauxAssistantMessage([write("home")], { stopReason: "toolUse" }),
			() => fauxAssistantMessage([write("about")], { stopReason: "toolUse" }),
			() => fauxAssistantMessage("Drew both."),
		];
		for (const queued of ["steer", "followUp"] as const) {
			const { host } = start(answers(), [], fauxProvider({ tokensPerSecond: 60 }));
			const id = await host.create(workspace.id, workspace.folder);
			const view = watch(host, id);
			host.prompt(id, "start");
			await vi.waitFor(() => expect(host.list()[0]?.state).toBe("running"), { timeout: 10_000 });
			if (queued === "steer") host.prompt(id, "now");
			else host.followUp(id, "later");
			await vi.waitFor(() => expect(host.list()[0]?.state).toBe("idle"), { timeout: 20_000 });
			// Both tools' results name the message that started the run: the same turn for both designs, and not the
			// message queued in between.
			const branch = host.agentSession(id).sessionManager.getBranch();
			const started = branch.find((entry) => entry.type === "message" && entry.message.role === "user");
			const queuedEntry = branch.find(
				(entry) =>
					entry.type === "message" &&
					entry.message.role === "user" &&
					JSON.stringify(entry.message.content).includes(queued === "steer" ? "now" : "later"),
			);
			const turns = branch.flatMap((entry) => {
				if (entry.type !== "message" || entry.message.role !== "toolResult") return [];
				const details: unknown = entry.message.details;
				const turnId =
					typeof details === "object" && details !== null
						? new Map(Object.entries(details)).get("turnId")
						: undefined;
				return entry.message.toolName === "design_write" && typeof turnId === "string" ? [turnId] : [];
			});
			expect(turns).toEqual([started?.id, started?.id]);
			expect(queuedEntry?.id).not.toBe(started?.id);
			expect(view.current().designs.designs.map((design) => design.name)).toEqual(["home", "about"]);
			const turnId = view.current().designs.undoTurn ?? "";
			expect(turnId).toBe(started?.id);
			expect(await host.undoTurn(id, turnId)).toEqual({ kind: "undone" });
			expect(view.current().designs.designs).toEqual([]);
			await host.close(id);
		}
	}, 40_000);

	it("keeps review comments with the session and sends the unsent ones as one message", async () => {
		const { host } = start(Array.from({ length: 4 }, () => fauxAssistantMessage("Will do.")));
		const id = await host.create(workspace.id, workspace.folder);
		const view = watch(host, id);
		const comment = (path: string, line: number, said: string) => ({
			kind: "diff" as const,
			path,
			side: "new" as const,
			start: line,
			end: line,
			text: said,
			code: [`code at ${line}`],
		});
		host.addComment(id, comment("shell/Layout.tsx", 22, "Use the keybinding registry."));
		host.addComment(id, comment("shell/Layout.tsx", 23, "Name it PanelDock."));
		host.addComment(id, comment("theme.ts", 4, "Drop this."));
		const third = view.current().comments[2]?.id ?? "";
		host.removeComment(id, third);
		expect(view.current().comments.map((saved) => [saved.kind === "diff" && saved.end, saved.sent])).toEqual([
			[22, false],
			[23, false],
		]);
		host.sendComments(id);
		await vi.waitFor(() => expect(shown(view.current()).at(-1)).toMatchObject({ text: "Will do." }), {
			timeout: 10_000,
		});
		expect(shown(view.current()).find((item) => item.kind === "user")).toMatchObject({
			text: [
				"2 review comments · Layout.tsx",
				"shell/Layout.tsx:22\n> code at 22\nUse the keybinding registry.",
				"shell/Layout.tsx:23\n> code at 23\nName it PanelDock.",
			].join("\n\n"),
		});
		expect(view.current().comments.every((saved) => saved.sent)).toBe(true);
		expect(() => host.sendComments(id)).toThrow("no comments to send");
		expect(view.events.reduce(applySessionEvent, view.initial)).toEqual(view.current());
	});
});

describe("SessionHost files", () => {
	const showFile = (args: JsonObject) =>
		fauxAssistantMessage([fauxToolCall("show_pane", { pane: "files", ...args })], { stopReason: "toolUse" });

	it("shows the file Diffra points to with show_pane in a tab of its own, behind the tab the user has on screen", async () => {
		writeFileSync(join(workspace.folder, "notes.md"), "one\ntwo\n");
		writeFileSync(join(root, "outside.txt"), "not for the pane");
		const { host } = start([
			showFile({ path: "hello.txt", line: 1 }),
			fauxAssistantMessage("It is in Files."),
			showFile({ path: "notes.md", line: 2, end_line: 3 }),
			fauxAssistantMessage("That one too."),
			showFile({ path: "../outside.txt" }),
			fauxAssistantMessage("Refused."),
		]);
		const id = await host.create(workspace.id, workspace.folder);
		const view = watch(host, id);
		expect(view.initial.files).toEqual({ open: [] });
		host.openPane(id, "side-task");
		host.prompt(id, "show me hello.txt");
		await vi.waitFor(() => expect(shown(view.current()).at(-1)).toMatchObject({ text: "It is in Files." }), {
			timeout: 10_000,
		});
		// The user had Side task on screen: the file's tab waits behind it with a dot, at Diffra's line.
		expect(view.current().panel).toMatchObject({
			tabs: [{ kind: "side-task" }, { kind: "file", path: "hello.txt" }],
			active: "side-task",
			unseen: ["file:hello.txt"],
		});
		expect(view.current().files).toEqual({ open: [{ path: "hello.txt", lines: { start: 1, end: 1 }, seq: 1 }] });
		expect(shown(view.current()).find((item) => item.kind === "tool")).toMatchObject({
			status: "done",
			output: "The Files pane shows hello.txt at line 1 in the user's side panel.",
		});

		// The user reads that file, in the tab it has: Diffra's next file opens in a tab of its own behind it.
		host.openFile(id, "hello.txt", null);
		expect(view.current().panel).toMatchObject({ active: "file:hello.txt", unseen: [] });
		expect(view.current().panel.tabs).toHaveLength(2);
		host.prompt(id, "and notes.md");
		await vi.waitFor(() => expect(shown(view.current()).at(-1)).toMatchObject({ text: "That one too." }), {
			timeout: 10_000,
		});
		expect(view.current().files).toEqual({
			open: [
				{ path: "hello.txt", lines: null, seq: 2 },
				{ path: "notes.md", lines: { start: 2, end: 3 }, seq: 3 },
			],
		});
		expect(view.current().panel).toMatchObject({
			tabs: [{ kind: "side-task" }, { kind: "file", path: "hello.txt" }, { kind: "file", path: "notes.md" }],
			active: "file:hello.txt",
			unseen: ["file:notes.md"],
		});
		// Closing a file's tab takes it off the open files.
		host.closeTab(id, { kind: "file", path: "notes.md" });
		expect(view.current().files.open).toMatchObject([{ path: "hello.txt" }]);

		// A path outside the session's folder fails the call and changes nothing.
		host.prompt(id, "show the other one");
		await vi.waitFor(() => expect(shown(view.current()).at(-1)).toMatchObject({ text: "Refused." }), {
			timeout: 10_000,
		});
		expect(
			shown(view.current())
				.filter((item) => item.kind === "tool")
				.at(-1),
		).toMatchObject({ status: "failed", output: expect.stringContaining("outside the session's folder") });
		expect(view.current().files.open).toMatchObject([{ path: "hello.txt" }]);
		expect(() => host.openFile(id, "../outside.txt", null)).toThrow("outside the session's folder");
		expect(() => host.openFile(id, ".", null)).toThrow("is a folder");
		expect(view.events.reduce(applySessionEvent, view.initial)).toEqual(view.current());
	});

	it("watches the session's folder only while a window follows its changes", async () => {
		const { host } = start([]);
		const id = await host.create(workspace.id, workspace.folder);
		const stream = host.filesStream(id);
		if (!stream) throw new Error("No files stream.");
		const events: unknown[] = [];
		const window: StreamTarget = {
			id: 7,
			send: (_channel, message) => events.push((message as { event: unknown }).event),
			once: () => {},
		};
		expect(host.files(id).watching).toBe(false);
		expect(stream.subscribe(window).snapshot).toEqual({ folder: workspace.folder, watching: true });
		writeFileSync(join(workspace.folder, "new.txt"), "new");
		await vi.waitFor(() => expect(events).toContainEqual({ kind: "changed", paths: ["new.txt"] }), {
			timeout: 5000,
		});
		stream.unsubscribe(7);
		expect(host.files(id).watching).toBe(false);
	});

	it("opens a terminal editor in a Terminal tab, its shell reading the file from the environment", async () => {
		const spawned: Array<{ args: string[]; env: Record<string, string | undefined> }> = [];
		const spawn: SpawnPty = (shell, options) => {
			spawned.push({ args: shell.args, env: options.env });
			return fakeShell(shell, options);
		};
		const { host } = start([], [], undefined, true, spawn);
		const id = await host.create(workspace.id, workspace.folder);
		const view = watch(host, id);
		const file = join(workspace.folder, "hello.txt");
		host.openEditorTab(id, { kind: "terminal", name: "nano", command: "nano", args: ["+3"], target: file });
		expect(view.current().terminals.tabs).toMatchObject([{ kind: "shell", name: "nano", openedBy: "user" }]);
		expect(view.current().panel).toMatchObject({ shown: true, active: "terminal:t1" });
		const command = spawned[0]?.args.at(-1) ?? "";
		expect(command).toMatch(/^(& )?nano '\+3' (")?\$(env:)?DIFFRA_EDITOR_TARGET(")?$/);
		expect(command).not.toContain("hello.txt");
		expect(spawned[0]?.env.DIFFRA_EDITOR_TARGET).toBe(file);
	});
});

describe("SessionHost extensions", () => {
	it("lists what a session's extensions report, each once: a failed load, a handler's error and terminal-only UI", async () => {
		const broken: InlineExtension = {
			name: "broken",
			factory: () => {
				throw new Error("no luck");
			},
		};
		const vimMode: InlineExtension = {
			name: "vim-mode",
			factory: (diffra) => {
				diffra.registerCommand("vim", {
					handler: async (_args, ctx) => {
						ctx.ui.setEditorComponent(() => {
							throw new Error("The desktop never calls it.");
						});
						ctx.ui.setEditorComponent(() => {
							throw new Error("The desktop never calls it.");
						});
					},
				});
				diffra.on("before_agent_start", () => {
					throw new Error("Cannot read properties of undefined");
				});
			},
		};
		const { host } = start([fauxAssistantMessage("Hello.")], [broken, vimMode]);
		const id = await host.create(workspace.id, workspace.folder);
		const view = watch(host, id);
		host.prompt(id, "/vim");
		host.prompt(id, "Hi");
		await vi.waitFor(() => expect(view.current().running).toBe(false));
		await vi.waitFor(() => expect(host.issues(null)).toHaveLength(3));
		expect(host.issues(workspace.folder)).toEqual([
			{ kind: "load-error", path: expect.stringContaining("broken"), error: expect.stringContaining("no luck") },
			{ kind: "desktop", what: "editor", key: null },
			{
				kind: "runtime-error",
				path: expect.stringContaining("vim-mode"),
				event: "before_agent_start",
				error: "Cannot read properties of undefined",
				stack: expect.any(String),
			},
		]);
		expect(host.issues(join(root, "elsewhere"))).toEqual([]);
	});

	it("reports a prompt template that two scopes name alike as a conflict", async () => {
		for (const folder of [join(root, "agent", "prompts"), join(workspace.folder, ".diffra", "prompts")]) {
			mkdirSync(folder, { recursive: true });
			writeFileSync(join(folder, "review.md"), "Review the changes.");
		}
		const { host } = start([]);
		await host.create(workspace.id, workspace.folder);
		expect(host.issues(null)).toEqual([{ kind: "conflict", text: expect.stringContaining("review") }]);
	});

	it("knows the MCP tools a session registered and whether codemode reaches them, and reloads idle sessions", async () => {
		const server: InlineExtension = (diffra) => {
			diffra.registerTool({
				name: "mcp__local_echo__echo",
				label: "echo",
				description: "Echoes",
				parameters: Type.Object({}),
				exposure: "codemode",
				namespace: { name: "mcp__local_echo", aliases: ["local-echo"] },
				execute: async () => ({ content: [{ type: "text", text: "echo" }], details: undefined }),
			});
		};
		const { host } = start([], [server]);
		const id = await host.create(workspace.id, workspace.folder);
		expect(host.mcpState(id)).toEqual({
			tools: [{ namespace: "mcp__local_echo", exposure: "codemode" }],
			indirect: false,
		});
		expect(host.sessionsIn(workspace.folder).map((session) => session.id)).toEqual([id]);
		expect(await host.reloadResources(workspace.folder)).toEqual({ reloaded: 1, busy: 0 });
		expect(await host.reloadResources(join(root, "elsewhere"))).toEqual({ reloaded: 0, busy: 0 });
		expect(host.mcpState(id).tools).toHaveLength(1);
	});

	it("reloads a session that runs once it settles, once for every change made meanwhile", async () => {
		const { host } = start([fauxAssistantMessage(SLOW)], [], fauxProvider({ tokensPerSecond: 20 }));
		const id = await host.create(workspace.id, workspace.folder);
		const view = watch(host, id);
		const reload = vi.spyOn(host.agentSession(id), "reload");
		host.prompt(id, "go");
		await vi.waitFor(() => expect(view.current().running).toBe(true));
		expect(await host.reloadResources(workspace.folder)).toEqual({ reloaded: 0, busy: 1 });
		expect(await host.reloadResources(null)).toEqual({ reloaded: 0, busy: 1 });
		expect(reload).not.toHaveBeenCalled();
		await vi.waitFor(() => expect(view.current().running).toBe(false), { timeout: 20_000 });
		await vi.waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
		expect(host.list()[0]?.state).toBe("idle");
	});

	it("reloads once more for changes made while a reload runs, never two at a time", async () => {
		const { host } = start([]);
		const id = await host.create(workspace.id, workspace.folder);
		const session = host.agentSession(id);
		const original = session.reload.bind(session);
		let running = 0;
		let most = 0;
		const reload = vi.spyOn(session, "reload").mockImplementation(async (options) => {
			running += 1;
			most = Math.max(most, running);
			try {
				await original(options);
			} finally {
				running -= 1;
			}
		});
		const results = await Promise.all([
			host.reloadResources(null),
			host.reloadResources(workspace.folder),
			host.reloadResources(null),
		]);
		expect(results).toEqual([
			{ reloaded: 1, busy: 0 },
			{ reloaded: 1, busy: 0 },
			{ reloaded: 1, busy: 0 },
		]);
		expect(reload).toHaveBeenCalledTimes(2);
		expect(most).toBe(1);
		await host.reloadResources(null);
		expect(reload).toHaveBeenCalledTimes(3);
	});
});

describe("SessionHost session tools", () => {
	const text = (content: string | ReadonlyArray<{ type: string; text?: string }>) =>
		typeof content === "string" ? content : content.map((part) => part.text ?? "").join("");

	it("reads the tree with labels, and moves to another point with or without a branch summary", async () => {
		const respond: FauxResponseFactory = (context) => {
			const system = context.messages.find((message) => message.role === "system");
			if (system && text(system.content).startsWith("You are a context summarization assistant")) {
				return fauxAssistantMessage("## Goal\nTried the second idea.");
			}
			const last = context.messages.findLast((message) => message.role === "user");
			return fauxAssistantMessage(`Echo: ${last ? text(last.content) : ""}`);
		};
		const { host } = start(Array.from({ length: 10 }, () => respond));
		const id = await host.create(workspace.id, workspace.folder);
		const view = watch(host, id);
		host.prompt(id, "first idea");
		await vi.waitFor(() => expect(shown(view.current()).at(-1)).toMatchObject({ text: "Echo: first idea" }), {
			timeout: 10_000,
		});
		await vi.waitFor(() => expect(view.current().running).toBe(false));
		host.prompt(id, "second idea");
		await vi.waitFor(() => expect(shown(view.current()).at(-1)).toMatchObject({ text: "Echo: second idea" }), {
			timeout: 10_000,
		});
		await vi.waitFor(() => expect(view.current().running).toBe(false));

		const tree = host.tree(id);
		expect(tree).toMatchObject({ filter: "default", skipSummaryQuestion: false });
		const users = tree.entries.filter((entry) => entry.kind === "user");
		expect(users.map((entry) => (entry.kind === "user" ? entry.text : ""))).toEqual(["first idea", "second idea"]);
		const second = users[1];
		if (!second) throw new Error("No second message.");
		host.setLabel(id, second.id, "idea-2");
		expect(host.tree(id).entries.find((entry) => entry.id === second.id)).toMatchObject({
			label: "idea-2",
			labelAt: expect.any(Number),
		});
		expect(host.entryText(id, second.id)).toBe("second idea");

		// Back to before the second message: its text comes back for the box, and the transcript ends before it.
		expect(await host.navigateTree(id, second.id, null)).toEqual({ kind: "moved", text: "second idea" });
		const texts = shown(view.current()).map((item) =>
			item.kind === "text" || item.kind === "user" ? item.text : item.kind,
		);
		expect(texts).toEqual(["first idea", "Echo: first idea"]);
		const leaf = host.tree(id).leafId;
		expect(await host.navigateTree(id, leaf ?? "", null)).toEqual({ kind: "here" });

		// A new message makes a second branch; going back to the second reply summarizes the branch it leaves, and the
		// summary is a row where the session now is.
		host.prompt(id, "third idea");
		await vi.waitFor(() => expect(shown(view.current()).at(-1)).toMatchObject({ text: "Echo: third idea" }), {
			timeout: 10_000,
		});
		await vi.waitFor(() => expect(view.current().running).toBe(false));
		const reply = host
			.tree(id)
			.entries.find((entry) => entry.kind === "assistant" && entry.text === "Echo: second idea");
		expect(await host.navigateTree(id, reply?.id ?? "", { instructions: null })).toEqual({
			kind: "moved",
			text: null,
		});
		expect(view.current().items.find((item) => item.kind === "summary")).toMatchObject({
			source: "branch",
			text: expect.stringContaining("Tried the second idea."),
		});
		expect(host.tree(id).entries.some((entry) => entry.kind === "branch-summary")).toBe(true);
		expect(host.doubleEscape(id)).toBe("tree");
	});

	it("follows a goal through its status line: active, checking, complete with the objective it was set with", async () => {
		const goals = builtInExtensions.filter(({ name }) => name === "goals");
		const respond: FauxResponseFactory = (context) => {
			const system = context.messages.find((message) => message.role === "system");
			if (system && text(system.content).startsWith("You are the independent verifier of a Goal")) {
				return fauxAssistantMessage(JSON.stringify({ decision: "accept", reason: "The listing shows it." }));
			}
			const last = context.messages.at(-1);
			if (last?.role === "toolResult") return fauxAssistantMessage("Proposed.");
			if (last && text(last.content).startsWith("Continue working on the active Goal.")) {
				return fauxAssistantMessage([fauxToolCall("update_goal", { status: "complete", reason: "ls shows it." })], {
					stopReason: "toolUse",
				});
			}
			return fauxAssistantMessage("Noted.");
		};
		const { host } = start(
			Array.from({ length: 20 }, () => respond),
			goals,
		);
		const id = await host.create(workspace.id, workspace.folder);
		const view = watch(host, id);
		expect(view.current().goal).toEqual({ kind: "none" });
		host.goal(id, { kind: "set", objective: "List the folder" });
		await vi.waitFor(() =>
			expect(view.current().goal).toMatchObject({ kind: "goal", status: "active", objective: "List the folder" }),
		);
		await vi.waitFor(
			() =>
				expect(view.current().goal).toEqual({
					kind: "goal",
					status: "complete",
					meters: "",
					objective: "List the folder",
				}),
			{ timeout: 15_000 },
		);
		const statuses = view.events.flatMap((event) =>
			event.kind === "goal" && event.goal.kind === "goal" ? [event.goal.status] : [],
		);
		expect(statuses).toContain("checking");
		host.dismissGoal(id);
		expect(view.current().goal).toEqual({ kind: "none" });
		expect(host.goalBudgets(id)).toEqual({ tokens: 30_000_000, turns: null, minutes: null });
	});

	it("pauses and clears a goal typed in the box, keeping the objective it was set with", async () => {
		const goals = builtInExtensions.filter(({ name }) => name === "goals");
		const { host } = start(
			Array.from({ length: 20 }, () => fauxAssistantMessage(SLOW)),
			goals,
			fauxProvider({ tokensPerSecond: 200 }),
		);
		const id = await host.create(workspace.id, workspace.folder);
		const view = watch(host, id);
		host.prompt(id, "/goal Keep going");
		await vi.waitFor(() => expect(view.current().goal).toMatchObject({ status: "active", objective: "Keep going" }));
		host.goal(id, { kind: "pause" });
		await vi.waitFor(() => expect(view.current().goal).toMatchObject({ status: "paused", objective: "Keep going" }), {
			timeout: 10_000,
		});
		host.goal(id, { kind: "clear" });
		await vi.waitFor(() => expect(view.current().goal).toEqual({ kind: "none" }));
		await host.abort(id);
	});

	it("starts loops with /loop, shows a loop's prompt as a system line, and clears them", async () => {
		const cron = builtInExtensions.filter(({ name }) => name === "cron");
		const { host } = start(
			Array.from({ length: 10 }, () => fauxAssistantMessage("Checked.")),
			cron,
		);
		const id = await host.create(workspace.id, workspace.folder);
		const view = watch(host, id);
		expect(view.current().loops).toEqual({ kind: "on", maxAgeDays: 7, scheduled: false });
		expect(() => host.loop(id, " ", { kind: "self-paced" })).toThrow("needs a prompt");
		host.loop(id, "check the build", { kind: "every", count: 7, unit: "minutes" });
		await vi.waitFor(() => expect(view.current().loops).toMatchObject({ scheduled: true }));
		await vi.waitFor(
			() =>
				expect(view.current().items).toEqual(
					expect.arrayContaining([
						expect.objectContaining({ kind: "notice", text: expect.stringContaining("(*/6 * * * *)") }),
						expect.objectContaining({ kind: "notice", text: "Loop: check the build" }),
						expect.objectContaining({ kind: "text", text: "Checked." }),
					]),
				),
			{ timeout: 10_000 },
		);
		host.loopCommand(id, "list");
		await vi.waitFor(() =>
			expect(view.current().items).toContainEqual(
				expect.objectContaining({
					kind: "notice",
					text: expect.stringMatching(/^\w{8} — \*\/6 \* \* \* \* \(recurring\)/),
				}),
			),
		);
		host.loopCommand(id, "clear");
		await vi.waitFor(() => expect(view.current().loops).toMatchObject({ scheduled: false }));
		await vi.waitFor(() =>
			expect(view.current().items).toContainEqual(
				expect.objectContaining({ kind: "notice", text: "Cancelled 1 job." }),
			),
		);
		expect(host.loops("not-open")).toBeNull();
	});

	it("says loops are off when a setting turns the cron extension off, or when it is not loaded", async () => {
		writeFileSync(
			join(root, "agent", "settings.json"),
			JSON.stringify({ defaultProvider: "faux", defaultModel: "faux-1", experimental: { cron: false } }),
		);
		const cron = builtInExtensions.filter(({ name }) => name === "cron");
		const { host } = start([], cron);
		const id = await host.create(workspace.id, workspace.folder);
		expect(host.loops(id)).toEqual({ kind: "off", reason: "setting" });
		await host.dispose();
		const without = start([]).host;
		const other = await without.create(workspace.id, workspace.folder);
		expect(without.loops(other)).toEqual({ kind: "off", reason: "extension" });
	});
});

describe("SessionHost app shell", () => {
	// A host that records how runs and goals end, for the notifications.
	function shellHost(
		responses: FauxResponseStep[],
		faux = fauxProvider(),
		extensionFactories: InlineExtension[] = [],
	) {
		faux.setResponses(responses);
		const ends: Array<[string, string]> = [];
		host = new SessionHost({
			t: (key, values) => translate("en", key, values),
			onChange: () => {},
			onUnseenRun: () => {},
			onDecision: () => {},
			onRunEnd: (id, end) => ends.push([id, end]),
			trusted: () => true,
			extensionFactories,
			registerProviders: (modelRuntime) => modelRuntime.registerNativeProvider(faux.provider),
		});
		return { host, ends };
	}

	it("tells when a run finished or failed, but not when the user stopped it", async () => {
		const { host, ends } = shellHost(
			[
				fauxAssistantMessage("Done."),
				fauxAssistantMessage("", { stopReason: "error", errorMessage: "Faux failure" }),
				fauxAssistantMessage(SLOW),
			],
			fauxProvider({ tokensPerSecond: 20 }),
		);
		const id = await host.create(workspace.id, workspace.folder);
		host.prompt(id, "first");
		await vi.waitFor(() => expect(ends).toEqual([[id, "done"]]), { timeout: 10_000 });
		host.prompt(id, "second");
		await vi.waitFor(
			() =>
				expect(ends).toEqual([
					[id, "done"],
					[id, "failed"],
				]),
			{ timeout: 10_000 },
		);
		host.prompt(id, "third");
		await vi.waitFor(() => expect(host.activity()[0]?.state).toBe("running"));
		await host.abort(id);
		await vi.waitFor(() => expect(host.activity()[0]?.state).toBe("idle"));
		expect(ends).toHaveLength(2);
	}, 30_000);

	it("says what each open session does: its state, title, goal and loops", async () => {
		const cron = builtInExtensions.filter(({ name }) => name === "cron");
		const { host } = shellHost(
			[fauxAssistantMessage(SLOW), fauxAssistantMessage("Looping.")],
			fauxProvider({ tokensPerSecond: 40 }),
			cron,
		);
		const id = await host.create(workspace.id, workspace.folder);
		expect(host.activity()).toEqual([{ id, title: null, state: "idle", goal: null, loops: false }]);
		host.prompt(id, "a long answer");
		await vi.waitFor(() =>
			expect(host.activity()).toEqual([{ id, title: "a long answer", state: "running", goal: null, loops: false }]),
		);
		await vi.waitFor(() => expect(host.activity()[0]?.state).toBe("idle"), { timeout: 20_000 });
		host.loop(id, "check the build", { kind: "every", count: 7, unit: "minutes" });
		await vi.waitFor(() => expect(host.activity()[0]?.loops).toBe(true), { timeout: 10_000 });
		// No goal works, so pausing goals sends nothing.
		host.pauseGoals();
		expect(host.activity()[0]?.goal).toBeNull();
	}, 30_000);
});
