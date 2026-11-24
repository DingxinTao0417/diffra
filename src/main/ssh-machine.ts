// An SSH server behind the Machine interface (machine.ts), over its one shared connection (ssh-connection.ts):
// commands as exec channels inside the process-group wrapper, the terminal as an exec channel with a
// pseudoterminal running the user's login shell in the folder, and files through the connection's SFTP session.
// Folder trees made in one go (`mkdir -p`), recursive removal and a rename that must replace a file on servers
// without OpenSSH's posix-rename run as short commands. Nothing is installed on the server.
import { randomBytes } from "node:crypto";
import { posix } from "node:path";
import { StringDecoder } from "node:string_decoder";
import type { ClientChannel, SFTPWrapper, Stats } from "ssh2";
import {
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
	runChecked,
	runText,
	type ShellOptions,
	shellQuote,
	systemName,
	type WrappedProcess,
	WrapperOutput,
	wrapCommand,
} from "./machine.ts";
import type { SshConnection } from "./ssh-connection.ts";
import type { Pty } from "./terminal-service.ts";

// SFTP's "no such file" status.
const NO_SUCH_FILE = 2;
// After TERM, what an aborted command started has this long to end before KILL.
const KILL_GRACE_MS = 2000;

/** An SSH server. */
export class SshMachine implements Machine {
	readonly kind = "ssh";
	private readonly connection: SshConnection;
	private known: Promise<MachineFacts> | null = null;

	constructor(connection: SshConnection) {
		this.connection = connection;
	}

	facts(): Promise<MachineFacts> {
		this.known ??= (async () => {
			const home = await this.home();
			// biome-ignore lint/suspicious/noTemplateCurlyInString: a shell's own expansion, not a template
			const output = await runChecked(this, 'uname -s; printf "%s\\n" "${SHELL:-/bin/sh}"', home);
			const [uname = "", shell = "/bin/sh"] = output.split("\n");
			return { os: systemName(uname), shell: shell.trim(), pathStyle: "posix" as const, home };
		})();
		this.known.catch(() => {
			this.known = null;
		});
		return this.known;
	}

	async run(command: string, { cwd, env, stdin, onData, signal }: RunOptions): Promise<RunEnd> {
		if (signal?.aborted) return { kind: "aborted" };
		const channel = await this.connection.exec(`sh -c ${shellQuote(wrapCommand(command, cwd, env))}`);
		return new Promise((resolve) => {
			let started: WrappedProcess | null = null;
			let aborted = false;
			let exit: RunEnd | null = null;
			const output = new WrapperOutput(
				(process) => {
					started = process;
					if (aborted) void this.kill(process);
				},
				(chunk) => onData?.(chunk, "stdout"),
			);
			const onAbort = () => {
				aborted = true;
				if (started) void this.kill(started);
				else channel.close();
			};
			signal?.addEventListener("abort", onAbort, { once: true });
			channel.on("data", (chunk: Buffer) => output.write(chunk));
			channel.stderr.on("data", (chunk: Buffer) => onData?.(chunk, "stderr"));
			channel.once("exit", (code: number | null, signalName?: string) => {
				exit = code === null ? { kind: "signal", signal: signalName ?? "unknown" } : { kind: "exit", code };
			});
			channel.once("close", () => {
				signal?.removeEventListener("abort", onAbort);
				if (aborted) resolve({ kind: "aborted" });
				else if (exit) resolve(exit);
				else {
					const state = this.connection.state;
					resolve({
						kind: "disconnected",
						reason:
							state.kind === "connected" || state.kind === "connecting"
								? "The channel closed."
								: (state.reason ?? "Disconnected."),
					});
				}
			});
			channel.end(stdin);
		});
	}

	// Ends an aborted command's group: TERM, then KILL for what is left after a grace period.
	private async kill(process: WrappedProcess): Promise<void> {
		const send = async (signal: "TERM" | "KILL") => {
			try {
				const channel = await this.connection.exec(killCommand(process, signal));
				channel.resume();
				channel.end();
			} catch {
				// The connection dropped: what the command started gets no signal from here (it has no terminal to lose).
			}
		};
		await send("TERM");
		setTimeout(() => void send("KILL"), KILL_GRACE_MS).unref();
	}

	async shell({ cwd, cols, rows, env }: ShellOptions): Promise<Pty> {
		const exports = Object.entries(env ?? {}).map(([name, value]) => `export ${name}=${shellQuote(value)}; `);
		// sshd gives an exec with a pseudoterminal the user's shell, which starts the login shell in the folder.
		const command = `cd -- ${shellQuote(cwd)} 2>/dev/null; ${exports.join("")}exec "\${SHELL:-/bin/sh}" -l`;
		const channel = await this.connection.exec(command, { pty: { cols, rows, term: "xterm-256color" } });
		return channelPty(channel);
	}

	async readFile(path: string, maxBytes: number): Promise<Buffer> {
		const sftp = await this.connection.sftp();
		const found = await this.sftpStat(sftp, path, "stat");
		if (!found) throw new NotFound(`${path} does not exist.`);
		if (found.size > maxBytes) throw new FileTooLarge(path, found.size);
		return this.call<Buffer>((done) => sftp.readFile(path, done));
	}

	async writeFile(path: string, data: string | Buffer): Promise<void> {
		const sftp = await this.connection.sftp();
		const temp = posix.join(posix.dirname(path), `.${posix.basename(path)}.${randomBytes(6).toString("hex")}.tmp`);
		const existing = await this.sftpStat(sftp, path, "stat");
		await this.call<void>((done) => sftp.writeFile(temp, data, done));
		try {
			if (existing) await this.call<void>((done) => sftp.chmod(temp, existing.mode & 0o7777, done));
			await this.rename(temp, path);
		} catch (error) {
			await this.call<void>((done) => sftp.unlink(temp, done)).catch(() => {});
			throw error;
		}
	}

	async stat(path: string): Promise<MachineStat | null> {
		const found = await this.sftpStat(await this.connection.sftp(), path, "lstat");
		return found && toStat(found);
	}

	async list(path: string): Promise<MachineEntry[]> {
		const sftp = await this.connection.sftp();
		const entries = await this.call<Array<{ filename: string; attrs: Stats }>>((done) =>
			sftp.readdir(path, done),
		).catch((error: unknown) => {
			throw notFound(error, path);
		});
		return entries
			.filter(({ filename }) => filename !== "." && filename !== "..")
			.map(({ filename, attrs }) => ({ name: filename, ...toStat(attrs) }));
	}

	async mkdir(path: string): Promise<void> {
		await runChecked(this, `mkdir -p -- ${shellQuote(path)}`, "/");
	}

	async remove(path: string, recursive: boolean): Promise<void> {
		const found = await this.stat(path);
		if (!found) throw new NotFound(`${path} does not exist.`);
		if (recursive) {
			await runChecked(this, `rm -rf -- ${shellQuote(path)}`, "/");
			return;
		}
		const sftp = await this.connection.sftp();
		await this.call<void>((done) => (found.kind === "directory" ? sftp.rmdir(path, done) : sftp.unlink(path, done)));
	}

	async rename(from: string, to: string): Promise<void> {
		const sftp = await this.connection.sftp();
		try {
			// OpenSSH's posix-rename replaces the target in one step; plain SFTP rename refuses an existing target.
			await this.call<void>((done) => sftp.ext_openssh_rename(from, to, done));
		} catch {
			await runChecked(this, `mv -f -- ${shellQuote(from)} ${shellQuote(to)}`, "/");
		}
	}

	async realPath(path: string): Promise<string> {
		const sftp = await this.connection.sftp();
		if (!(await this.sftpStat(sftp, path, "stat"))) throw new NotFound(`${path} does not exist.`);
		return this.call<string>((done) => sftp.realpath(path, done));
	}

	async home(): Promise<string> {
		const sftp = await this.connection.sftp();
		// An SFTP session starts in the user's home folder.
		return this.call<string>((done) => sftp.realpath(".", done));
	}

	async hasCommand(name: string): Promise<boolean> {
		const result = await runText(this, `command -v ${shellQuote(name)} >/dev/null 2>&1`, { cwd: "/" });
		return result.end.kind === "exit" && result.end.code === 0;
	}

	close(): void {
		this.known = null;
		this.connection.disconnect();
	}

	// stat or lstat through SFTP; null when nothing is there.
	private async sftpStat(sftp: SFTPWrapper, path: string, how: "stat" | "lstat"): Promise<Stats | null> {
		try {
			return await this.call<Stats>((done) => sftp[how](path, done));
		} catch (error) {
			if ((error as { code?: unknown }).code === NO_SUCH_FILE) return null;
			throw error;
		}
	}

	// An SFTP call as a promise; an error of a dropped connection becomes `Disconnected`.
	private call<T>(start: (done: (error: Error | null | undefined, value: T) => void) => void): Promise<T> {
		return new Promise((resolve, reject) => {
			start((error, value) => (error ? reject(this.connection.failure(error)) : resolve(value)));
		});
	}
}

function toStat(attrs: Stats): MachineStat {
	return { kind: kindOfMode(attrs.mode), size: attrs.size, mtimeMs: attrs.mtime * 1000, mode: attrs.mode };
}

function notFound(error: unknown, path: string): unknown {
	return (error as { code?: unknown }).code === NO_SUCH_FILE ? new NotFound(`${path} does not exist.`) : error;
}

// A shell channel as the Terminal pane's pseudoterminal: text in and out, resize, exit and kill.
function channelPty(channel: ClientChannel): Pty {
	const decoder = new StringDecoder("utf8");
	let exitCode = 0;
	channel.once("exit", (code: number | null) => {
		exitCode = code ?? 1;
	});
	return {
		onData: (listener) => channel.on("data", (chunk: Buffer) => listener(decoder.write(chunk))),
		onExit: (listener) => channel.once("close", () => listener({ exitCode })),
		write: (data) => {
			channel.write(data);
		},
		resize: (columns, rows) => channel.setWindow(rows, columns, 0, 0),
		kill: () => {
			channel.signal("KILL");
			channel.close();
		},
	};
}
