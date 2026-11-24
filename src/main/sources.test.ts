import { describe, expect, it } from "vitest";
import {
	addSource,
	applySessionEvent,
	type SessionSnapshot,
	SOURCE_LIMIT,
	type Source,
	type ToolStep,
	type TranscriptItem,
} from "../shared/session.ts";
import { itemSource, sourcesOf, stepSource } from "./sources.ts";

const tool = (id: string, step: ToolStep, status: "running" | "done" | "failed" = "done"): TranscriptItem => ({
	kind: "tool",
	id,
	step,
	status,
	output: "",
	cut: null,
	images: [],
	approval: null,
	startedAt: 0,
	durationMs: null,
});
const read = (path: string): ToolStep => ({ kind: "read", path, lines: null });

describe("stepSource", () => {
	it("names the files the agent read, as their steps name them", () => {
		expect(stepSource({ kind: "read", path: "src/sdk.ts", lines: "1-120" })).toEqual({
			kind: "file",
			path: "src/sdk.ts",
		});
		expect(stepSource(read("C:\\elsewhere\\notes.md"))).toEqual({ kind: "file", path: "C:\\elsewhere\\notes.md" });
		expect(stepSource(read(""))).toBeNull();
	});

	it("names the pages the browser tools opened, the dev servers they started and the pages fetched", () => {
		expect(stepSource({ kind: "browser", action: "open", target: "app.test/login", text: null })).toEqual({
			kind: "page",
			address: "app.test/login",
		});
		expect(stepSource({ kind: "dev-server", name: "web", command: "npm run dev", port: 5199 })).toEqual({
			kind: "page",
			address: "localhost:5199",
		});
		expect(stepSource({ kind: "fetch", url: "https://example.com/docs" })).toEqual({
			kind: "page",
			address: "example.com/docs",
		});
		// A page read, clicked or typed into was opened by an earlier step; a server that never answered has no page.
		expect(stepSource({ kind: "browser", action: "read", target: null, text: null })).toBeNull();
		expect(stepSource({ kind: "browser", action: "click", target: "Sign in", text: null })).toBeNull();
		expect(stepSource({ kind: "browser", action: "open", target: null, text: null })).toBeNull();
		expect(stepSource({ kind: "dev-server", name: "web", command: null, port: null })).toBeNull();
	});

	it("names the MCP servers whose tools were called and the skills loaded", () => {
		expect(stepSource({ kind: "mcp", server: "github", tool: "create_issue", input: "" })).toEqual({
			kind: "mcp",
			server: "github",
		});
		expect(stepSource({ kind: "skill", name: "release" })).toEqual({ kind: "skill", name: "release" });
	});

	it("leaves out steps that read nothing a session lists", () => {
		const others: ToolStep[] = [
			{ kind: "write", path: "a.ts" },
			{ kind: "edit", path: "a.ts", change: null },
			{ kind: "command", shell: "bash", command: "cat a.ts", outcome: null },
			{ kind: "search", pattern: "todo" },
			{ kind: "list", path: "." },
			{ kind: "web-search", query: "electron" },
			{ kind: "other", name: "deploy", summary: "" },
		];
		expect(others.map(stepSource)).toEqual(others.map(() => null));
	});
});

describe("itemSource", () => {
	it("takes a call that ended well, not one that runs or failed, nor other items", () => {
		expect(itemSource(tool("1", read("a.ts")))).toEqual({ kind: "file", path: "a.ts" });
		expect(itemSource(tool("2", read("a.ts"), "running"))).toBeNull();
		expect(itemSource(tool("3", read("missing.ts"), "failed"))).toBeNull();
		expect(itemSource({ kind: "text", id: "4", text: "read a.ts" })).toBeNull();
	});
});

describe("the sources list", () => {
	const file = (path: string): Source => ({ kind: "file", path });

	it("puts the newest first and lists each source once, at its latest place", () => {
		let sources: Source[] = [];
		for (const source of [file("a.ts"), { kind: "mcp", server: "github" } as const, file("b.ts"), file("a.ts")]) {
			sources = addSource(sources, source);
		}
		expect(sources).toEqual([file("a.ts"), file("b.ts"), { kind: "mcp", server: "github" }]);
		// A file and a page of the same name are two sources.
		expect(addSource(sources, { kind: "page", address: "a.ts" })).toHaveLength(4);
	});

	it("keeps the newest sources up to the limit", () => {
		let sources: Source[] = [];
		for (let index = 0; index < SOURCE_LIMIT + 25; index += 1) sources = addSource(sources, file(`f${index}.ts`));
		expect(sources).toHaveLength(SOURCE_LIMIT);
		expect(sources[0]).toEqual(file(`f${SOURCE_LIMIT + 24}.ts`));
		expect(sources.at(-1)).toEqual(file("f25.ts"));
		// One that is listed moves to the front without pushing another out.
		expect(addSource(sources, file("f25.ts")).at(-1)).toEqual(file("f26.ts"));
	});

	it("is read once from a transcript, in the order the calls ended", () => {
		const items: TranscriptItem[] = [
			{ kind: "user", id: "u", text: "look around", images: [], files: [], skill: null, at: 0 },
			tool("1", read("a.ts")),
			tool("2", { kind: "browser", action: "open", target: "app.test", text: null }),
			tool("3", read("gone.ts"), "failed"),
			tool("4", { kind: "mcp", server: "github", tool: "list_issues", input: "" }),
			tool("5", { kind: "skill", name: "release" }),
			tool("6", read("a.ts")),
		];
		expect(sourcesOf(items)).toEqual([
			file("a.ts"),
			{ kind: "skill", name: "release" },
			{ kind: "mcp", server: "github" },
			{ kind: "page", address: "app.test" },
		]);
		expect(sourcesOf([])).toEqual([]);
	});

	it("grows by one `source` event in a snapshot", () => {
		const snapshot = { sources: [file("a.ts")] } as SessionSnapshot;
		expect(applySessionEvent(snapshot, { kind: "source", source: file("b.ts") }).sources).toEqual([
			file("b.ts"),
			file("a.ts"),
		]);
		expect(snapshot.sources).toEqual([file("a.ts")]);
	});
});
