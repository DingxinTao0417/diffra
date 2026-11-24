// This machine behind the Machine interface (machine.ts), as the app works today: commands in the shell the session's
// bash tool uses (Git Bash on Windows, as the SDK's `getShellConfig` finds it, else /bin/bash), files through Node,
// and shells in node-pty pseudoterminals as the Terminal pane starts them. An abort ends the command's whole process
// tree: a group of its own on macOS and Linux, taskkill's tree on Windows, as the SDK ends its commands.
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { lstat, mkdir, readdir, readFile, realpath, rename, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import { getShellConfig } from "@diffra-ai/cli";
import {
	FileTooLarge,
	type Machine,
	type MachineEntry,
	type MachineFacts,
	type MachineStat,
	NotFound,
	type RunEnd,
	type RunOptions,
	runText,
	type ShellOptions,
	shellQuote,
} from "./machine.ts";
import type { Pty, SpawnPty } from "./terminal-service.ts";
import type { Shell } from "./terminal-shells.ts";

export interface LocalMachineOptions {
	platform: NodeJS.Platform;
	/** The user's `shellPath` setting, which picks the bash commands run in. */
	shellPath: () => string | undefined;
	/** The shells a terminal can run, the session's own first (terminal-shells.ts). */
	shells: () => Shell[];
	spawnPty: SpawnPty;
}

/** This machine. */
export class LocalMachine implements Machine {
	readonly kind = "local";
	private readonly options: LocalMachineOptions;

	constructor(options: LocalMachineOptions) {
		this.options = options;
	}

	async facts(): Promise<MachineFacts> {
		const windows = this.options.platform === "win32";
		return {
			os: this.options.platform,
			shell: getShellConfig(this.options.shellPath()).shell,
			pathStyle: windows ? "windows" : "posix",
			home: homedir(),
		};
	}

	run(command: string, { cwd, env, stdin, onData, signal }: RunOptions): Promise<RunEnd> {
		const config = getShellConfig(this.options.shellPath());
		const viaStdin = config.commandTransport === "stdin";
		if (viaStdin && stdin !== undefined) throw new Error("This shell reads its commands from standard input.");
		const windows = this.options.platform === "win32";
		return new Promise((resolve, reject) => {
			if (signal?.aborted) {
				resolve({ kind: "aborted" });
				return;
			}
			const child = spawn(config.shell, viaStdin ? config.args : [...config.args, command], {
				cwd,
				env: { ...process.env, ...env },
				// A group of its own on macOS and Linux, so the abort reaches what the command started.
				detached: !windows,
				windowsHide: true,
				stdio: ["pipe", "pipe", "pipe"],
			});
			let aborted = false;
			const onAbort = () => {
				aborted = true;
				if (child.pid === undefined) return;
				if (windows) {
					spawn("taskkill", ["/F", "/T", "/PID", String(child.pid)], { stdio: "ignore", windowsHide: true }).once(
						"error",
						() => {},
					);
				} else {
					try {
						process.kill(-child.pid, "SIGKILL");
					} catch {
						child.kill("SIGKILL");
					}
				}
			};
			signal?.addEventListener("abort", onAbort, { once: true });
			child.stdout.on("data", (chunk: Buffer) => onData?.(chunk, "stdout"));
			child.stderr.on("data", (chunk: Buffer) => onData?.(chunk, "stderr"));
			child.once("error", (error) => {
				signal?.removeEventListener("abort", onAbort);
				reject(error);
			});
			child.once("close", (code, killed) => {
				signal?.removeEventListener("abort", onAbort);
				if (aborted) resolve({ kind: "aborted" });
				else if (code !== null) resolve({ kind: "exit", code });
				else resolve({ kind: "signal", signal: killed ?? "unknown" });
			});
			// A command that exits before reading its input closes the pipe; its exit says what happened.
			child.stdin.on("error", () => {});
			child.stdin.end(viaStdin ? command : (stdin ?? ""));
		});
	}

	async shell({ cwd, cols, rows, env }: ShellOptions): Promise<Pty> {
		const shell = this.options.shells()[0];
		if (!shell) throw new Error("This machine has no shell for a terminal.");
		return this.options.spawnPty(shell, { cwd, cols, rows, env: { ...process.env, ...env } });
	}

	async readFile(path: string, maxBytes: number): Promise<Buffer> {
		const found = await this.stat(path);
		if (!found) throw new NotFound(`${path} does not exist.`);
		if (found.size > maxBytes) throw new FileTooLarge(path, found.size);
		return readFile(path);
	}

	async writeFile(path: string, data: string | Buffer): Promise<void> {
		const temp = join(dirname(path), `.${basename(path)}.${randomBytes(6).toString("hex")}.tmp`);
		const mode = (await this.stat(path))?.mode;
		await writeFile(temp, data, mode === undefined ? undefined : { mode: mode & 0o7777 });
		try {
			await rename(temp, path);
		} catch (error) {
			await rm(temp, { force: true });
			throw error;
		}
	}

	async stat(path: string): Promise<MachineStat | null> {
		try {
			const found = await lstat(path);
			return {
				kind: found.isSymbolicLink()
					? "symlink"
					: found.isDirectory()
						? "directory"
						: found.isFile()
							? "file"
							: "other",
				size: found.size,
				mtimeMs: found.mtimeMs,
				mode: found.mode,
			};
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
			throw error;
		}
	}

	async list(path: string): Promise<MachineEntry[]> {
		const names = await readdir(path);
		const entries = await Promise.all(
			names.map(async (name) => {
				const found = await this.stat(join(path, name));
				return found && { name, ...found };
			}),
		);
		return entries.filter((entry): entry is MachineEntry => entry !== null);
	}

	async mkdir(path: string): Promise<void> {
		await mkdir(path, { recursive: true });
	}

	async remove(path: string, recursive: boolean): Promise<void> {
		const found = await this.stat(path);
		if (!found) throw new NotFound(`${path} does not exist.`);
		await rm(path, { recursive });
	}

	async rename(from: string, to: string): Promise<void> {
		await rename(from, to);
	}

	async realPath(path: string): Promise<string> {
		return realpath(path);
	}

	async home(): Promise<string> {
		return homedir();
	}

	async hasCommand(name: string): Promise<boolean> {
		const result = await runText(this, `command -v ${shellQuote(name)}`, { cwd: homedir() });
		return result.end.kind === "exit" && result.end.code === 0;
	}

	close(): void {}
}
