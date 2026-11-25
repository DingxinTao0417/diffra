import { execFileSync } from "node:child_process";
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	realpathSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fauxAssistantMessage, fauxProvider, fauxToolCall, type TranscriptContext } from "@diffra-ai/ai";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionSnapshot } from "../shared/session.ts";
import { translate } from "../shared/strings.ts";
import { GitService } from "./git-service.ts";
import { MachinePrompts } from "./machine-prompts.ts";
import { machineGitFiles, machineToolRunner } from "./machine-tools.ts";
import { listRemoteFiles, RemoteFiles } from "./remote-files.ts";
import { makeLocalFolder, RemotePaths, remoteSessionDir } from "./remote-paths.ts";
import { type RemoteTarget, remoteContextFiles } from "./remote-session.ts";
import { SessionHost } from "./session-host.ts";
import { SshConnection } from "./ssh-connection.ts";
import { SshMachine } from "./ssh-machine.ts";
import { startTestServer, type TestServer, testKeyPair } from "./ssh-test-server.ts";
import type { StreamTarget } from "./streams.ts";
import { makeFauxTheDefault } from "./test-support.ts";

let dir: string;
let home: string;
let project: string;
let server: TestServer;
let connection: SshConnection;
let machine: SshMachine;
let host: SessionHost | undefined;

beforeEach(async () => {
	// The real path: the server reports real paths, and the temporary folder may sit behind a link.
	dir = realpathSync(mkdtempSync(join(tmpdir(), "diffra-remote-session-")));
	home = join(dir, "home");
	project = join(home, "project");
	mkdirSync(project, { recursive: true });
	const sshDir = join(dir, "ssh");
	mkdirSync(sshDir);
	const pair = testKeyPair();
	writeFileSync(join(sshDir, "id_test"), pair.private);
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
	machine = new SshMachine(connection);
	// Sessions, settings and credentials go to a temporary agent folder, never the user's ~/.diffra; git reads only
	// the test's config, here and on the test server, which runs in this process.
	vi.stubEnv("DIFFRA_CODING_AGENT_DIR", join(dir, "agent"));
	writeFileSync(join(dir, "gitconfig"), "[user]\n\tname = Diffra Test\n\temail = test@example.invalid\n");
	vi.stubEnv("GIT_CONFIG_GLOBAL", join(dir, "gitconfig"));
	vi.stubEnv("GIT_CONFIG_NOSYSTEM", "1");
	makeFauxTheDefault(join(dir, "agent"));
});

afterEach(async () => {
	await host?.dispose();
	host = undefined;
	vi.unstubAllEnvs();
	connection.disconnect();
	await server.close();
	rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

describe("remote context files", () => {
	it("reads the remote folder's context files and those above it, the outermost first", async () => {
		writeFileSync(join(home, "AGENTS.md"), "home rules");
		writeFileSync(join(project, "CLAUDE.md"), "project rules");
		mkdirSync(join(project, "sub"));
		writeFileSync(join(project, "sub", "AGENTS.md"), "sub rules");
		writeFileSync(join(project, "sub", "AGENTS.override.md"), "override rules");
		const files = await remoteContextFiles(machine, `${server.home}/project/sub`);
		expect(files.filter(({ path }) => path.startsWith(server.home))).toEqual([
			{ path: `${server.home}/AGENTS.md`, content: "home rules" },
			{ path: `${server.home}/project/CLAUDE.md`, content: "project rules" },
			{ path: `${server.home}/project/sub/AGENTS.override.md`, content: "override rules" },
		]);
	});
});

describe("a remote session", () => {
	function target(): RemoteTarget {
		const root = join(dir, "local", "s1");
		const paths = new RemotePaths(root, `${server.home}/project`);
		makeLocalFolder(root, paths.remoteCwd, process.platform);
		return {
			machine,
			machineId: "s1",
			name: "test box",
			paths,
			sessionDir: remoteSessionDir(join(dir, "agent", "sessions"), { kind: "ssh", serverId: "s1" }),
		};
	}

	function watch(id: string) {
		const stream = host?.stream(id);
		if (!stream) throw new Error(`No stream for ${id}`);
		const window: StreamTarget = { id: 1, send: () => {}, once: () => {} };
		return (): SessionSnapshot => stream.subscribe(window).snapshot;
	}

	it("runs its tools on the machine, with its context files and its folder as the working directory", async () => {
		writeFileSync(join(project, "AGENTS.md"), "Remote project rules.");
		writeFileSync(join(project, "hello.txt"), "hello from the server\n");
		const remote = target();
		const provider = fauxProvider();
		let system = "";
		provider.setResponses([
			(context: TranscriptContext) => {
				const message = context.messages.find((each) => each.role === "system");
				system = JSON.stringify(message);
				return fauxAssistantMessage(
					[
						fauxToolCall("read", { path: "hello.txt" }),
						fauxToolCall("edit", { path: "hello.txt", edits: [{ oldText: "hello", newText: "goodbye" }] }),
						fauxToolCall("bash", { command: "echo ran > ran.txt; pwd" }),
					],
					{ stopReason: "toolUse" },
				);
			},
			() => fauxAssistantMessage("Done."),
		]);
		host = new SessionHost({
			t: (key, values) => translate("en", key, values),
			onChange: () => {},
			onUnseenRun: () => {},
			onDecision: () => {},
			trusted: () => true,
			extensionFactories: [],
			registerProviders: (runtime) => runtime.registerNativeProvider(provider.provider),
			remote: async () => remote,
		});
		const id = await host.create("w1", remote.paths.localCwd);
		const current = watch(id);
		host.prompt(id, "change it");
		await vi.waitFor(() => expect(current().running).toBe(false), { timeout: 20_000 });
		await vi.waitFor(() => expect(current().items.at(-1)).toMatchObject({ kind: "actions" }), { timeout: 20_000 });
		// The remote files changed; nothing was written next to the local stand-in.
		expect(readFileSync(join(project, "hello.txt"), "utf8")).toBe("goodbye from the server\n");
		expect(readFileSync(join(project, "ran.txt"), "utf8")).toBe("ran\n");
		expect(readdirSync(remote.paths.localCwd)).toEqual([]);
		// The model saw the remote folder as its working directory and the remote AGENTS.md.
		expect(system).toContain(`${server.home}/project`);
		expect(system).toContain("Remote project rules.");
		expect(system).not.toContain(remote.paths.localCwd.replaceAll("\\", "/"));
		// The steps name the remote files as the folder's, and the bash call printed the remote folder.
		const steps = current().items.filter((item) => item.kind === "tool");
		expect(steps.map((step) => (step.kind === "tool" ? [step.step.kind, step.status] : null))).toEqual([
			["read", "done"],
			["edit", "done"],
			["command", "done"],
		]);
		expect(steps[0]).toMatchObject({ step: { path: "hello.txt" } });
		expect(steps[2]).toMatchObject({ output: expect.stringContaining(`${server.home}/project`) });
		// A remote session records no turn to undo, and is not trusted for project resources.
		expect(current().items.some((item) => item.kind === "turn_files")).toBe(false);
		expect(current().approval.trusted).toBe(false);
		// Its sessions are kept apart from the CLI's.
		expect(existsSync(remote.sessionDir)).toBe(true);
	});

	it("opens terminal tabs and the Files pane on the machine", async () => {
		writeFileSync(join(project, "hello.txt"), "hello");
		mkdirSync(join(project, "src"));
		const remote = target();
		const provider = fauxProvider();
		host = new SessionHost({
			t: (key, values) => translate("en", key, values),
			onChange: () => {},
			onUnseenRun: () => {},
			onDecision: () => {},
			trusted: () => true,
			extensionFactories: [],
			registerProviders: (runtime) => runtime.registerNativeProvider(provider.provider),
			remote: async () => remote,
		});
		const id = await host.create("w1", remote.paths.localCwd);
		// The tab runs the machine's login shell, named after its program.
		expect(host.terminalShells(id)).toEqual([{ kind: "login", name: "bash" }]);
		const tab = host.openTerminal(id, null);
		const stream = host.terminalStream(id, tab);
		if (!stream) throw new Error("No terminal stream.");
		const received: string[] = [];
		stream.subscribe({
			id: 2,
			send: (_channel, message) => {
				const output = (message as { event: { kind: string; data?: string } }).event;
				if (output.kind === "data") received.push(output.data ?? "");
			},
			once: () => {},
		});
		host.writeTerminal(id, tab, "pwd\n");
		await vi.waitFor(() => expect(received.join("")).toContain(`${server.home}/project`), { timeout: 10_000 });
		// The Files pane lists and reads the remote folder.
		const files = host.files(id);
		expect(files.folder).toBe(`${server.home}/project`);
		expect((await files.list("")).entries.map(({ name, kind }) => [name, kind])).toEqual([
			["src", "folder"],
			["hello.txt", "file"],
		]);
		expect(await files.read("hello.txt", false)).toMatchObject({ kind: "text", text: "hello" });
		expect(await files.read("gone.txt", false)).toEqual({ kind: "missing" });
		expect(() => files.resolve("../outside")).toThrow(/outside/);
		expect(await files.search("hello")).toEqual(["hello.txt"]);
		await host.close(id);
	});
});

describe("the remote panes' git and files", () => {
	it("runs git on the machine for the Changes pane and the tree's statuses", async () => {
		writeFileSync(join(project, "a.txt"), "one\n");
		execFileSync("git", ["init", "-q", "-b", "main"], { cwd: project });
		execFileSync("git", ["add", "."], { cwd: project });
		execFileSync("git", ["commit", "-qm", "init"], { cwd: project });
		writeFileSync(join(project, "a.txt"), "one\ntwo\n");
		writeFileSync(join(project, "new.txt"), "fresh\n");
		const git = new GitService(machineToolRunner(machine, "test box"), machineGitFiles(machine));
		const cwd = `${server.home}/project`;
		const read = await git.read(cwd, { kind: "uncommitted" }, []);
		if (read.kind !== "repo") throw new Error(`Not a repository: ${read.kind}`);
		expect(read.repo).toMatchObject({ root: cwd, branch: "main" });
		expect(read.files.map(({ path, status }) => [path, status])).toEqual([
			["a.txt", "modified"],
			["new.txt", "untracked"],
		]);
		expect(await git.diff(cwd, { kind: "uncommitted" }, "new.txt")).toMatchObject({ kind: "text" });
		await git.stage(cwd, "a.txt", null);
		expect(await git.branch(cwd)).toBe("main");
		const status = await git.treeStatus(cwd);
		expect(status?.changed.get("a.txt")).toBe("modified");
		await git.revert(cwd, { kind: "uncommitted" }, "new.txt", null);
		expect(existsSync(join(project, "new.txt"))).toBe(false);
		await git.setIdentity(cwd, "Remote T", "t@example.invalid");
		expect(await git.commit(cwd, "second", false)).toMatchObject({ kind: "done", value: { subject: "second" } });
		expect(await git.read(cwd, { kind: "uncommitted" }, [])).toMatchObject({ kind: "repo", files: [] });
		// Each git call is an exec over SSH; on Windows each one starts Git Bash.
	}, 60_000);

	it("says the folder is no repository, and lists files without git", async () => {
		writeFileSync(join(project, "a.txt"), "");
		mkdirSync(join(project, "node_modules"));
		writeFileSync(join(project, "node_modules", "dep.js"), "");
		const git = new GitService(machineToolRunner(machine, "test box"), machineGitFiles(machine));
		expect(await git.read(`${server.home}/project`, { kind: "uncommitted" }, [])).toEqual({ kind: "not-repo" });
		expect(await listRemoteFiles(machine, `${server.home}/project`)).toEqual(["a.txt"]);
		const files = new RemoteFiles({
			machine,
			folder: `${server.home}/project`,
			treeStatus: async () => null,
			search: async () => [],
		});
		expect(files.resolve("a.txt")).toEqual({ full: `${server.home}/project/a.txt`, path: "a.txt" });
	});
});
