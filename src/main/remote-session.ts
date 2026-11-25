// What a session on an SSH server or a WSL distro needs besides its tools (remote-tools.ts): the machine and its name,
// the paths, the folder's AGENTS.md and the other context files read there (the SDK reads them from local folders),
// an extension that shows the model the remote folder as the session's working directory, the built-in extensions
// that would act on this machine and stay off, and terminal tabs that open the machine's shell.
import { posix } from "node:path";
import type { InlineExtension } from "@diffra-ai/cli";
import { FileTooLarge, type Machine, NotFound, runText, shellQuote } from "./machine.ts";
import type { RemotePaths } from "./remote-paths.ts";
import type { Pty, SpawnPty } from "./terminal-service.ts";
import type { Shell } from "./terminal-shells.ts";

/** The machine a session runs its tools and panes on, besides this one. */
export interface RemoteTarget {
	machine: Machine;
	/** The machine's id, as the servers view names it. */
	machineId: string;
	/** The server's or distro's name. */
	name: string;
	paths: RemotePaths;
	/** Where the sessions of this machine are kept, apart from the CLI's: they need this app to run. */
	sessionDir: string;
}

/**
 * The built-in extensions a remote session leaves off: hooks run their commands on this machine, the language
 * servers read this machine's folder, and worktrees are made with this machine's git.
 */
export const REMOTE_OFF = ["hooks", "lsp", "worktree"];

// The names the SDK reads a folder's context file from, the first one there in this order (resource-loader.js).
const CONTEXT_NAMES = ["AGENTS.override.md", "AGENTS.md", "AGENTS.MD", "CLAUDE.md", "CLAUDE.MD"];
// A context file larger than this is left out.
const MAX_CONTEXT_BYTES = 1024 * 1024;

/**
 * The context files of a remote folder and the folders above it, as the SDK finds a local folder's: in each folder
 * the first of AGENTS.override.md, AGENTS.md, CLAUDE.md, the outermost first. Paths are the machine's own.
 */
export async function remoteContextFiles(
	machine: Machine,
	folder: string,
): Promise<Array<{ path: string; content: string }>> {
	const names = CONTEXT_NAMES.map(shellQuote).join(" ");
	const script = [
		`d=${shellQuote(posix.normalize(folder))}`,
		"while :; do",
		`  for f in ${names}; do if [ -f "$d/$f" ]; then printf '%s\\0' "$d/$f"; break; fi; done`,
		'  [ "$d" = / ] && break',
		'  d=$(dirname -- "$d")',
		"done",
	].join("\n");
	const found = await runText(machine, script, { cwd: "/" });
	if (found.end.kind === "disconnected") throw new Error(found.end.reason);
	const files: Array<{ path: string; content: string }> = [];
	for (const path of found.stdout.split("\0").filter(Boolean).reverse()) {
		try {
			const content = (await machine.readFile(path, MAX_CONTEXT_BYTES)).toString("utf8").replace(/^﻿/, "");
			files.push({ path, content });
		} catch (error) {
			// Gone since it was listed, or too large: left out, as the SDK leaves out a file it cannot read.
			if (!(error instanceof NotFound) && !(error instanceof FileTooLarge)) throw error;
		}
	}
	return files;
}

/** Shows the model the remote folder as the session's working directory, in place of its local stand-in. */
export function remoteFolderExtension(paths: RemotePaths): InlineExtension {
	return {
		name: "remote-folder",
		hidden: true,
		factory: (diffra) => {
			diffra.on("before_agent_start", (event) => {
				event.systemPromptOptions.cwd = paths.remoteCwd;
			});
		},
	};
}

/** The shell a remote session's terminal tabs run: the machine's login shell, named after its program. */
export function remoteShell(program: string): Shell {
	const name = posix.basename(program) || "sh";
	return { kind: "login", file: program, args: [], commandArgs: [], name, label: name };
}

/**
 * Starts terminal tabs on the machine: its login shell in the folder through `Machine.shell`. A tab opens at once and
 * shows what it writes once the connection is up, or why it could not start. A command of its own (a dev server, a
 * terminal editor) is refused: those run on this machine only.
 */
export function remoteSpawn(machine: Machine, failure: (error: unknown) => string): SpawnPty {
	return (shell, { cwd, cols, rows }) => {
		if (shell.args.length > 0) throw new Error("A terminal tab of a remote session runs its shell only.");
		// Only the colors the tab supports go to the machine: this machine's environment stays here.
		return deferredPty(machine.shell({ cwd, cols, rows, env: { COLORTERM: "truecolor" } }), failure);
	};
}

// A pseudoterminal that is still being opened: what is typed and the size wait for it, and a failure to open it is
// written into the tab, which then ends.
function deferredPty(opening: Promise<Pty>, failure: (error: unknown) => string): Pty {
	const dataListeners: Array<(data: string) => void> = [];
	const exitListeners: Array<(exit: { exitCode: number }) => void> = [];
	let ready: Pty | null = null;
	let typed = "";
	let size: [number, number] | null = null;
	let killed = false;
	opening.then(
		(pty) => {
			if (killed) {
				pty.kill();
				return;
			}
			ready = pty;
			pty.onData((data) => {
				for (const listener of dataListeners) listener(data);
			});
			pty.onExit((exit) => {
				for (const listener of exitListeners) listener(exit);
			});
			if (size) pty.resize(...size);
			if (typed !== "") pty.write(typed);
		},
		(error: unknown) => {
			if (killed) return;
			for (const listener of dataListeners) listener(`${failure(error)}\r\n`);
			for (const listener of exitListeners) listener({ exitCode: 1 });
		},
	);
	return {
		onData: (listener) => dataListeners.push(listener),
		onExit: (listener) => exitListeners.push(listener),
		write: (data) => {
			if (ready) ready.write(data);
			else typed += data;
		},
		resize: (columns, rows) => {
			if (ready) ready.resize(columns, rows);
			else size = [columns, rows];
		},
		kill: () => {
			killed = true;
			ready?.kill();
		},
	};
}
