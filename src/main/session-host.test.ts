import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	type FauxProviderHandle,
	type FauxResponseStep,
	fauxAssistantMessage,
	fauxProvider,
	fauxToolCall,
} from "@diffra-ai/ai";
import type { InlineExtension } from "@diffra-ai/cli";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { applySessionEvent, type SessionEvent, type SessionSnapshot } from "../shared/session.ts";
import { translate } from "../shared/strings.ts";
import { SessionHost } from "./session-host.ts";
import type { StreamTarget } from "./streams.ts";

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
});

afterEach(async () => {
	await host?.dispose();
	host = undefined;
	vi.unstubAllEnvs();
	rmSync(root, { recursive: true, force: true });
});

// A slow answer streams long enough to steer, queue or stop it.
const SLOW = Array.from({ length: 40 }, (_, line) => `Line ${line + 1}.`).join("\n");

function start(responses: FauxResponseStep[], extensionFactories: InlineExtension[] = [], faux?: FauxProviderHandle) {
	const provider = faux ?? fauxProvider();
	provider.setResponses(responses);
	const changes = vi.fn();
	host = new SessionHost({
		t: (key, values) => translate("en", key, values),
		onChange: changes,
		extensionFactories,
		prepareModels: (modelRuntime) => {
			modelRuntime.registerNativeProvider(provider.provider);
			return provider.getModel();
		},
	});
	return { host, changes };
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
		const id = await host.create(workspace);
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
		expect(host.summaries()).toEqual([{ id, workspaceId: "w1", title: "read hello.txt", state: "idle" }]);
		expect(changes).toHaveBeenCalled();
	});

	it("steers a running turn and queues a follow-up for after it", async () => {
		const { host } = start(
			[fauxAssistantMessage(SLOW), fauxAssistantMessage("Steered."), fauxAssistantMessage("Followed up.")],
			[],
			fauxProvider({ tokensPerSecond: 60 }),
		);
		const id = await host.create(workspace);
		const view = watch(host, id);
		host.prompt(id, "start");
		await vi.waitFor(() => expect(view.current().running).toBe(true));
		host.prompt(id, "now");
		host.followUp(id, "later");
		await vi.waitFor(() => expect(view.current().queue).toEqual({ steering: ["now"], followUp: ["later"] }));
		await vi.waitFor(() => expect(host.summaries()[0]?.state).toBe("idle"), { timeout: 20_000 });
		const items = view.current().items;
		expect(items.filter((item) => item.kind === "user").map((item) => item.text)).toEqual(["start", "now", "later"]);
		expect(items.at(-1)).toMatchObject({ kind: "text", text: "Followed up." });
		expect(view.current().queue).toEqual({ steering: [], followUp: [] });
	}, 30_000);

	it("stops a run and says so in the transcript", async () => {
		const { host } = start([fauxAssistantMessage(SLOW)], [], fauxProvider({ tokensPerSecond: 20 }));
		const id = await host.create(workspace);
		const view = watch(host, id);
		host.prompt(id, "start");
		await vi.waitFor(() => expect(view.current().running).toBe(true));
		await host.abort(id);
		await vi.waitFor(() => expect(view.current().running).toBe(false));
		expect(view.current().items.at(-1)).toMatchObject({ kind: "notice", level: "info", text: "Stopped" });
		expect(host.summaries()[0]?.state).toBe("idle");
	});

	it("marks a session failed when its run ends in an error", async () => {
		const { host } = start([fauxAssistantMessage("", { stopReason: "error", errorMessage: "boom" })]);
		const id = await host.create(workspace);
		const view = watch(host, id);
		host.prompt(id, "go");
		await vi.waitFor(() => expect(host.summaries()[0]?.state).toBe("failed"), { timeout: 10_000 });
		expect(view.current().items.at(-1)).toMatchObject({ kind: "notice", level: "error", text: "boom" });
	});

	it("binds extensions in desktop mode and cancels questions it cannot answer yet", async () => {
		const asker: InlineExtension = (diffra) => {
			diffra.registerCommand("ask", {
				handler: async (_args, ctx) => {
					const answer = await ctx.ui.select("Pick one", ["a", "b"]);
					ctx.ui.notify(`mode ${ctx.mode}, has UI ${ctx.hasUI}, answer ${String(answer)}`, "info");
				},
			});
		};
		const { host } = start([], [asker]);
		const id = await host.create(workspace);
		const view = watch(host, id);
		host.prompt(id, "/ask");
		await vi.waitFor(() => expect(view.current().items).toHaveLength(2));
		expect(view.current().items).toEqual([
			{
				kind: "notice",
				id: expect.any(String),
				level: "warning",
				text: expect.stringContaining("“Pick one”"),
			},
			{ kind: "notice", id: expect.any(String), level: "info", text: "mode desktop, has UI true, answer undefined" },
		]);
	});

	it("rebinds when the SDK replaces the session, and the new session runs", async () => {
		const fresh: InlineExtension = (diffra) => {
			diffra.registerCommand("fresh", { handler: async (_args, ctx) => void (await ctx.newSession()) });
		};
		const { host } = start([fauxAssistantMessage("First."), fauxAssistantMessage("Second.")], [fresh]);
		const id = await host.create(workspace);
		const view = watch(host, id);
		host.prompt(id, "one");
		await vi.waitFor(() => expect(view.current().items.at(-1)).toMatchObject({ text: "First." }));
		host.prompt(id, "/fresh");
		await vi.waitFor(() => expect(view.events.some((event) => event.kind === "reset")).toBe(true));
		expect(view.current().items).toEqual([]);
		expect(host.summaries()[0]?.title).toBeNull();
		host.prompt(id, "two");
		await vi.waitFor(() => expect(view.current().items.at(-1)).toMatchObject({ text: "Second." }));
		expect(host.summaries()[0]?.title).toBe("two");
		expect(view.events.reduce(applySessionEvent, view.initial)).toEqual(view.current());
	});
});
