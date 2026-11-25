import { execFileSync } from "node:child_process";
import {
	chmodSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	realpathSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import type { ExtensionToolContext, ToolDefinition } from "@diffra-ai/cli";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MachinePrompts } from "./machine-prompts.ts";
import { makeLocalFolder, RemotePaths } from "./remote-paths.ts";
import { globMatcher, remoteToolDefinitions } from "./remote-tools.ts";
import { SshConnection } from "./ssh-connection.ts";
import { SshMachine } from "./ssh-machine.ts";
import { startTestServer, type TestServer, testKeyPair } from "./ssh-test-server.ts";

let dir: string;
let home: string;
let project: string;
let server: TestServer;
let connection: SshConnection;
let paths: RemotePaths;
let tools: ToolDefinition[];

// The tools read nothing of a session here: the SDK's own tools take their context as optional.
const noContext = undefined as unknown as ExtensionToolContext;

beforeEach(async () => {
	// The real path: the server reports real paths, and the temporary folder may sit behind a link.
	dir = realpathSync(mkdtempSync(join(tmpdir(), "diffra-remote-tools-")));
	home = join(dir, "home");
	project = join(home, "project");
	mkdirSync(project, { recursive: true });
	const sshDir = join(dir, "ssh");
	mkdirSync(sshDir);
	const pair = testKeyPair();
	writeFileSync(join(sshDir, "id_test"), pair.private);
	// git reads only the test's config, here and on the test server, which runs in this process.
	writeFileSync(join(dir, "gitconfig"), "[user]\n\tname = Diffra Test\n\temail = test@example.invalid\n");
	vi.stubEnv("GIT_CONFIG_GLOBAL", join(dir, "gitconfig"));
	vi.stubEnv("GIT_CONFIG_NOSYSTEM", "1");
	server = await startTestServer({ home, user: "tester", keys: [pair.public] });
	writeFileSync(
		join(sshDir, "known_hosts"),
		`[127.0.0.1]:${server.port} ssh-ed25519 ${server.hostKey.toString("base64")}\n`,
	);
	connection = new SshConnection({
		serverId: "s1",
		name: "test box",
		route: () => ({
			jumps: [],
			target: {
				host: "127.0.0.1",
				port: server.port,
				user: "tester",
				identityFiles: [join(sshDir, "id_test")],
				agent: null,
			},
		}),
		knownHosts: join(sshDir, "known_hosts"),
		prompts: new MachinePrompts(() => {}, 5000),
		onState: () => {},
	});
	const root = join(dir, "local", "s1");
	paths = new RemotePaths(root, `${server.home}/project`);
	makeLocalFolder(root, paths.remoteCwd, process.platform);
	tools = remoteToolDefinitions({ machine: new SshMachine(connection), paths, name: "test box" });
});

afterEach(async () => {
	vi.unstubAllEnvs();
	connection.disconnect();
	await server.close();
	rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

function tool(name: string): ToolDefinition {
	const found = tools.find((each) => each.name === name);
	if (!found) throw new Error(`No tool ${name}`);
	return found;
}

async function call(name: string, params: Record<string, unknown>, signal?: AbortSignal): Promise<string> {
	const result = await tool(name).execute("call-1", params, signal, undefined, noContext);
	return result.content.map((part) => (part.type === "text" ? part.text : "")).join("");
}

describe("remote tools", () => {
	it("replace the built-in tools by name, PowerShell aside", () => {
		expect(tools.map(({ name }) => name)).toEqual(["read", "write", "edit", "ls", "find", "grep", "bash"]);
	});

	it("read reads the remote file, by a relative, absolute or home path", async () => {
		writeFileSync(join(project, "notes.txt"), "first line\nsecond line\n");
		writeFileSync(join(home, ".profile"), "export A=1\n");
		expect(await call("read", { path: "notes.txt" })).toContain("second line");
		expect(await call("read", { path: `${server.home}/project/notes.txt`, offset: 2 })).toContain("second line");
		expect(await call("read", { path: "~/.profile" })).toContain("export A=1");
		await expect(call("read", { path: "missing.txt" })).rejects.toThrow(`${server.home}/project/missing.txt`);
	});

	it("write and edit change the remote file, never a local one", async () => {
		expect(await call("write", { path: "src/new.txt", content: "one two\n" })).toBe(
			"Successfully wrote to src/new.txt",
		);
		expect(readFileSync(join(project, "src", "new.txt"), "utf8")).toBe("one two\n");
		await call("edit", { path: "src/new.txt", edits: [{ oldText: "two", newText: "three" }] });
		expect(readFileSync(join(project, "src", "new.txt"), "utf8")).toBe("one three\n");
		// The model's own path comes back in what the tool says, not the path the SDK resolved.
		expect(await call("write", { path: `${server.home}/out.txt`, content: "x" })).toContain(`${server.home}/out.txt`);
		expect(readFileSync(join(home, "out.txt"), "utf8")).toBe("x");
		await expect(call("edit", { path: "gone.txt", edits: [{ oldText: "a", newText: "b" }] })).rejects.toThrow(
			/gone\.txt/,
		);
		// The local folder that stands for the remote one stays empty.
		expect(existsSync(join(paths.localCwd, "src"))).toBe(false);
	});

	it("ls lists a remote folder, folders with a slash", async () => {
		mkdirSync(join(project, "src"));
		writeFileSync(join(project, "b.txt"), "");
		writeFileSync(join(project, ".env"), "");
		expect(await call("ls", {})).toBe(".env\nb.txt\nsrc/");
		await expect(call("ls", { path: "nothing" })).rejects.toThrow(/not found/i);
	});

	it("bash runs in the remote folder, in bash, and sends none of this machine's environment", async () => {
		process.env.DIFFRA_E2E_SECRET_PROBE = "local only";
		try {
			expect(await call("bash", { command: 'pwd; [ -n "$BASH_VERSION" ] && echo bash' })).toBe(
				`${server.home}/project\nbash\n`,
			);
		} finally {
			delete process.env.DIFFRA_E2E_SECRET_PROBE;
		}
		// The test server runs in this process and has its variables; what the session sent the server has none.
		expect(server.commands().some((command) => command.includes("local only"))).toBe(false);
		await expect(call("bash", { command: "echo oops; exit 3" })).resolves.toContain("oops");
	});

	it("bash stops the remote command on abort and at its timeout", async () => {
		const controller = new AbortController();
		const running = call("bash", { command: "echo started; sleep 30" }, controller.signal);
		await sleep(800);
		controller.abort();
		await expect(running).rejects.toThrow(/aborted/);
		await expect(call("bash", { command: "sleep 5", timeout: 1 })).rejects.toThrow(/timed out after 1 seconds/);
	});

	it("find lists remote files by glob, git's view in a repository", async () => {
		mkdirSync(join(project, "src", "deep"), { recursive: true });
		mkdirSync(join(project, "node_modules", "pkg"), { recursive: true });
		writeFileSync(join(project, "src", "a.ts"), "");
		writeFileSync(join(project, "src", "deep", "b.ts"), "");
		writeFileSync(join(project, "node_modules", "pkg", "c.ts"), "");
		writeFileSync(join(project, "README.md"), "");
		expect((await call("find", { pattern: "*.ts" })).split("\n").sort()).toEqual(["src/a.ts", "src/deep/b.ts"]);
		expect(await call("find", { pattern: "src/*.ts" })).toBe("src/a.ts");
		expect(await call("find", { pattern: "**/deep/*.ts" })).toBe("src/deep/b.ts");
		expect(await call("find", { pattern: "*.md", path: "src" })).toBe("No files found matching pattern");
		// In a repository, what .gitignore leaves out stays out.
		writeFileSync(join(project, ".gitignore"), "src/deep/\nnode_modules/\n");
		execFileSync("git", ["init", "-q"], { cwd: project });
		expect((await call("find", { pattern: "*.ts" })).split("\n")).toEqual(["src/a.ts"]);
	});

	it("grep searches remote files with grep -rn where the machine has no rg", async () => {
		mkdirSync(join(project, "src"));
		writeFileSync(join(project, "src", "a.ts"), "const limit = 10;\nconst other = 1;\nexport const LIMIT = limit;\n");
		writeFileSync(join(project, "notes.md"), "the limit is ten\n");
		expect(await call("grep", { pattern: "limit", glob: "*.ts" })).toBe(
			"src/a.ts:1: const limit = 10;\nsrc/a.ts:3: export const LIMIT = limit;",
		);
		expect(await call("grep", { pattern: "LIMIT =", ignoreCase: true, literal: true, path: "src" })).toBe(
			"a.ts:1: const limit = 10;\na.ts:3: export const LIMIT = limit;",
		);
		expect(await call("grep", { pattern: "other", context: 1, path: "src/a.ts" })).toBe(
			"a.ts-1- const limit = 10;\na.ts:2: const other = 1;\na.ts-3- export const LIMIT = limit;",
		);
		expect(await call("grep", { pattern: "limit", limit: 1, glob: "src/*.ts" })).toBe(
			"src/a.ts:1: const limit = 10;\n\n[1 matches limit reached. Use limit=2 for more, or refine pattern]",
		);
		expect(await call("grep", { pattern: "nowhere" })).toBe("No matches found");
	});

	it("grep runs the machine's rg where it has one and reads its JSON", async () => {
		const bin = join(dir, "bin");
		mkdirSync(bin);
		// An rg that records its arguments and answers as rg --json does.
		const event = (type: string, line: number, text: string) =>
			JSON.stringify({
				type,
				data: { path: { text: "./src/a.ts" }, line_number: line, lines: { text: `${text}\n` } },
			});
		writeFileSync(
			join(bin, "rg"),
			`#!/bin/sh\nprintf '%s\\n' "$@" > "${server.home}/rg-args"\ncat <<'EOF'\n${event("begin", 0, "")}\n${event("context", 1, "before")}\n${event("match", 2, "the match")}\nEOF\n`,
		);
		chmodSync(join(bin, "rg"), 0o755);
		const path = process.env.PATH;
		process.env.PATH = `${bin}${delimiter}${path}`;
		try {
			expect(await call("grep", { pattern: "match", glob: "*.ts", ignoreCase: true, context: 1 })).toBe(
				"src/a.ts-1- before\nsrc/a.ts:2: the match",
			);
		} finally {
			process.env.PATH = path;
		}
		const args = readFileSync(join(home, "rg-args"), "utf8").trim().split("\n");
		expect(args).toEqual(
			expect.arrayContaining(["--json", "--ignore-case", "--glob", "*.ts", "--context", "1", "--", "match", "."]),
		);
	});

	it("answer a dropped connection as such, and connect again on the next call", async () => {
		writeFileSync(join(project, "notes.txt"), "hello");
		const running = call("bash", { command: "sleep 30" });
		await sleep(800);
		server.dropAll();
		await expect(running).rejects.toThrow("The connection to test box was lost; Diffra is reconnecting.");
		expect(await call("read", { path: "notes.txt" })).toBe("hello");
		await server.close();
		connection.disconnect();
		await expect(call("read", { path: "notes.txt" })).rejects.toThrow(
			"The connection to test box was lost; Diffra is reconnecting.",
		);
	});
});

describe("globMatcher", () => {
	it("matches as fd does: names without a slash, paths with one, dot files, smart case", () => {
		expect(globMatcher("*.ts")("src/deep/a.ts")).toBe(true);
		expect(globMatcher("*.ts")(".hidden.ts")).toBe(true);
		expect(globMatcher("src/*.ts")("src/deep/a.ts")).toBe(false);
		expect(globMatcher("src/**/*.ts")("src/deep/a.ts")).toBe(true);
		expect(globMatcher("src/**/*.ts")("src/a.ts")).toBe(true);
		expect(globMatcher("./src/*.{ts,tsx}")("src/a.tsx")).toBe(true);
		expect(globMatcher("[ab].md")("b.md")).toBe(true);
		expect(globMatcher("[!ab].md")("b.md")).toBe(false);
		expect(globMatcher("readme.md")("README.md")).toBe(true);
		expect(globMatcher("README.md")("readme.md")).toBe(false);
	});
});
