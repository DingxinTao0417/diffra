import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentToolResult, ExtensionToolContext, ToolAnnotations } from "@diffra-ai/cli";
import { afterAll, describe, expect, it } from "vitest";
import type {
	ActOutcome,
	DragOutcome,
	EvaluateOutcome,
	NavigateOutcome,
	OpenOutcome,
	PageState,
	PressOutcome,
	SelectOptionOutcome,
	WaitOutcome,
} from "./browser-service.ts";
import { type BrowserTools, registerBrowserTools, sessionFiles } from "./browser-tools.ts";
import { silentPage } from "./page-agent.ts";

const PAGE: PageState = {
	url: "http://localhost:5173/login",
	title: "Sign in",
	loading: false,
	failed: null,
	blocked: null,
	signIn: false,
};

// The session's folder for uploads, with a file, a folder and a file outside it; uploads name files by their real
// paths, and the temporary folder may be behind a link.
const root = realpathSync.native(mkdtempSync(join(tmpdir(), "diffra-browser-tools-")));
const folder = join(root, "project");
mkdirSync(join(folder, "assets"), { recursive: true });
writeFileSync(join(folder, "assets", "avatar.png"), "png");
writeFileSync(join(root, "secret.txt"), "secret");
afterAll(() => rmSync(root, { recursive: true, force: true }));

interface Answers {
	open?: OpenOutcome;
	act?: ActOutcome;
	navigate?: NavigateOutcome;
	press?: PressOutcome;
	select?: SelectOptionOutcome;
	wait?: WaitOutcome;
	evaluate?: EvaluateOutcome;
	drag?: DragOutcome;
	stopped?: string;
	/** What a call into the page throws, as the service throws when the page does not answer. */
	silent?: string;
}

/** The browser tools on a fake browser that records the calls and answers with what each test sets. */
function setUp(answers: Answers = {}) {
	const tools = new Map<
		string,
		{
			annotations: ToolAnnotations | undefined;
			sequential: boolean;
			run(params: unknown): Promise<AgentToolResult<unknown>>;
		}
	>();
	const calls: unknown[][] = [];
	const done = (name: string): ActOutcome =>
		answers.act ?? { kind: "done", tab: "b1", target: { role: "button", name }, page: PAGE };
	const browser: BrowserTools = {
		open: async (...args) => {
			calls.push(["open", args[0], args[1]]);
			return answers.open ?? { kind: "opened", tab: "b1", page: PAGE, server: null };
		},
		read: async () => {
			if (answers.silent) throw new Error(answers.silent);
			return {
				tab: "b1",
				read: { title: "Sign in", url: PAGE.url, text: "[e1] textbox “Email”", more: 2, fields: [] },
				signIn: false,
			};
		},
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
			stopped: answers.stopped ?? null,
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
			stopped: answers.stopped ?? null,
		}),
		navigateHistory: async (...args) => {
			calls.push(["navigate", args[0], args[1]]);
			return answers.navigate ?? { kind: "done", tab: "b1", page: PAGE };
		},
		hover: async (...args) => {
			calls.push(["hover", args[0], args[1]]);
			return done("Account");
		},
		press: async (...args) => {
			calls.push(["press", args[0], args[1]]);
			return (
				answers.press ?? {
					kind: "pressed",
					tab: "b1",
					target: { role: "textbox", name: "Search" },
					blocked: false,
					page: PAGE,
				}
			);
		},
		selectOption: async (...args) => {
			calls.push(["select", args[0], args[1], args[2]]);
			return (
				answers.select ?? {
					kind: "selected",
					tab: "b1",
					target: { role: "combobox", name: "Size" },
					chosen: ["Large"],
					page: PAGE,
				}
			);
		},
		wait: async (...args) => {
			calls.push(["wait", args[0], args[1]]);
			return answers.wait ?? { kind: "met", tab: "b1", seconds: 1.2, page: PAGE };
		},
		evaluate: async (...args) => {
			calls.push(["evaluate", args[0], args[1]]);
			return answers.evaluate ?? { kind: "value", tab: "b1", json: '{\n  "user": "Ada"\n}', more: 0, page: PAGE };
		},
		upload: async (...args) => {
			calls.push(["upload", args[0], args[1], args[2]]);
			return done("Avatar");
		},
		drag: async (...args) => {
			calls.push(["drag", args[0], args[1]]);
			return (
				answers.drag ?? {
					kind: "dragged",
					tab: "b1",
					from: { role: "button", name: "Card" },
					to: { role: "button", name: "Done" },
					page: PAGE,
				}
			);
		},
		resize: async (...args) => {
			calls.push(["resize", args[0], args[1]]);
			return { tab: "b1", viewport: args[1], pane: { width: 900, height: 700 } };
		},
		describeTabs: () => "Browser tabs:\n- b1: Sign in",
	};
	// The tools read only the session's id and folder from their context.
	const context = {
		cwd: folder,
		sessionManager: { getSessionId: () => "s1" },
	} as unknown as ExtensionToolContext;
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
	it("read, wait, hover and resize without asking, open as read-only (the site approval asks), the rest as changes", () => {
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
			"browser_navigate",
			"browser_hover",
			"browser_press_key",
			"browser_select",
			"browser_wait",
			"browser_evaluate",
			"browser_upload",
			"browser_drag",
			"browser_resize",
		]);
		const reading = [
			"browser_open",
			"browser_read",
			"browser_screenshot",
			"browser_console",
			"browser_network",
			"browser_hover",
			"browser_wait",
			"browser_resize",
		];
		for (const name of tools.keys()) {
			expect(readOnly(name)).toBe(reading.includes(name));
			expect(tools.get(name)?.annotations?.openWorldHint).toBeUndefined();
		}
		// Everything that acts on the page or waits for it runs one at a time, in the order the model gave.
		expect([...tools].filter(([, tool]) => !tool.sequential).map(([name]) => name)).toEqual([
			"browser_read",
			"browser_screenshot",
			"browser_console",
			"browser_network",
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
				ref: "e2",
				refusal: { kind: "secret", target: { role: "password", name: "Password" } },
			},
		}).run("browser_type", { ref: "e2", text: "hunter2" });
		expect(secret).toMatchObject({ isError: true });
		expect(text(secret)).toBe(
			"password “Password” is a password or one-time-code field. Diffra never types into those: ask the user to type it in the Browser pane.",
		);
		const missing = await setUp({
			act: { kind: "refused", tab: "b1", ref: "e9", refusal: { kind: "missing" } },
		}).run("browser_click", { ref: "e9" });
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

	it("says when the recording stopped, instead of passing a log that stopped as the whole of it", async () => {
		const { run } = setUp({ stopped: "target closed" });
		const stopped =
			"\nDiffra stopped recording this tab when its debugger let go of the page (target closed); nothing after that is here. Open the page again with browser_open and new_tab to record it.";
		expect(text(await run("browser_console", {}))).toBe(
			`Console of tab b1:\n[log] loaded\n[error] boom (login.tsx:42)${stopped}`,
		);
		expect(text(await run("browser_network", { filter: "nothing" }))).toBe(
			`Requests of tab b1:\nNo requests since the page loaded.${stopped}`,
		);
	});

	it("says DevTools may have paused the page when it does not answer while they are open", async () => {
		// The console and network keep recording while DevTools are open (measured), so only the page agent's calls
		// can find the page held at a breakpoint.
		const { run } = setUp({ silent: silentPage("b1", 15, true) });
		await expect(run("browser_read", {})).rejects.toThrow(
			"The page in tab b1 does not answer: DevTools are open on this tab, and their debugger may have paused it",
		);
		expect(text(await run("browser_console", {}))).toContain("[error] boom");
	});

	it("goes back, forward and reloads, and says when there is no page to go to or the user refused", async () => {
		const { run, calls } = setUp();
		expect(text(await run("browser_navigate", { action: "back" }))).toBe(
			`Went back. The page is now “Sign in” (${PAGE.url}).`,
		);
		expect(text(await run("browser_navigate", { action: "reload", tab: "b2" }))).toBe(
			`Reloaded the page. The page is now “Sign in” (${PAGE.url}).`,
		);
		expect(calls).toEqual([
			["navigate", undefined, "back"],
			["navigate", "b2", "reload"],
		]);
		const none = await setUp({ navigate: { kind: "no-history", tab: "b1" } }).run("browser_navigate", {
			action: "forward",
		});
		expect(none).toMatchObject({ isError: true });
		expect(text(none)).toBe("Tab b1 has no page to go forward to.");
		const denied = await setUp({
			navigate: { kind: "denied", tab: "b1", url: "https://elsewhere.test/" },
		}).run("browser_navigate", { action: "forward" });
		expect(text(denied)).toBe(
			"The user did not allow opening https://elsewhere.test/. Do not try to reach it another way.",
		);
	});

	it("hovers, and says what covers an element or that it is hidden", async () => {
		expect(text(await setUp().run("browser_hover", { ref: "e3" }))).toBe(
			`Hovered over button “Account”. The page is now “Sign in” (${PAGE.url}).`,
		);
		const covered = await setUp({
			act: {
				kind: "refused",
				tab: "b1",
				ref: "e3",
				refusal: {
					kind: "covered",
					target: { role: "button", name: "Account" },
					by: { role: "dialog", name: "Cookies" },
				},
			},
		}).run("browser_hover", { ref: "e3" });
		expect(text(covered)).toBe(
			"dialog “Cookies” covers the middle of button “Account”, so the pointer would reach it instead. Close or move what covers it first.",
		);
		const hidden = await setUp({
			act: {
				kind: "refused",
				tab: "b1",
				ref: "e3",
				refusal: { kind: "hidden", target: { role: "link", name: "" } },
			},
		}).run("browser_hover", { ref: "e3" });
		expect(text(hidden)).toBe("link has no size on the page: it is hidden. Read the page again with browser_read.");
	});

	it("presses keys it parsed into key events, and refuses names that are no keys", async () => {
		const { run, calls } = setUp();
		expect(text(await run("browser_press_key", { key: "ctrl+a", ref: "e2" }))).toBe(
			`Pressed Control+a on textbox “Search”. The page is now “Sign in” (${PAGE.url}).`,
		);
		const [, tabId, input] = calls[0] ?? [];
		expect(tabId).toBeUndefined();
		expect(input).toMatchObject({ keys: "Control+a", ref: "e2" });
		expect(input).toHaveProperty("events.length", 4);
		await expect(run("browser_press_key", { key: "Hyper+A" })).rejects.toThrow(
			'"Hyper" in "Hyper+A" is not a modifier',
		);
		await expect(run("browser_press_key", { key: "Enterr" })).rejects.toThrow('"Enterr" is not a key');
		expect(calls).toHaveLength(1);
	});

	it("says when the page moved the focus to a secret field while keys arrived, and never presses into one", async () => {
		const blocked = await setUp({
			press: { kind: "pressed", tab: "b1", target: null, blocked: true, page: PAGE },
		}).run("browser_press_key", { key: "a" });
		expect(text(blocked)).toBe(
			`Pressed a on the page. The page is now “Sign in” (${PAGE.url}).\nThe page moved the focus to a password or one-time-code field while the keys arrived; Diffra stopped them there. The user types into those.`,
		);
		const secret = await setUp({
			press: {
				kind: "refused",
				tab: "b1",
				ref: "",
				refusal: { kind: "secret", target: { role: "password", name: "Password" } },
			},
		}).run("browser_press_key", { key: "Enter" });
		expect(secret).toMatchObject({ isError: true });
		expect(text(secret)).toContain("password “Password” is a password or one-time-code field.");
		// A frame's document is out of the agent's sight and of its guard.
		const frame = await setUp({
			press: {
				kind: "refused",
				tab: "b1",
				ref: "",
				refusal: { kind: "frame", target: { role: "frame", name: "Sign in with Example" } },
			},
		}).run("browser_press_key", { key: "Enter" });
		expect(text(frame)).toBe(
			"The focus is inside frame “Sign in with Example”, a frame Diffra does not read. Press keys on an element of the page instead.",
		);
	});

	it("chooses options by value or label, and lists a select's options when one named is not there", async () => {
		const { run, calls } = setUp();
		expect(text(await run("browser_select", { ref: "e5", values: ["l"] }))).toBe(
			`Selected “Large” in combobox “Size”. The page is now “Sign in” (${PAGE.url}).`,
		);
		expect(calls).toEqual([["select", undefined, "e5", ["l"]]]);
		const missing = await setUp({
			select: {
				kind: "refused",
				tab: "b1",
				ref: "e5",
				refusal: {
					kind: "no-option",
					target: { role: "combobox", name: "Size" },
					value: "Huge",
					options: ["Small", "Large"],
				},
			},
		}).run("browser_select", { ref: "e5", values: ["Huge"] });
		expect(text(missing)).toBe("combobox “Size” has no option “Huge”. Its options: “Small”, “Large”.");
		const notSelect = await setUp({
			select: {
				kind: "refused",
				tab: "b1",
				ref: "e6",
				refusal: { kind: "not-select", target: { role: "combobox", name: "Country" } },
			},
		}).run("browser_select", { ref: "e6", values: ["DE"] });
		expect(text(notSelect)).toBe(
			"combobox “Country” is not a <select>: click it with browser_click, then click its option.",
		);
	});

	it("waits for exactly one thing, and fails when it did not come in time", async () => {
		const { run, calls } = setUp();
		await expect(run("browser_wait", {})).rejects.toThrow("Give one of text, text_gone, selector and seconds.");
		await expect(run("browser_wait", { text: "Saved", seconds: 2 })).rejects.toThrow("Give one of");
		expect(text(await run("browser_wait", { text: "Saved" }))).toBe(
			`“Saved” showed after 1.2s. The page is now “Sign in” (${PAGE.url}).`,
		);
		await run("browser_wait", { selector: "#late", timeout: 3 });
		await run("browser_wait", { seconds: 2 });
		expect(calls).toEqual([
			["wait", undefined, { for: { kind: "text", text: "Saved" }, timeoutSeconds: 10 }],
			["wait", undefined, { for: { kind: "selector", selector: "#late" }, timeoutSeconds: 3 }],
			["wait", undefined, { for: { kind: "seconds", seconds: 2 }, timeoutSeconds: 10 }],
		]);
		const late = await setUp({ wait: { kind: "timeout", tab: "b1", seconds: 10, page: PAGE } }).run("browser_wait", {
			text_gone: "Loading",
		});
		expect(late).toMatchObject({ isError: true });
		expect(text(late)).toBe(`“Loading” still shows after 10s. The page is now “Sign in” (${PAGE.url}).`);
		const bad = await setUp({
			wait: { kind: "bad-selector", tab: "b1", error: "'##' is not a valid selector." },
		}).run("browser_wait", { selector: "##" });
		expect(text(bad)).toBe(`The page cannot use "##" as a CSS selector: '##' is not a valid selector.`);
	});

	it("returns code's value as JSON, cut at its limit, and says why code did not run", async () => {
		expect(text(await setUp().run("browser_evaluate", { expression: "window.app" }))).toBe(
			'Value in tab b1:\n{\n  "user": "Ada"\n}',
		);
		const long = await setUp({
			evaluate: { kind: "value", tab: "b1", json: '"abc', more: 120, page: PAGE },
		}).run("browser_evaluate", { expression: "x" });
		expect(text(long)).toBe('Value in tab b1:\n"abc\n… 120 more characters past what fits here.');
		const threw = await setUp({
			evaluate: { kind: "threw", tab: "b1", error: "ReferenceError: app is not defined" },
		}).run("browser_evaluate", { expression: "app" });
		expect(threw).toMatchObject({ isError: true });
		expect(text(threw)).toBe("The code threw: ReferenceError: app is not defined");
		const remote = await setUp({
			evaluate: { kind: "not-local", tab: "b1", url: "https://github.com/" },
		}).run("browser_evaluate", { expression: "document.cookie" });
		expect(text(remote)).toBe(
			"browser_evaluate runs code only on pages of this machine (localhost and the loopback addresses); https://github.com/ is not one. On other sites the page holds the user's sign-ins: read it with browser_read instead.",
		);
		const signIn = await setUp({
			evaluate: { kind: "sign-in", tab: "b1", url: PAGE.url },
		}).run("browser_evaluate", { expression: "1" });
		expect(text(signIn)).toContain(
			"is a sign-in page: it asks for a password or a one-time code, and Diffra runs no code on it.",
		);
	});

	it("uploads only files inside the session's folder", async () => {
		const { run, calls } = setUp();
		expect(text(await run("browser_upload", { ref: "e7", paths: ["assets/avatar.png"] }))).toBe(
			`Put assets/avatar.png into button “Avatar”. The page is now “Sign in” (${PAGE.url}).`,
		);
		expect(calls).toEqual([["upload", undefined, "e7", [join(folder, "assets", "avatar.png")]]]);
		await expect(run("browser_upload", { ref: "e7", paths: ["../secret.txt"] })).rejects.toThrow(
			"outside the session's folder",
		);
		await expect(run("browser_upload", { ref: "e7", paths: [join(root, "secret.txt")] })).rejects.toThrow(
			"outside the session's folder",
		);
		await expect(run("browser_upload", { ref: "e7", paths: ["assets"] })).rejects.toThrow(
			"assets is a folder, not a file.",
		);
		await expect(run("browser_upload", { ref: "e7", paths: ["assets/avatar.png", "missing.png"] })).rejects.toThrow(
			"missing.png is not in the session's folder.",
		);
		// One bad path stops the whole call before anything reaches the page.
		expect(calls).toHaveLength(1);
		expect(sessionFiles(folder, [join(folder, "assets", "avatar.png")])).toEqual([
			{ full: join(folder, "assets", "avatar.png"), path: "assets/avatar.png" },
		]);
	});

	it("drags one element onto another, and names the reference it could not use", async () => {
		const { run, calls } = setUp();
		const dragged = await run("browser_drag", { from: "e1", to: "e2" });
		expect(text(dragged)).toBe(`Dragged button “Card” onto button “Done”. The page is now “Sign in” (${PAGE.url}).`);
		expect(dragged.details).toEqual({ tab: "b1", target: "“Card” → “Done”" });
		expect(calls).toEqual([["drag", undefined, { from: "e1", to: "e2" }]]);
		const gone = await setUp({
			drag: { kind: "refused", tab: "b1", ref: "e2", refusal: { kind: "missing" } },
		}).run("browser_drag", { from: "e1", to: "e2" });
		expect(text(gone)).toBe(
			"No element [e2] on the page: it changed since you read it. Read it again with browser_read.",
		);
	});

	it("resizes the viewport with both sizes, and back to the pane's with neither", async () => {
		const { run, calls } = setUp();
		expect(text(await run("browser_resize", { width: 375, height: 812 }))).toBe(
			"The page in tab b1 now lays out at 375×812 pixels (the pane is 900×700); browser_screenshot shows it at that size. Resize without a size to go back.",
		);
		expect(text(await run("browser_resize", {}))).toBe("The page in tab b1 follows the pane's size again (900×700).");
		await expect(run("browser_resize", { width: 375 })).rejects.toThrow("Give both width and height, or neither.");
		expect(calls).toEqual([
			["resize", undefined, { width: 375, height: 812 }],
			["resize", undefined, null],
		]);
	});
});
