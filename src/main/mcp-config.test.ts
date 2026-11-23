import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
	patchMcpServer,
	projectMcpFile,
	readMcpServers,
	readServerLog,
	removeMcpServer,
	saveMcpServer,
	sessionState,
} from "./mcp-config.ts";

let root: string;
let agentDir: string;
let project: string;

const write = (path: string, content: unknown) => {
	mkdirSync(join(path, ".."), { recursive: true });
	writeFileSync(path, typeof content === "string" ? content : JSON.stringify(content, null, "\t"));
};
const json = (path: string) => JSON.parse(readFileSync(path, "utf8"));

beforeEach(() => {
	root = mkdtempSync(join(tmpdir(), "diffra-mcp-"));
	agentDir = join(root, "agent");
	project = join(root, "project");
	mkdirSync(project, { recursive: true });
});

afterEach(() => {
	rmSync(root, { recursive: true, force: true });
});

describe("readMcpServers", () => {
	it("reads the user's servers and a trusted project's, which replace or override them", () => {
		write(join(agentDir, "mcp.json"), {
			mcpServers: {
				github: { url: "https://api.githubcopilot.com/mcp/", headers: { Authorization: "Bearer gh-test-token" } },
				linear: { url: "https://mcp.linear.app/mcp", exposure: "codemode-deferred" },
				docs: { command: "npx", args: ["-y", "docs-mcp"], description: "Search the docs" },
			},
		});
		write(projectMcpFile(project), {
			autoEnableCodemode: false,
			mcpServers: {
				github: { enabled: false },
				docs: { command: "uvx", args: ["docs-mcp"] },
				sentry: { command: "npx", args: ["-y", "@sentry/mcp-server"], env: { SENTRY_TOKEN: "sentry-test-token" } },
			},
		});
		const { servers, errors, autoEnableCodemode } = readMcpServers(agentDir, { folder: project, trusted: true });
		expect(errors).toEqual([]);
		expect(autoEnableCodemode).toBe(false);
		expect(servers.map(({ name, scope, enabled, exposure }) => [name, scope, enabled, exposure])).toEqual([
			["github", "global", false, "codemode"],
			["linear", "global", true, "codemode"],
			["docs", "project", true, "codemode"],
			["sentry", "project", true, "codemode"],
		]);
		const [github, linear, docs, sentry] = servers;
		expect(github?.override).toEqual({ enabled: false, exposure: null });
		expect(github?.oauth).toBe(false);
		expect(linear?.oauth).toBe(true);
		expect(docs?.spec).toEqual({ kind: "stdio", command: "uvx", args: ["docs-mcp"], env: {} });
		expect(docs?.file).toBe(projectMcpFile(project));
		expect(sentry?.spec).toEqual({
			kind: "stdio",
			command: "npx",
			args: ["-y", "@sentry/mcp-server"],
			env: { SENTRY_TOKEN: "sentry-test-token" },
		});
		// Untrusted, the project's file is not read, as the SDK does not read it.
		expect(readMcpServers(agentDir, { folder: project, trusted: false }).servers.map(({ name }) => name)).toEqual([
			"github",
			"linear",
			"docs",
		]);
	});

	it("reports the entries the SDK skips, and the files it cannot read", () => {
		write(join(agentDir, "mcp.json"), {
			mcpServers: {
				"bad name": { command: "x" },
				old: { type: "sse", url: "https://example.com/sse" },
				nothing: {},
				"my-tools": { command: "a" },
				my_tools: { command: "b" },
				keyed: { url: "https://example.com/mcp", auth: { provider: "radius" } },
			},
		});
		write(projectMcpFile(project), {
			mcpServers: {
				stray: { enabled: false },
				keyed: { url: "https://example.com/mcp", auth: { provider: "radius" } },
				extra: { enabled: false, env: { A: "1" } },
			},
		});
		const { servers, errors } = readMcpServers(agentDir, { folder: project, trusted: true });
		expect(servers.map(({ name }) => name)).toEqual(["my-tools", "keyed"]);
		expect(errors).toEqual([
			expect.stringContaining('server "bad name": names may only contain'),
			expect.stringContaining('server "old": the SSE transport is not supported'),
			expect.stringContaining('server "nothing": needs "command" or "url"'),
			expect.stringContaining('server "my_tools" conflicts with "my-tools"'),
			expect.stringContaining('server "stray" needs "command" or "url", or a global server to override'),
			expect.stringContaining('server "keyed": auth is only allowed in the global mcp.json'),
			expect.stringContaining('server "extra" needs "command" or "url"'),
		]);
		write(join(agentDir, "mcp.json"), "{ not json");
		expect(readMcpServers(agentDir, null).errors).toEqual([expect.stringContaining(join(agentDir, "mcp.json"))]);
	});
});

describe("writing mcp.json", () => {
	it("adds a server, changes its transport keeping its other fields and the file's indentation, and removes it", () => {
		const file = join(agentDir, "mcp.json");
		write(file, '{\n    "autoEnableCodemode": true,\n    "mcpServers": {}\n}\n');
		saveMcpServer(file, "local-echo", { kind: "stdio", command: "node", args: ["echo.js"], env: { MODE: "test" } });
		expect(readFileSync(file, "utf8")).toContain('\n    "mcpServers": {\n        "local-echo"');
		patchMcpServer(file, "local-echo", { exposure: "direct" }, false);
		saveMcpServer(file, "local-echo", { kind: "http", url: "https://example.com/mcp", headers: {} });
		expect(json(file)).toEqual({
			autoEnableCodemode: true,
			mcpServers: { "local-echo": { url: "https://example.com/mcp", exposure: "direct" } },
		});
		removeMcpServer(file, "local-echo");
		expect(json(file).mcpServers).toEqual({});
		expect(() => removeMcpServer(file, "local-echo")).toThrow(/does not define/);
	});

	it("drops the defaults from a server's own entry and keeps them in a project override, as /mcp saves them", () => {
		const file = join(agentDir, "mcp.json");
		write(file, { mcpServers: { docs: { command: "npx", enabled: false, exposure: "hidden" } } });
		patchMcpServer(file, "docs", { enabled: true, exposure: "codemode" }, false);
		expect(json(file).mcpServers.docs).toEqual({ command: "npx" });
		const override = projectMcpFile(project);
		patchMcpServer(override, "docs", { enabled: false }, true);
		expect(json(override)).toEqual({ mcpServers: { docs: { enabled: false } } });
		patchMcpServer(override, "docs", { enabled: true }, true);
		expect(json(override)).toEqual({ mcpServers: { docs: { enabled: true } } });
		expect(() => patchMcpServer(file, "missing", { enabled: false }, false)).toThrow(/does not define/);
	});
});

describe("what the page shows of a server", () => {
	it("counts the tools a session registered for a server, not the ones it withdrew", () => {
		const [server] = readServers({ mcpServers: { "local-echo": { command: "node" } } });
		if (!server) throw new Error("No server.");
		const tools = [
			{ namespace: "mcp__local_echo", exposure: "codemode" },
			{ namespace: "mcp__local_echo", exposure: "codemode" },
			{ namespace: "mcp__local_echo", exposure: "hidden" },
			{ namespace: "mcp__other", exposure: "direct" },
		];
		expect(sessionState(server, tools)).toEqual({ kind: "tools", count: 2 });
		expect(sessionState(server, [])).toEqual({ kind: "none" });
	});

	it("reads one server's lines from the end of mcp.log, with their continuation lines", () => {
		const log = join(agentDir, "mcp.log");
		write(
			log,
			[
				"2026-11-23T06:00:00.000Z [local-echo] info echo: started",
				"2026-11-23T06:00:01.000Z [github] warning api: rate limited",
				"2026-11-23T06:00:02.000Z [local-echo] error echo: failed",
				"    at handler (echo.js:3)",
				"",
			].join("\n"),
		);
		expect(readServerLog(log, "local-echo")).toEqual([
			"2026-11-23T06:00:00.000Z [local-echo] info echo: started",
			"2026-11-23T06:00:02.000Z [local-echo] error echo: failed",
			"    at handler (echo.js:3)",
		]);
		expect(readServerLog(join(agentDir, "none.log"), "x")).toEqual([]);
	});
});

function readServers(content: unknown) {
	write(join(agentDir, "mcp.json"), content);
	return readMcpServers(agentDir, null).servers;
}
