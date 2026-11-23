import type { AgentToolResult, ExtensionToolContext, ToolAnnotations } from "@diffra-ai/cli";
import { describe, expect, it } from "vitest";
import type { ActOutcome, OpenOutcome, PageState } from "./browser-service.ts";
import { type BrowserTools, registerBrowserTools } from "./browser-tools.ts";

const PAGE: PageState = {
	url: "http://localhost:5173/login",
	title: "Sign in",
	loading: false,
	failed: null,
	blocked: null,
	signIn: false,
};

/** The browser tools on a fake browser that records the calls and answers with what each test sets. */
function setUp(answers: { open?: OpenOutcome; act?: ActOutcome } = {}) {
	const tools = new Map<
		string,
		{
			annotations: ToolAnnotations | undefined;
			sequential: boolean;
			run(params: unknown): Promise<AgentToolResult<unknown>>;
		}
	>();
	const calls: unknown[][] = [];
	const browser: BrowserTools = {
		open: async (...args) => {
			calls.push(["open", args[0], args[1]]);
			return answers.open ?? { kind: "opened", tab: "b1", page: PAGE, server: null };
		},
		read: async () => ({
			tab: "b1",
			read: { title: "Sign in", url: PAGE.url, text: "[e1] textbox “Email”", more: 2, fields: [] },
			signIn: false,
		}),
		click: async (...args) => {
			calls.push(["click", args[0], args[1]]);
			return answers.act ?? { kind: "done", tab: "b1", target: { role: "button", name: "Sign in" }, page: PAGE };
		},
		type: async (...args) => {
			calls.push(["type", args[0], args[1]]);
			return answers.act ?? { kind: "done", tab: "b1", target: { role: "textbox", name: "Email" }, page: PAGE };
		},
		screenshot: async () => ({ tab: "b1", png: "iVBORw0KGgo=" }),
		consoleLog: async () => ({
			tab: "b1",
			entries: [
				{ id: 1, level: "log", text: "loaded", source: null },
				{ id: 2, level: "error", text: "boom", source: "login.tsx:42" },
			],
		}),
		networkLog: async () => ({
			tab: "b1",
			entries: [
				{
					id: 1,
					method: "GET",
					url: "http://localhost:5173/",
					status: 200,
					statusText: "OK",
					failed: null,
					ms: 12,
				},
				{
					id: 2,
					method: "POST",
					url: "http://localhost:5173/api/session",
					status: null,
					statusText: "",
					failed: null,
					ms: null,
				},
				{
					id: 3,
					method: "GET",
					url: "http://localhost:5173/x.js",
					status: null,
					statusText: "",
					failed: "net::ERR_FAILED",
					ms: 3,
				},
			],
		}),
		describeTabs: () => "Browser tabs:\n- b1: Sign in",
	};
	// The tools read only the session's id from their context.
	const context = { sessionManager: { getSessionId: () => "s1" } } as unknown as ExtensionToolContext;
	registerBrowserTools(
		{
			registerTool: (tool) =>
				tools.set(tool.name, {
					annotations: tool.annotations,
					sequential: tool.executionMode === "sequential",
					// The arguments a model would send; the tool's own schema is what the SDK checks them against.
					run: (params) => tool.execute("call-1", params as never, undefined, undefined, context),
				}),
		},
		{ browser: () => browser },
	);
	const run = (name: string, params: unknown) => {
		const tool = tools.get(name);
		if (!tool) throw new Error(`No tool ${name}.`);
		return tool.run(params);
	};
	return { tools, calls, run };
}

const text = (result: { content: Array<{ type: string; text?: string }> }) =>
	result.content.map((part) => part.text ?? `<${part.type}>`).join("\n");

describe("browser tools", () => {
	it("read without asking, open as read-only (the site approval asks), and click and type as changes", () => {
		const { tools } = setUp();
		const readOnly = (name: string) => tools.get(name)?.annotations?.readOnlyHint === true;
		expect([...tools.keys()]).toEqual([
			"browser_open",
			"browser_read",
			"browser_click",
			"browser_type",
			"browser_screenshot",
			"browser_console",
			"browser_network",
		]);
		for (const name of ["browser_open", "browser_read", "browser_screenshot", "browser_console", "browser_network"]) {
			expect(readOnly(name)).toBe(true);
			expect(tools.get(name)?.annotations?.openWorldHint).toBeUndefined();
		}
		expect(readOnly("browser_click")).toBe(false);
		expect(readOnly("browser_type")).toBe(false);
		// Opening, clicking and typing act on the same page, one at a time.
		expect([...tools].filter(([, tool]) => tool.sequential).map(([name]) => name)).toEqual([
			"browser_open",
			"browser_click",
			"browser_type",
		]);
	});

	it("opens a web address or a dev server, never both", async () => {
		const { run, calls } = setUp();
		await expect(run("browser_open", {})).rejects.toThrow("Give either url or server.");
		await expect(run("browser_open", { url: "localhost:5173", server: "web" })).rejects.toThrow(
			"Give either url or server.",
		);
		expect(text(await run("browser_open", { url: "localhost:5173/login" }))).toBe(
			"Opened http://localhost:5173/login in tab b1: “Sign in”.",
		);
		await run("browser_open", { server: "web", new_tab: true });
		expect(calls).toEqual([
			["open", { kind: "url", url: "localhost:5173/login" }, false],
			["open", { kind: "server", name: "web" }, true],
		]);
	});

	it("says what opening did: a dev server, a refusal, a server that failed or stays silent", async () => {
		const server = { name: "web", command: "npm run dev", port: 5173, path: "/" };
		const opened = setUp({
			open: {
				kind: "opened",
				tab: "b2",
				page: { ...PAGE, loading: true },
				server: { ...server, status: { kind: "running" } },
			},
		});
		const result = await opened.run("browser_open", { server: "web" });
		expect(text(result)).toBe(
			"The dev server web answers on port 5173. Opened http://localhost:5173/login in tab b2: “Sign in”.\nThe page is still loading.",
		);
		expect(result.details).toEqual({ tab: "b2", url: PAGE.url, command: "npm run dev", port: "5173" });
		const denied = await setUp({ open: { kind: "denied", url: "https://github.com/" } }).run("browser_open", {
			url: "github.com",
		});
		expect(denied).toMatchObject({ isError: true });
		expect(text(denied)).toBe(
			"The user did not allow opening https://github.com/. Do not try to reach it another way.",
		);
		const failed = await setUp({
			open: {
				kind: "server-failed",
				server: { ...server, status: { kind: "exited", code: 1, line: "port in use" } },
			},
		}).run("browser_open", { server: "web" });
		expect(text(failed)).toContain("The dev server web exited with code 1: port in use.");
		const silent = await setUp({
			open: { kind: "server-silent", server: { ...server, status: { kind: "starting" } }, seconds: 60 },
		}).run("browser_open", { server: "web" });
		expect(text(silent)).toContain("nothing answers on port 5173 after 60s");
	});

	it("ends the run at a sign-in page, so the user signs in", async () => {
		const result = await setUp({
			open: { kind: "opened", tab: "b1", page: { ...PAGE, signIn: true }, server: null },
		}).run("browser_open", { url: "localhost:5173/login" });
		expect(result).toMatchObject({ terminate: true, details: { signIn: "stopped" } });
		expect(text(result)).toContain("This is a sign-in page");
		expect(text(result)).toContain("Never ask for their password or code.");
	});

	it("reports clicks and typing, a page that was kept from another site, and what it refused", async () => {
		const done = setUp({
			act: {
				kind: "done",
				tab: "b1",
				target: { role: "link", name: "Docs" },
				page: { ...PAGE, blocked: "https://github.com/login" },
			},
		});
		const clicked = await done.run("browser_click", { ref: "e4" });
		// The step names the element by its name, as the board does.
		expect(clicked.details).toEqual({ tab: "b1", target: "“Docs”" });
		expect(text(clicked)).toBe(
			`Clicked link “Docs”. The page is now “Sign in” (${PAGE.url}).\nThe page tried to go to https://github.com/login, a site the user has not allowed, and stayed here. Open it with browser_open to ask the user.`,
		);
		await done.run("browser_type", { ref: "e1", text: "me@example.com", submit: true });
		expect(done.calls).toEqual([
			["click", undefined, "e4"],
			["type", undefined, { ref: "e1", text: "me@example.com", submit: true }],
		]);
		const secret = await setUp({
			act: {
				kind: "refused",
				tab: "b1",
				outcome: { kind: "secret", target: { role: "password", name: "Password" } },
			},
		}).run("browser_type", { ref: "e2", text: "hunter2" });
		expect(secret).toMatchObject({ isError: true });
		expect(text(secret)).toBe(
			"password “Password” is a password or one-time-code field. Diffra never types into those: ask the user to type it in the Browser pane.",
		);
		const missing = await setUp({ act: { kind: "refused", tab: "b1", outcome: { kind: "missing" } } }).run(
			"browser_click",
			{ ref: "e9" },
		);
		expect(text(missing)).toBe(
			"No element [e9] on the page: it changed since you read it. Read it again with browser_read.",
		);
	});

	it("reads the page, a screenshot, the console (errors only when asked) and the network (filtered)", async () => {
		const { run } = setUp();
		expect(text(await run("browser_read", {}))).toBe(
			`Tab b1 · Sign in\n${PAGE.url}\n\n[e1] textbox “Email”\n… 2 more lines past what fits here.`,
		);
		expect((await run("browser_screenshot", {})).content).toEqual([
			{ type: "text", text: "Screenshot of tab b1." },
			{ type: "image", data: "iVBORw0KGgo=", mimeType: "image/png" },
		]);
		expect(text(await run("browser_console", {}))).toBe(
			"Console of tab b1:\n[log] loaded\n[error] boom (login.tsx:42)",
		);
		expect(text(await run("browser_console", { errors: true }))).toBe(
			"Console of tab b1:\n[error] boom (login.tsx:42)",
		);
		expect(text(await run("browser_network", {}))).toBe(
			[
				"Requests of tab b1:",
				"GET http://localhost:5173/ → 200 OK · 12 ms",
				"POST http://localhost:5173/api/session → pending",
				"GET http://localhost:5173/x.js → failed: net::ERR_FAILED · 3 ms",
			].join("\n"),
		);
		expect(text(await run("browser_network", { filter: "nothing" }))).toBe(
			"Requests of tab b1:\nNo requests since the page loaded.",
		);
	});
});
