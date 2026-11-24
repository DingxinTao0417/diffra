// A WSL distro behind the Machine interface (machine.ts), treated as another machine: every command runs through
// `wsl.exe -d <distro> -e sh -c …` (the same process-group wrapper as over SSH) and the terminal through `wsl.exe
// --cd` in a node-pty pseudoterminal. Files go through commands too (`cat`, `stat`, `find`, `mv`): WSL has no SFTP,
// and the `\\wsl$` share would let Node read them directly but answers each call over 9P, slower than one wsl.exe
// per operation for the reads and listings sessions make. A machine without WSL (macOS, or Windows where wsl.exe
// fails) lists no distros and says why; that is a normal state, not an error.
import { randomBytes } from "node:crypto";
import { posix } from "node:path";
import type { Readable, Writable } from "node:stream";
import {
	Disconnected,
	FileTooLarge,
	killCommand,
	kindOfMode,
	type Machine,
	type MachineEntry,
	type MachineFacts,
	type MachineStat,
	NotFound,
	type RunEnd,
	type RunOptions,
	type ShellOptions,
	shellQuote,
	systemName,
	type WrappedProcess,
	WrapperOutput,
	wrapCommand,
} from "./machine.ts";
import type { Pty, SpawnPty } from "./terminal-service.ts";

/** The part of a wsl.exe child process the machine uses; a test passes a fake. */
export interface WslProcess {
	stdout: Readable;
	stderr: Readable;
	stdin: Writable;
	once(event: "close", listener: (code: number | null) => void): unknown;
	once(event: "error", listener: (error: Error) => void): unknown;
	kill(): unknown;
}

/** Starts wsl.exe with these arguments. */
export type SpawnWsl = (args: string[]) => WslProcess;

/** The distros, or why there are none to list. */
export type WslDistros = { kind: "available"; names: string[] } | { kind: "unavailable"; reason: string };

// The exit codes of the file scripts below: nothing at the path, and a file over the size asked for.
const MISSING = 3;
const TOO_LARGE = 4;
// After TERM, what an aborted command started has this long to end before KILL.
const KILL_GRACE_MS = 2000;

/** Lists the distros with `wsl.exe -l -q`, which writes UTF-16. */
export async function listDistros(spawnWsl: SpawnWsl): Promise<WslDistros> {
	try {
		const { code, stdout, stderr } = await collect(spawnWsl(["-l", "-q"]));
		const text = decodeWsl(stdout);
		if (code !== 0)
			return { kind: "unavailable", reason: (text || decodeWsl(stderr)).trim() || `wsl.exe exited with ${code}.` };
		return {
			kind: "available",
			names: text
				.split(/\r?\n/)
				.map((line) => line.trim())
				.filter(Boolean),
		};
	} catch (error) {
		return { kind: "unavailable", reason: error instanceof Error ? error.message : String(error) };
	}
}

/** A WSL distro. */
export class WslMachine implements Machine {
	readonly kind = "wsl";
	readonly distro: string;
	private readonly spawnWsl: SpawnWsl;
	private readonly spawnPty: SpawnPty;
	private known: Promise<MachineFacts> | null = null;

	constructor(distro: string, spawnWsl: SpawnWsl, spawnPty: SpawnPty) {
		this.distro = distro;
		this.spawnWsl = spawnWsl;
		this.spawnPty = spawnPty;
	}

	facts(): Promise<MachineFacts> {
		this.known ??= (async () => {
			// biome-ignore lint/suspicious/noTemplateCurlyInString: a shell's own expansion, not a template
			const output = (await this.script('uname -s; printf "%s\\n%s\\n" "${SHELL:-/bin/sh}" "$HOME"')).toString(
				"utf8",
			);
			const [uname = "", shell = "/bin/sh", home = "/"] = output.split("\n");
			return { os: systemName(uname), shell, pathStyle: "posix" as const, home };
		})();
		this.known.catch(() => {
			this.known = null;
		});
		return this.known;
	}

	run(command: string, { cwd, env, stdin, onData, signal }: RunOptions): Promise<RunEnd> {
		if (signal?.aborted) return Promise.resolve({ kind: "aborted" });
		return new Promise((resolve) => {
			const child = this.sh(wrapCommand(command, cwd, env));
			let started: WrappedProcess | null = null;
			let aborted = false;
			const output = new WrapperOutput(
				(process) => {
					started = process;
					if (aborted) this.kill(process);
				},
				(chunk) => onData?.(chunk, "stdout"),
			);
			const onAbort = () => {
				aborted = true;
				if (started) this.kill(started);
				else child.kill();
			};
			signal?.addEventListener("abort", onAbort, { once: true });
			child.stdout.on("data", (chunk: Buffer) => output.write(chunk));
			child.stderr.on("data", (chunk: Buffer) => onData?.(chunk, "stderr"));
			child.once("error", (error) => {
				signal?.removeEventListener("abort", onAbort);
				resolve({ kind: "disconnected", reason: error.message });
			});
			child.once("close", (code) => {
				signal?.removeEventListener("abort", onAbort);
				if (aborted) resolve({ kind: "aborted" });
				else if (code === null) resolve({ kind: "disconnected", reason: "wsl.exe ended without an exit code." });
				else resolve({ kind: "exit", code });
			});
			child.stdin.on("error", () => {});
			child.stdin.end(stdin ?? "");
		});
	}

	// Ends an aborted command's group in the distro: TERM, then KILL after a grace period.
	private kill(process: WrappedProcess): void {
		const send = (signal: "TERM" | "KILL") => {
			const child = this.sh(killCommand(process, signal));
			child.once("error", () => {});
			child.stdout.resume();
			child.stderr.resume();
			child.stdin.end();
		};
		send("TERM");
		setTimeout(() => send("KILL"), KILL_GRACE_MS).unref();
	}

	async shell({ cwd, cols, rows, env }: ShellOptions): Promise<Pty> {
		return this.spawnPty(
			{
				kind: "login",
				file: "wsl.exe",
				args: ["-d", this.distro, "--cd", cwd],
				commandArgs: ["-d", this.distro, "-e", "sh", "-c"],
				name: this.distro,
				label: this.distro,
			},
			{ cwd: process.cwd(), cols, rows, env: { ...process.env, ...env } },
		);
	}

	async readFile(path: string, maxBytes: number): Promise<Buffer> {
		const p = shellQuote(path);
		return this.script(
			`[ -e ${p} ] || exit ${MISSING}; s=$(wc -c < ${p}) || exit 1; [ "$s" -le ${maxBytes} ] || { echo "$s" >&2; exit ${TOO_LARGE}; }; cat -- ${p}`,
			{ path },
		);
	}

	async writeFile(path: string, data: string | Buffer): Promise<void> {
		const temp = posix.join(posix.dirname(path), `.${posix.basename(path)}.${randomBytes(6).toString("hex")}.tmp`);
		const [p, t] = [shellQuote(path), shellQuote(temp)];
		await this.script(
			`cat > ${t} || { rm -f -- ${t}; exit 1; }; [ -e ${p} ] && chmod --reference=${p} ${t} 2>/dev/null; mv -f -- ${t} ${p} || { rm -f -- ${t}; exit 1; }`,
			{ stdin: data },
		);
	}

	async stat(path: string): Promise<MachineStat | null> {
		const p = shellQuote(path);
		try {
			const output = await this.script(`[ -e ${p} ] || [ -L ${p} ] || exit ${MISSING}; stat -c '%f %s %Y' -- ${p}`, {
				path,
			});
			const [mode = "0", size = "0", mtime = "0"] = output.toString("utf8").trim().split(" ");
			return statOf(Number.parseInt(mode, 16), Number(size), Number(mtime));
		} catch (error) {
			if (error instanceof NotFound) return null;
			throw error;
		}
	}

	async list(path: string): Promise<MachineEntry[]> {
		const p = shellQuote(path);
		const output = await this.script(
			`[ -d ${p} ] || exit ${MISSING}; cd -- ${p} && find . -mindepth 1 -maxdepth 1 -printf '%y %s %T@ %m %f\\0'`,
			{ path },
		);
		return output
			.toString("utf8")
			.split("\0")
			.filter(Boolean)
			.map((line) => {
				const [type = "", size = "0", mtime = "0", perms = "0", ...name] = line.split(" ");
				const typeBits = type === "d" ? 0o040000 : type === "l" ? 0o120000 : type === "f" ? 0o100000 : 0;
				return {
					name: name.join(" "),
					...statOf(typeBits | Number.parseInt(perms, 8), Number(size), Number(mtime)),
				};
			});
	}

	async mkdir(path: string): Promise<void> {
		await this.script(`mkdir -p -- ${shellQuote(path)}`);
	}

	async remove(path: string, recursive: boolean): Promise<void> {
		const p = shellQuote(path);
		const how = recursive
			? `rm -rf -- ${p}`
			: `if [ -d ${p} ] && [ ! -L ${p} ]; then rmdir -- ${p}; else rm -f -- ${p}; fi`;
		await this.script(`[ -e ${p} ] || [ -L ${p} ] || exit ${MISSING}; ${how}`, { path });
	}

	async rename(from: string, to: string): Promise<void> {
		await this.script(`mv -f -- ${shellQuote(from)} ${shellQuote(to)}`);
	}

	async realPath(path: string): Promise<string> {
		const p = shellQuote(path);
		const output = await this.script(`[ -e ${p} ] || exit ${MISSING}; realpath -- ${p}`, { path });
		return output.toString("utf8").trim();
	}

	async home(): Promise<string> {
		return (await this.facts()).home;
	}

	async hasCommand(name: string): Promise<boolean> {
		try {
			await this.script(`command -v ${shellQuote(name)} >/dev/null 2>&1`);
			return true;
		} catch (error) {
			if (error instanceof Disconnected) throw error;
			return false;
		}
	}

	close(): void {
		this.known = null;
	}

	// A short script in the distro: its output, or the error its exit code and error output say.
	private async script(text: string, options: { path?: string; stdin?: string | Buffer } = {}): Promise<Buffer> {
		const child = this.sh(text);
		const result = await collect(child, options.stdin).catch((error: Error) => {
			throw new Disconnected(error.message);
		});
		if (result.code === 0) return result.stdout;
		const message = result.stderr.toString("utf8").trim();
		if (result.code === MISSING) throw new NotFound(`${options.path ?? "The path"} does not exist.`);
		if (result.code === TOO_LARGE) throw new FileTooLarge(options.path ?? "The file", Number(message));
		if (result.code === null) throw new Disconnected("wsl.exe ended without an exit code.");
		throw new Error(message || `The command failed in ${this.distro} (exit code ${result.code}).`);
	}

	private sh(script: string): WslProcess {
		return this.spawnWsl(["-d", this.distro, "-e", "sh", "-c", script]);
	}
}

function statOf(mode: number, size: number, mtimeSeconds: number): MachineStat {
	return { kind: kindOfMode(mode), size, mtimeMs: Math.round(mtimeSeconds * 1000), mode };
}

// A process's whole output and exit code.
function collect(
	child: WslProcess,
	stdin?: string | Buffer,
): Promise<{ code: number | null; stdout: Buffer; stderr: Buffer }> {
	return new Promise((resolve, reject) => {
		const out: Buffer[] = [];
		const err: Buffer[] = [];
		child.stdout.on("data", (chunk: Buffer) => out.push(chunk));
		child.stderr.on("data", (chunk: Buffer) => err.push(chunk));
		child.once("error", reject);
		child.once("close", (code) => resolve({ code, stdout: Buffer.concat(out), stderr: Buffer.concat(err) }));
		child.stdin.on("error", () => {});
		child.stdin.end(stdin ?? "");
	});
}

// wsl.exe writes its own messages in UTF-16 (with NULs between ASCII letters); a distro's output is UTF-8.
function decodeWsl(bytes: Buffer): string {
	const utf16 = bytes.length >= 2 && (bytes[1] === 0 || (bytes[0] === 0xff && bytes[1] === 0xfe));
	return (utf16 ? bytes.toString("utf16le") : bytes.toString("utf8")).replace(/^﻿/, "").replaceAll("\0", "");
}
