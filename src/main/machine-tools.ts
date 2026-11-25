// git for the panes of a session on an SSH server or a WSL distro: a tool runner that runs git on the session's
// Machine, with the environment the app's own runner gives it, and the GitFiles the git service reads files through
// there, with POSIX paths. gh is not run there: a remote session's Changes pane has no pull requests (v2).
import { posix } from "node:path";
import type { GitFiles } from "./git-service.ts";
import { Disconnected, type Machine, NotFound, shellQuote } from "./machine.ts";
import { connectionLost } from "./remote-tools.ts";
import { TOOL_ENV, type ToolResult, type ToolRunner } from "./tool-runner.ts";

const DEFAULT_TIMEOUT_MS = 60_000;
// What sh answers for a program it cannot find.
const NOT_FOUND = 127;
// The largest remote file git's service reads whole (a new file's text for its diff).
const MAX_READ_BYTES = 8 * 1024 * 1024;

/** Runs git on a machine; `name` names it in the error of a dropped connection. */
export function machineToolRunner(machine: Machine, name: string): ToolRunner {
	return async (tool, { cwd, args, input, timeoutMs = DEFAULT_TIMEOUT_MS }): Promise<ToolResult> => {
		if (tool !== "git") return { kind: "missing" };
		const stdout: Buffer[] = [];
		const stderr: Buffer[] = [];
		const timer = AbortSignal.timeout(timeoutMs);
		const end = await machine
			.run(["git", ...args.map(shellQuote)].join(" "), {
				cwd,
				env: TOOL_ENV.git,
				stdin: input,
				signal: timer,
				onData: (chunk, stream) => (stream === "stdout" ? stdout : stderr).push(chunk),
			})
			.catch((error: unknown) => {
				throw error instanceof Disconnected ? connectionLost(name) : error;
			});
		const out = Buffer.concat(stdout).toString("utf8");
		const err = Buffer.concat(stderr).toString("utf8");
		switch (end.kind) {
			case "exit":
				if (end.code === 0) return { kind: "ok", stdout: out, stderr: err };
				// sh says it cannot find git: the machine has none.
				if (end.code === NOT_FOUND && /git/.test(err) && out === "") return { kind: "missing" };
				return { kind: "failed", code: end.code, stdout: out, stderr: err };
			case "signal":
			case "aborted":
				return { kind: "failed", code: null, stdout: out, stderr: err };
			case "disconnected":
				throw connectionLost(name);
		}
	};
}

/** A machine's files as the git service reads them. */
export function machineGitFiles(machine: Machine): GitFiles {
	return {
		path: posix,
		exists: async (path) => (await machine.stat(path)) !== null,
		size: async (path) => {
			const found = await machine.stat(path);
			return found?.kind === "file" ? found.size : null;
		},
		// The service reads the first bytes only of files it then reads whole (at most a megabyte).
		read: async (path, bytes) => {
			const whole = await machine.readFile(path, MAX_READ_BYTES);
			return bytes === undefined ? whole : whole.subarray(0, bytes);
		},
		remove: async (path) => {
			try {
				await machine.remove(path, false);
			} catch (error) {
				if (!(error instanceof NotFound)) throw error;
			}
		},
		realPath: (path) => machine.realPath(path).catch(() => path),
	};
}
