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
import { setTimeout as sleep } from "node:timers/promises";
import ssh2 from "ssh2";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { MachinePrompt, PromptAnswer } from "../shared/servers.ts";
import { fingerprint } from "./known-hosts.ts";
import { FileTooLarge, NotFound, runText } from "./machine.ts";
import { MachinePrompts } from "./machine-prompts.ts";
import { SshConnection, type SshEndpoint } from "./ssh-connection.ts";
import { SshMachine } from "./ssh-machine.ts";
import { startTestServer, type TestServer, testKeyPair } from "./ssh-test-server.ts";

const USER = "tester";
let dir: string;
let home: string;
let sshDir: string;
let keyFile: string;
let publicKey: string;
let server: TestServer;
let asked: MachinePrompt[];
let answerWith: (prompt: MachinePrompt) => PromptAnswer;
let prompts: MachinePrompts;
let states: string[];
const open: SshConnection[] = [];

beforeEach(async () => {
	// The real path: the server reports real paths, and the temporary folder may sit behind a link.
	dir = realpathSync(mkdtempSync(join(tmpdir(), "diffra-ssh-")));
	home = join(dir, "home");
	sshDir = join(dir, "ssh");
	mkdirSync(home);
	mkdirSync(sshDir);
	const pair = testKeyPair();
	keyFile = join(sshDir, "id_test");
	writeFileSync(keyFile, pair.private);
	publicKey = pair.public;
	server = await startTestServer({ home, user: USER, keys: [publicKey], password: "right" });
	asked = [];
	states = [];
	answerWith = () => ({ kind: "accept" });
	prompts = new MachinePrompts(() => {
		for (const prompt of prompts.list()) {
			if (asked.some(({ id }) => id === prompt.id)) continue;
			asked.push(prompt);
			queueMicrotask(() => prompts.answer(prompt.id, answerWith(prompt)));
		}
	}, 5000);
});

afterEach(async () => {
	for (const connection of open.splice(0)) connection.disconnect();
	await server.close();
	rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

function endpoint(overrides: Partial<SshEndpoint> = {}, port = server.port): SshEndpoint {
	return { host: "127.0.0.1", port, user: USER, identityFiles: [keyFile], agent: null, ...overrides };
}

function connection(target = endpoint(), jumps: SshEndpoint[] = []): SshConnection {
	const made = new SshConnection({
		serverId: "s1",
		name: "test",
		route: () => ({ jumps, target }),
		knownHosts: join(sshDir, "known_hosts"),
		prompts,
		onState: (state) => states.push(state.kind),
	});
	open.push(made);
	return made;
}

function knownHost(port = server.port, key = server.hostKey) {
	writeFileSync(join(sshDir, "known_hosts"), `[127.0.0.1]:${port} ssh-ed25519 ${key.toString("base64")}\n`, {
		flag: "a",
	});
}

describe("host keys", () => {
	it("asks about an unknown host with its fingerprint and adds it to known_hosts when accepted", async () => {
		const machine = new SshMachine(connection());
		expect(await machine.home()).toBe(server.home);
		expect(asked.map(({ ask }) => ask)).toEqual([
			{
				kind: "host-key",
				host: `127.0.0.1:${server.port}`,
				keyType: "ssh-ed25519",
				fingerprint: fingerprint(server.hostKey),
			},
		]);
		expect(readFileSync(join(sshDir, "known_hosts"), "utf8")).toBe(
			`[127.0.0.1]:${server.port} ssh-ed25519 ${server.hostKey.toString("base64")}\n`,
		);
	});

	it("connects to a known host without asking", async () => {
		knownHost();
		await new SshMachine(connection()).home();
		expect(asked).toEqual([]);
	});

	it("refuses a host whose key changed, and fails without asking", async () => {
		const other = ssh2.utils.parseKey(testKeyPair().public);
		if (other instanceof Error) throw other;
		knownHost(server.port, other.getPublicSSH());
		const made = connection();
		await expect(made.connect()).rejects.toThrow(/host key of 127\.0\.0\.1 has changed/);
		expect(asked).toEqual([]);
		expect(made.state).toMatchObject({ kind: "failed" });
	});

	it("fails when the user cancels the host key question, and adds nothing", async () => {
		answerWith = () => ({ kind: "cancel" });
		await expect(connection().connect()).rejects.toThrow("Cancelled.");
		expect(existsSync(join(sshDir, "known_hosts"))).toBe(false);
	});
});

describe("sign-in", () => {
	beforeEach(() => knownHost());

	it("asks for a key's passphrase, again after a wrong one", async () => {
		const pair = testKeyPair("sesame");
		await server.close();
		server = await startTestServer({ home, user: USER, keys: [pair.public] });
		knownHost();
		writeFileSync(keyFile, pair.private);
		const typed = ["wrong", "sesame"];
		answerWith = () => ({ kind: "secret", value: typed.shift() ?? "" });
		await connection().connect();
		expect(asked.map(({ ask }) => ask)).toEqual([
			{ kind: "passphrase", keyFile, retry: false },
			{ kind: "passphrase", keyFile, retry: true },
		]);
	});

	it("falls back to a password asked in a window when no key signs in", async () => {
		answerWith = () => ({ kind: "secret", value: "right" });
		await connection(endpoint({ identityFiles: [join(sshDir, "missing")] })).connect();
		expect(asked.map(({ ask }) => ask.kind)).toEqual(["password"]);
	});

	it("asks keyboard-interactive questions and sends the answers", async () => {
		await server.close();
		server = await startTestServer({
			home,
			user: USER,
			keyboard: [
				{ prompt: "Password: ", answer: "right" },
				{ prompt: "Code: ", answer: "123456" },
			],
		});
		knownHost();
		answerWith = () => ({ kind: "answers", values: ["right", "123456"] });
		await connection(endpoint({ identityFiles: [] })).connect();
		expect(asked.map(({ ask }) => ask)).toEqual([
			{
				kind: "keyboard-interactive",
				name: "Two steps",
				instructions: "Answer each",
				questions: [
					{ text: "Password: ", echo: false },
					{ text: "Code: ", echo: false },
				],
			},
		]);
	});

	it("connects through a jump host", async () => {
		const target = await startTestServer({ home, user: USER, keys: [publicKey] });
		try {
			knownHost(target.port, target.hostKey);
			const machine = new SshMachine(connection(endpoint({}, target.port), [endpoint()]));
			expect(await machine.home()).toBe(target.home);
			expect(server.connections()).toBe(1);
			expect(target.connections()).toBe(1);
		} finally {
			await target.close();
		}
	});
});

describe("SshMachine", () => {
	let machine: SshMachine;

	beforeEach(() => {
		knownHost();
		machine = new SshMachine(connection());
	});

	it("runs commands in a folder with variables and input, streaming output and the exit code", async () => {
		mkdirSync(join(home, "work"));
		const chunks: string[] = [];
		const end = await machine.run('pwd; echo "$GREETING"; cat; echo oops >&2; exit 3', {
			cwd: `${server.home}/work`,
			env: { GREETING: "hello 'there'" },
			stdin: "from stdin\n",
			onData: (chunk, stream) => chunks.push(`${stream}:${chunk.toString("utf8")}`),
		});
		expect(end).toEqual({ kind: "exit", code: 3 });
		const stdout = chunks
			.filter((chunk) => chunk.startsWith("stdout:"))
			.map((chunk) => chunk.slice(7))
			.join("");
		expect(stdout).toBe(`${server.home}/work\nhello 'there'\nfrom stdin\n`);
		expect(chunks.filter((chunk) => chunk.startsWith("stderr:")).join("")).toBe("stderr:oops\n");
	});

	it("shares one connection between commands and files", async () => {
		await machine.run("true", { cwd: server.home });
		await machine.writeFile(`${server.home}/a.txt`, "a");
		await machine.list(server.home);
		await Promise.all([machine.run("true", { cwd: server.home }), machine.stat(`${server.home}/a.txt`)]);
		expect(server.connections()).toBe(1);
	});

	it("reads, writes, lists, stats, renames and removes files over SFTP", async () => {
		const file = `${server.home}/notes.txt`;
		await machine.writeFile(file, "first");
		await machine.writeFile(file, Buffer.from("second"));
		expect((await machine.readFile(file, 100)).toString()).toBe("second");
		// Written to a temporary name and renamed: nothing is left beside it.
		expect(readdirSync(home)).toEqual(["notes.txt"]);
		await expect(machine.readFile(file, 3)).rejects.toBeInstanceOf(FileTooLarge);
		await expect(machine.readFile(`${server.home}/none`, 3)).rejects.toBeInstanceOf(NotFound);
		expect(await machine.stat(file)).toMatchObject({ kind: "file", size: 6 });
		expect(await machine.stat(`${server.home}/none`)).toBeNull();
		await machine.mkdir(`${server.home}/a/b/c`);
		expect(await machine.stat(`${server.home}/a/b/c`)).toMatchObject({ kind: "directory" });
		const listed = await machine.list(server.home);
		expect(listed.map(({ name, kind }) => [name, kind]).sort()).toEqual([
			["a", "directory"],
			["notes.txt", "file"],
		]);
		await machine.rename(file, `${server.home}/a/moved.txt`);
		expect(existsSync(join(home, "a", "moved.txt"))).toBe(true);
		await machine.remove(`${server.home}/a/moved.txt`, false);
		await machine.remove(`${server.home}/a`, true);
		expect(readdirSync(home)).toEqual([]);
		await expect(machine.remove(`${server.home}/a`, false)).rejects.toBeInstanceOf(NotFound);
		expect(await machine.realPath(`${server.home}/.`)).toBe(server.home);
	});

	it("knows its facts and which commands it has", async () => {
		expect(await machine.facts()).toMatchObject({ pathStyle: "posix", home: server.home });
		expect(await machine.hasCommand("sh")).toBe(true);
		expect(await machine.hasCommand("no-such-program-here")).toBe(false);
	});

	it("opens a login shell in a folder through a pseudoterminal", async () => {
		const shell = await machine.shell({ cwd: server.home, cols: 80, rows: 24 });
		let output = "";
		shell.onData((data) => {
			output += data;
		});
		const exited = new Promise<number>((resolve) => shell.onExit(({ exitCode }) => resolve(exitCode)));
		shell.resize(100, 30);
		shell.write("pwd; exit 4\n");
		expect(await exited).toBe(4);
		expect(output).toContain(server.home);
	});

	it("ends the command's whole process group on abort", async () => {
		const controller = new AbortController();
		let printed = "";
		const running = machine.run("sleep 30 & echo $! > child.pid; echo started; sleep 30", {
			cwd: server.home,
			signal: controller.signal,
			onData: (chunk) => {
				printed += chunk.toString();
			},
		});
		while (!printed.includes("started")) await sleep(50);
		const child = readFileSync(join(home, "child.pid"), "utf8").trim();
		controller.abort();
		expect(await running).toEqual({ kind: "aborted" });
		// The background child was in the group too: it is gone, not left running on the server.
		let alive = true;
		for (let tries = 0; tries < 40 && alive; tries += 1) {
			const check = await runText(machine, `kill -0 ${child}`, { cwd: server.home });
			alive = check.end.kind === "exit" && check.end.code === 0;
			if (alive) await sleep(100);
		}
		expect(alive).toBe(false);
		expect(server.commands().some((command) => command.includes(`kill -TERM -- -`))).toBe(true);
	});

	it("reports a dropped connection as such, and connects again on the next use", async () => {
		await machine.run("true", { cwd: server.home });
		const running = machine.run("sleep 30", { cwd: server.home });
		await sleep(300);
		server.dropAll();
		expect((await running).kind).toBe("disconnected");
		expect(states.at(-1)).toBe("disconnected");
		expect(await runText(machine, "echo again", { cwd: server.home })).toMatchObject({ stdout: "again\n" });
		expect(server.connections()).toBe(2);
	});
});
