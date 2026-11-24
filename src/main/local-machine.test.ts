import { mkdtempSync, readdirSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { LocalMachine } from "./local-machine.ts";
import { FileTooLarge, NotFound, runText } from "./machine.ts";
import type { Pty, SpawnPty } from "./terminal-service.ts";
import type { Shell } from "./terminal-shells.ts";

let dir: string;
const shell: Shell = { kind: "login", file: "sh", args: ["-l"], commandArgs: ["-c"], name: "sh", label: "sh" };

beforeEach(() => {
	dir = realpathSync(mkdtempSync(join(tmpdir(), "diffra-local-")));
});

afterEach(() => {
	rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

function machine(spawnPty: SpawnPty = () => ({}) as Pty): LocalMachine {
	return new LocalMachine({ platform: process.platform, shellPath: () => undefined, shells: () => [shell], spawnPty });
}

describe("LocalMachine", () => {
	it("runs commands in the session's shell with variables and input", async () => {
		const result = await runText(machine(), 'echo "$NAME"; cat; exit 2', {
			cwd: dir,
			env: { NAME: "local" },
			stdin: "input\n",
		});
		expect(result).toEqual({ end: { kind: "exit", code: 2 }, stdout: "local\ninput\n", stderr: "" });
	});

	it("stops a command on abort", async () => {
		const controller = new AbortController();
		const running = machine().run("sleep 30", { cwd: dir, signal: controller.signal });
		await sleep(300);
		controller.abort();
		expect(await running).toEqual({ kind: "aborted" });
	});

	it("reads and writes files whole, leaving no temporary file", async () => {
		const local = machine();
		const file = join(dir, "a.txt");
		await local.writeFile(file, "one");
		await local.writeFile(file, "two two");
		expect(readdirSync(dir)).toEqual(["a.txt"]);
		expect((await local.readFile(file, 100)).toString()).toBe("two two");
		await expect(local.readFile(file, 2)).rejects.toBeInstanceOf(FileTooLarge);
		await expect(local.readFile(join(dir, "none"), 2)).rejects.toBeInstanceOf(NotFound);
		await local.mkdir(join(dir, "x", "y"));
		expect((await local.list(dir)).map(({ name, kind }) => [name, kind]).sort()).toEqual([
			["a.txt", "file"],
			["x", "directory"],
		]);
		await local.rename(file, join(dir, "x", "b.txt"));
		await local.remove(join(dir, "x"), true);
		expect(await local.stat(join(dir, "x"))).toBeNull();
		expect(await local.realPath(dir)).toBe(dir);
	});

	it("opens the first shell this machine has in a pseudoterminal", async () => {
		const started: Array<{ shell: Shell; cwd: string }> = [];
		const pty = {} as Pty;
		const local = machine((chosen, { cwd }) => {
			started.push({ shell: chosen, cwd });
			return pty;
		});
		expect(await local.shell({ cwd: dir, cols: 80, rows: 24 })).toBe(pty);
		expect(started).toEqual([{ shell, cwd: dir }]);
	});
});
