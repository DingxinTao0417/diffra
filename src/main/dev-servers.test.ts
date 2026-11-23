import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { TerminalsState } from "../shared/terminals.ts";
import { DevServers, type DevServerTerminals, failureLine } from "./dev-servers.ts";
import { launchPath } from "./launch-config.ts";

let folder: string;

beforeEach(() => {
	folder = mkdtempSync(join(tmpdir(), "diffra-servers-"));
	mkdirSync(join(folder, ".diffra"));
});

afterEach(() => {
	rmSync(folder, { recursive: true, force: true });
});

function launch(servers: unknown[]): void {
	writeFileSync(launchPath(folder), JSON.stringify({ servers }));
}

/** Terminal tabs as a dev server sees them, whose processes the test ends, and a port that answers when told. */
function setUp() {
	const tabs: TerminalsState["tabs"] = [];
	const exits = new Map<string, (code: number | null) => void>();
	const calls: string[] = [];
	let answering = false;
	let changes = 0;
	let opened = 0;
	const terminals: DevServerTerminals = {
		openCommand: (name, command, openedBy) => {
			opened += 1;
			const tab = {
				kind: "shell" as const,
				id: `t${opened}`,
				name,
				shell: "bash" as const,
				status: { kind: "running" as const },
				openedBy,
			};
			tabs.push(tab);
			calls.push(`open ${tab.id} ${name}: ${command}`);
			return tab;
		},
		stop: (tabId) => {
			calls.push(`stop ${tabId}`);
		},
		whenExited: (tabId) => new Promise((resolve) => exits.set(tabId, resolve)),
		lastLines: async (tabId) => [
			"node:events:497",
			`Error: listen EADDRINUSE (${tabId})`,
			"    at Server.listen",
			"Node.js v26.5.0",
		],
		close: (tabId) => {
			calls.push(`close ${tabId}`);
			tabs.splice(
				tabs.findIndex((tab) => tab.id === tabId),
				1,
			);
			exits.get(tabId)?.(null);
		},
		state: () => ({ tabs, active: null, unseen: [] }),
	};
	const servers = new DevServers({
		cwd: () => folder,
		terminals,
		probe: async () => answering,
		onChange: () => {
			changes += 1;
		},
	});
	return {
		servers,
		calls,
		exit: (tabId: string, code: number) => exits.get(tabId)?.(code),
		answer: () => {
			answering = true;
		},
		changes: () => changes,
	};
}

const WEB = { name: "web", command: "npm run dev", port: 5173 };

describe("dev servers", () => {
	it("lists launch.json's servers, stopped until started, and says when the file is missing or not valid", async () => {
		const { servers, changes } = setUp();
		await servers.reload();
		expect(servers.file()).toEqual({ kind: "missing" });
		expect(servers.list()).toEqual([]);
		launch([WEB]);
		await servers.reload();
		expect(servers.list()).toEqual([{ ...WEB, path: "/", status: { kind: "stopped" } }]);
		writeFileSync(launchPath(folder), "{");
		await servers.reload();
		expect(servers.file().kind).toBe("invalid");
		rmSync(launchPath(folder));
		await servers.reload();
		expect(servers.file()).toEqual({ kind: "missing" });
		expect(changes()).toBe(4);
		await expect(servers.start("web", "user")).rejects.toThrow("There is no");
	});

	it("starts a server in a tab of its own; it runs once its port answers, and stops when asked", async () => {
		launch([WEB]);
		const { servers, calls, exit, answer } = setUp();
		await expect(servers.start("web", "user")).resolves.toMatchObject({ status: { kind: "starting" } });
		expect(calls).toEqual(["open t1 web: npm run dev"]);
		await expect(servers.settled("web", 200, undefined)).resolves.toMatchObject({ status: { kind: "starting" } });
		answer();
		await expect(servers.settled("web", 5000, undefined)).resolves.toMatchObject({ status: { kind: "running" } });
		expect(servers.url(servers.list()[0] ?? { ...WEB, path: "/", status: { kind: "running" } })).toBe(
			"http://localhost:5173/",
		);
		expect(servers.tabOf("web")).toBe("t1");
		// Starting a running server does nothing.
		await servers.start("web", "diffra");
		expect(calls).toEqual(["open t1 web: npm run dev"]);
		servers.stop("web");
		expect(calls.at(-1)).toBe("stop t1");
		exit("t1", 130);
		await expect.poll(() => servers.list()[0]?.status).toEqual({ kind: "stopped" });
		expect(() => servers.stop("web")).toThrow("web is not running.");
	});

	it("says how a server that exits by itself ended, with its last line, and starts it again in a new tab", async () => {
		launch([WEB, { name: "api", command: "node api.js", port: 8080 }]);
		const { servers, calls, exit } = setUp();
		await servers.start("api", "user");
		exit("t1", 1);
		await expect(servers.settled("api", 5000, undefined)).resolves.toMatchObject({
			status: { kind: "exited", code: 1, line: "Error: listen EADDRINUSE (t1)" },
		});
		await servers.start("api", "user");
		expect(calls).toEqual(["open t1 api: node api.js", "close t1", "open t2 api: node api.js"]);
		expect(servers.list().find((server) => server.name === "api")?.status).toEqual({ kind: "starting" });
		// Closing a server's tab stops it.
		const exited = servers.settled("api", 5000, undefined);
		calls.length = 0;
		await servers.start("web", "user");
		expect(calls).toEqual(["open t3 web: npm run dev"]);
		expect(() => servers.tabOf("docs")).toThrow("docs has no open Terminal tab.");
		await expect(servers.start("docs", "user")).rejects.toThrow('has no server named "docs"; it has web, api.');
		exit("t2", 0);
		await expect(exited).resolves.toMatchObject({ status: { kind: "exited", code: 0 } });
	});

	it("names why a server exited: its error with its message, else a line about a failure, else its last line", () => {
		const crash = [
			"node:events:497",
			"throw er; // Unhandled 'error' event",
			"Error: listen EADDRINUSE: address already in use 127.0.0.1:5173",
			"at Server.setupListenHandle [as _listen2] (node:net:1940:16)",
			"Emitted 'error' event on Server instance at:",
			"Node.js v26.5.0",
		];
		expect(failureLine(crash)).toBe("Error: listen EADDRINUSE: address already in use 127.0.0.1:5173");
		expect(failureLine(["> api@1.0.0 start", "sh: 1: nodemon: not found"])).toBe("sh: 1: nodemon: not found");
		expect(failureLine(["port 8080 in use"])).toBe("port 8080 in use");
		expect(failureLine(["bye"])).toBe("bye");
		expect(failureLine([])).toBeNull();
	});

	it("stops waiting for a server's port when the run stops", async () => {
		launch([WEB]);
		const { servers } = setUp();
		await servers.start("web", "diffra");
		const controller = new AbortController();
		const waiting = servers.settled("web", 60_000, controller.signal);
		controller.abort();
		await expect(waiting).resolves.toMatchObject({ status: { kind: "starting" } });
	});
});
