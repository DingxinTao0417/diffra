// A machine sessions work on (design §3, Machines): this one, an SSH server or a WSL distro, behind one interface
// that can back every tool operation of the SDK (read, write, edit, bash, grep, find, ls) and the desktop's panes
// (a terminal's pseudoterminal, the Files pane's folders): commands with streamed output and an abort that ends the
// whole process group, an interactive shell, files and folders, and the machine's facts. local-machine.ts,
// ssh-machine.ts and wsl-machine.ts implement it. On the remote machines a command runs inside a small POSIX sh
// wrapper (`wrapCommand`) that starts it in a process group of its own and reports its pid first, because an exec
// without a pseudoterminal gets no SIGHUP when the client goes away: only a kill of the group stops what it started.
import type { Pty } from "./terminal-service.ts";

/** What a machine is: its system as `uname -s` names it (`win32` and `darwin` here), its shell, and its paths. */
export interface MachineFacts {
	os: string;
	shell: string;
	pathStyle: "posix" | "windows";
	home: string;
}

export interface RunOptions {
	/** The folder the command runs in. */
	cwd: string;
	/** Variables set for the command on top of the machine's own. */
	env?: Record<string, string>;
	/** Written to the command's standard input, which then closes; without it the input is empty. */
	stdin?: string | Buffer;
	/** Output as it arrives, from standard output or standard error. */
	onData?: (chunk: Buffer, stream: "stdout" | "stderr") => void;
	/** Ends the command and every process it started. */
	signal?: AbortSignal;
}

/**
 * How a command ended: its exit code, a signal, stopped through its abort signal, or the connection dropped (which
 * says nothing about the command, and is never reported as its failure).
 */
export type RunEnd =
	| { kind: "exit"; code: number }
	| { kind: "signal"; signal: string }
	| { kind: "aborted" }
	| { kind: "disconnected"; reason: string };

export interface ShellOptions {
	cwd: string;
	cols: number;
	rows: number;
	env?: Record<string, string>;
}

/** A file system entry: its kind, size in bytes, last change and permission bits. */
export interface MachineStat {
	kind: "file" | "directory" | "symlink" | "other";
	size: number;
	mtimeMs: number;
	mode: number;
}

export interface MachineEntry extends MachineStat {
	name: string;
}

/** A machine sessions can run on. Paths are absolute in the machine's own style. */
export interface Machine {
	readonly kind: "local" | "ssh" | "wsl";
	facts(): Promise<MachineFacts>;
	/** Runs a command line in the machine's shell (POSIX sh on the remote ones). */
	run(command: string, options: RunOptions): Promise<RunEnd>;
	/** An interactive login shell in a pseudoterminal, in `cwd`; the same interface the Terminal pane drives. */
	shell(options: ShellOptions): Promise<Pty>;
	/** A file's bytes; throws `FileTooLarge` over `maxBytes`. */
	readFile(path: string, maxBytes: number): Promise<Buffer>;
	/** Writes a file whole: to a temporary name beside it, then renamed over it, so readers never see half of it. */
	writeFile(path: string, data: string | Buffer): Promise<void>;
	/** What is at `path` (links not followed), or null when nothing is. */
	stat(path: string): Promise<MachineStat | null>;
	/** A folder's entries, unsorted; links are reported as links. */
	list(path: string): Promise<MachineEntry[]>;
	/** Makes a folder and the folders above it that are missing. */
	mkdir(path: string): Promise<void>;
	/** Removes a file, or a folder with what it holds when `recursive`. */
	remove(path: string, recursive: boolean): Promise<void>;
	/** Renames a file or folder, replacing a file at `to`. */
	rename(from: string, to: string): Promise<void>;
	/** The path with links and `..` resolved; throws when it does not exist. */
	realPath(path: string): Promise<string>;
	home(): Promise<string>;
	/** Whether a program (`rg`, `git`) is on the machine's PATH. */
	hasCommand(name: string): Promise<boolean>;
	/** Ends the machine's connection and processes; the next use connects again. */
	close(): void;
}

/** A read refused because the file is larger than the caller takes. */
export class FileTooLarge extends Error {
	readonly size: number;

	constructor(path: string, size: number) {
		super(`${path} is ${size} bytes, more than can be read here.`);
		this.size = size;
	}
}

/** A machine's connection dropped (or could not be made) while an operation waited on it. */
export class Disconnected extends Error {}

/** A file operation found nothing at its path. */
export class NotFound extends Error {}

/** Quotes a string for POSIX sh as one word. */
export function shellQuote(text: string): string {
	return `'${text.replaceAll("'", `'\\''`)}'`;
}

// The wrapper's own sh: prints the pid (and whether it leads a group of its own) on the first line of stdout, then
// becomes the command, keeping that pid. `$1` is the mark, `$2` the command.
const STARTER = 'echo "$$ $1"; exec sh -c "$2"';

/**
 * The POSIX sh script a remote machine runs for `command`: into `cwd`, the variables exported, then the command in a
 * process group of its own. `setsid` (Linux) or perl's setpgrp (macOS, BSD) make the group; a subshell runs them,
 * so the process is never already a group leader (where setsid would fork and return before the command ends). With
 * neither, the command runs as it is and an abort can end only its own process (mark `p`).
 */
export function wrapCommand(command: string, cwd: string, env: Record<string, string> = {}): string {
	const exports = Object.entries(env).map(([name, value]) => `export ${name}=${shellQuote(value)}`);
	const starter = shellQuote(STARTER);
	const run = shellQuote(command);
	return [
		`cd -- ${shellQuote(cwd)} || exit 126`,
		...exports,
		"if command -v setsid >/dev/null 2>&1; then",
		`(exec setsid sh -c ${starter} sh g ${run})`,
		"elif command -v perl >/dev/null 2>&1; then",
		`(exec perl -e 'setpgrp(0, 0); exec @ARGV' sh -c ${starter} sh g ${run})`,
		"else",
		`sh -c ${starter} sh p ${run}`,
		"fi",
	].join("\n");
}

/** The process a wrapped command runs as: its pid, and whether it leads a process group of its own. */
export interface WrappedProcess {
	pid: number;
	group: boolean;
}

/** The command line that ends a wrapped command: its whole group, or only its process. */
export function killCommand(process: WrappedProcess, signal: "TERM" | "KILL"): string {
	return process.group
		? `kill -${signal} -- -${process.pid} 2>/dev/null`
		: `kill -${signal} ${process.pid} 2>/dev/null`;
}

/**
 * Splits the wrapper's first line off a command's standard output: the process, once its line is complete, and the
 * command's own output after it. Feed it every chunk; it passes the command's output on.
 */
export class WrapperOutput {
	private head: Buffer | null = Buffer.alloc(0);
	private readonly onProcess: (process: WrappedProcess) => void;
	private readonly onData: (chunk: Buffer) => void;

	constructor(onProcess: (process: WrappedProcess) => void, onData: (chunk: Buffer) => void) {
		this.onProcess = onProcess;
		this.onData = onData;
	}

	write(chunk: Buffer): void {
		if (this.head === null) {
			this.onData(chunk);
			return;
		}
		const head = Buffer.concat([this.head, chunk]);
		const end = head.indexOf(0x0a);
		if (end === -1) {
			this.head = head;
			return;
		}
		this.head = null;
		const [pid, mark] = head.subarray(0, end).toString("utf8").trim().split(" ");
		if (pid && /^\d+$/.test(pid)) this.onProcess({ pid: Number(pid), group: mark === "g" });
		if (head.length > end + 1) this.onData(head.subarray(end + 1));
	}
}

/** What a command printed, whole, and how it ended. */
export interface RunText {
	end: RunEnd;
	stdout: string;
	stderr: string;
}

/** Runs a command and collects its output, for the short commands main runs itself. */
export async function runText(
	machine: Machine,
	command: string,
	options: Omit<RunOptions, "onData">,
): Promise<RunText> {
	const out: Buffer[] = [];
	const err: Buffer[] = [];
	const end = await machine.run(command, {
		...options,
		onData: (chunk, stream) => (stream === "stdout" ? out : err).push(chunk),
	});
	return { end, stdout: Buffer.concat(out).toString("utf8"), stderr: Buffer.concat(err).toString("utf8") };
}

/** Runs a command that must succeed; throws its error output otherwise, and `Disconnected` when the connection dropped. */
export async function runChecked(
	machine: Machine,
	command: string,
	cwd: string,
	stdin?: string | Buffer,
): Promise<string> {
	const result = await runText(machine, command, { cwd, stdin });
	if (result.end.kind === "disconnected") throw new Disconnected(result.end.reason);
	if (result.end.kind === "exit" && result.end.code === 0) return result.stdout;
	const how = result.end.kind === "exit" ? `exit code ${result.end.code}` : result.end.kind;
	throw new Error(result.stderr.trim() || `The command failed (${how}).`);
}

/** The system `uname -s` names, as `MachineFacts.os` says it: `linux`, `darwin`, `freebsd`. */
export function systemName(uname: string): string {
	return uname.trim().split(/\s+/)[0]?.toLowerCase() || "unknown";
}

/** A file kind from POSIX mode bits. */
export function kindOfMode(mode: number): MachineStat["kind"] {
	switch (mode & 0o170000) {
		case 0o100000:
			return "file";
		case 0o040000:
			return "directory";
		case 0o120000:
			return "symlink";
		default:
			return "other";
	}
}
