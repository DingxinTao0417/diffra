import { spawn } from "node:child_process";
import { EventEmitter } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { setTimeout as sleep } from "node:timers/promises";
import { getShellConfig } from "@diffra-ai/cli";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { FileTooLarge, NotFound, runText } from "./machine.ts";
import { toPosix } from "./ssh-test-server.ts";
import type { Pty, SpawnPty } from "./terminal-service.ts";
import { listDistros, type SpawnWsl, WslMachine, type WslProcess } from "./wsl-machine.ts";

// wsl.exe as a test stands it in: `-l -q` prints the distros it is given in UTF-16, and `-d <distro> -e sh -c` runs
// the script in this machine's POSIX shell (Git Bash's on Windows), with the test's folder as home.
class Listing extends EventEmitter implements WslProcess {
	readonly stdout = new PassThrough();
	readonly stderr = new PassThrough();
	readonly stdin = new PassThrough();

	constructor(output: Buffer, code: number) {
		super();
		setImmediate(() => {
			this.stdout.end(output);
			this.stderr.end();
			this.emit("close", code);
		});
	}

	kill(): void {}
}

let dir: string;
let home: string;
let calls: string[][];

function fakeWsl(listing: { output: Buffer; code: number } | "missing"): SpawnWsl {
	return (args) => {
		calls.push(args);
		if (args[0] === "-l") {
			if (listing === "missing") throw Object.assign(new Error("spawn wsl.exe ENOENT"), { code: "ENOENT" });
			return new Listing(listing.output, listing.code);
		}
		expect(args.slice(0, 5)).toEqual(["-d", "Ubuntu", "-e", "sh", "-c"]);
		const shell = process.platform === "win32" ? getShellConfig().shell : "/bin/sh";
		return spawn(shell, ["-c", args[5] ?? ""], {
			cwd: home,
			env: { ...process.env, HOME: toPosix(home), SHELL: "/bin/sh" },
			windowsHide: true,
		});
	};
}

const utf16 = (text: string) => Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, "utf16le")]);

beforeEach(() => {
	dir = realpathSync(mkdtempSync(join(tmpdir(), "diffra-wsl-")));
	home = join(dir, "home");
	mkdirSync(home);
	calls = [];
});

afterEach(() => {
	rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

describe("listDistros", () => {
	it("reads the distros from wsl.exe's UTF-16 output", async () => {
		const spawnWsl = fakeWsl({ output: utf16("Ubuntu-24.04\r\nDebian\r\n\r\n"), code: 0 });
		expect(await listDistros(spawnWsl)).toEqual({ kind: "available", names: ["Ubuntu-24.04", "Debian"] });
		expect(calls).toEqual([["-l", "-q"]]);
	});

	it("says WSL is unavailable when wsl.exe fails or is missing, as a state and not an error", async () => {
		const failing = fakeWsl({
			output: utf16("Class not registered\r\nError code: Wsl/CallMsi/REGDB_E_CLASSNOTREG\r\n"),
			code: 1,
		});
		expect(await listDistros(failing)).toEqual({
			kind: "unavailable",
			reason: "Class not registered\r\nError code: Wsl/CallMsi/REGDB_E_CLASSNOTREG",
		});
		expect(await listDistros(fakeWsl("missing"))).toEqual({ kind: "unavailable", reason: "spawn wsl.exe ENOENT" });
	});
});

describe("WslMachine", () => {
	const noPty: SpawnPty = () => {
		throw new Error("not in this test");
	};

	it("runs commands through wsl.exe in a folder, with variables, input and the exit code", async () => {
		const machine = new WslMachine("Ubuntu", fakeWsl("missing"), noPty);
		mkdirSync(join(home, "work"));
		const result = await runText(machine, 'pwd; echo "$NAME"; cat; exit 5', {
			cwd: `${toPosix(home)}/work`,
			env: { NAME: "wsl" },
			stdin: "input\n",
		});
		expect(result).toEqual({
			end: { kind: "exit", code: 5 },
			stdout: `${toPosix(home)}/work\nwsl\ninput\n`,
			stderr: "",
		});
	});

	it("reads, writes, lists, stats, renames and removes files through commands", async () => {
		const machine = new WslMachine("Ubuntu", fakeWsl("missing"), noPty);
		const root = toPosix(home);
		await machine.writeFile(`${root}/a.txt`, "first");
		await machine.writeFile(`${root}/a.txt`, Buffer.from("second\n"));
		expect(readdirSync(home)).toEqual(["a.txt"]);
		expect((await machine.readFile(`${root}/a.txt`, 100)).toString()).toBe("second\n");
		await expect(machine.readFile(`${root}/a.txt`, 3)).rejects.toEqual(new FileTooLarge(`${root}/a.txt`, 7));
		await expect(machine.readFile(`${root}/none`, 3)).rejects.toBeInstanceOf(NotFound);
		expect(await machine.stat(`${root}/a.txt`)).toMatchObject({ kind: "file", size: 7 });
		expect(await machine.stat(`${root}/none`)).toBeNull();
		await machine.mkdir(`${root}/x/y`);
		const listed = await machine.list(root);
		expect(listed.map(({ name, kind }) => [name, kind]).sort()).toEqual([
			["a.txt", "file"],
			["x", "directory"],
		]);
		await expect(machine.list(`${root}/none`)).rejects.toBeInstanceOf(NotFound);
		await machine.rename(`${root}/a.txt`, `${root}/x/b.txt`);
		expect(readFileSync(join(home, "x", "b.txt"), "utf8")).toBe("second\n");
		await machine.remove(`${root}/x/b.txt`, false);
		await machine.remove(`${root}/x`, true);
		expect(existsSync(join(home, "x"))).toBe(false);
		await expect(machine.remove(`${root}/x`, true)).rejects.toBeInstanceOf(NotFound);
		expect(await machine.realPath(`${root}/.`)).toBe(root);
		expect(await machine.home()).toBe(root);
		expect(await machine.hasCommand("sh")).toBe(true);
		expect(await machine.hasCommand("no-such-program-here")).toBe(false);
	});

	it("ends the command's process group on abort", async () => {
		const machine = new WslMachine("Ubuntu", fakeWsl("missing"), noPty);
		const controller = new AbortController();
		let printed = "";
		const running = machine.run("sleep 30 & echo $! > child.pid; echo started; sleep 30", {
			cwd: toPosix(home),
			signal: controller.signal,
			onData: (chunk) => {
				printed += chunk.toString();
			},
		});
		while (!printed.includes("started")) await sleep(50);
		const child = readFileSync(join(home, "child.pid"), "utf8").trim();
		controller.abort();
		expect(await running).toEqual({ kind: "aborted" });
		let alive = true;
		for (let tries = 0; tries < 40 && alive; tries += 1) {
			const check = await runText(machine, `kill -0 ${child}`, { cwd: toPosix(home) });
			alive = check.end.kind === "exit" && check.end.code === 0;
			if (alive) await sleep(100);
		}
		expect(alive).toBe(false);
		expect(calls.some((args) => args[5]?.startsWith("kill -TERM -- -"))).toBe(true);
	});

	it("opens the terminal as wsl.exe --cd in a pseudoterminal", async () => {
		const started: Array<{ file: string; args: string[] }> = [];
		const pty = {} as Pty;
		const spawnPty: SpawnPty = (shell) => {
			started.push({ file: shell.file, args: shell.args });
			return pty;
		};
		const machine = new WslMachine("Ubuntu", fakeWsl("missing"), spawnPty);
		expect(await machine.shell({ cwd: "/home/me/project", cols: 80, rows: 24 })).toBe(pty);
		expect(started).toEqual([{ file: "wsl.exe", args: ["-d", "Ubuntu", "--cd", "/home/me/project"] }]);
	});
});
