// Runs the command-line tools the Changes pane works with, git and the GitHub CLI, as child processes with a
// time limit and without a console window. The app takes a runner as an option, so the end-to-end entry can
// answer gh itself and no test ever reaches GitHub.
import { spawn } from "node:child_process";

export type ToolName = "git" | "gh";

export interface ToolRun {
	cwd: string;
	args: string[];
	/** Written to the tool's standard input, such as a commit message. */
	input?: string;
	timeoutMs?: number;
}

/** How a run ended: exit code 0, another code (or killed at its time limit), or the tool is not installed. */
export type ToolResult =
	| { kind: "ok"; stdout: string; stderr: string }
	| { kind: "failed"; code: number | null; stdout: string; stderr: string }
	| { kind: "missing" };

export type ToolRunner = (tool: ToolName, run: ToolRun) => Promise<ToolResult>;

const DEFAULT_TIMEOUT_MS = 60_000;

/**
 * git never waits for a password in a terminal nobody sees, takes paths literally (a file named `*.ts` is that
 * file), and skips the optional index lock so reading status never blocks the user's own git. gh never prompts.
 */
export const TOOL_ENV: Record<ToolName, Record<string, string>> = {
	git: { GIT_TERMINAL_PROMPT: "0", GIT_LITERAL_PATHSPECS: "1", GIT_OPTIONAL_LOCKS: "0" },
	gh: { GH_PROMPT_DISABLED: "1", GH_NO_UPDATE_NOTIFIER: "1", NO_COLOR: "1" },
};

/** Runs git or gh with the app's environment. */
export const runTool: ToolRunner = (tool, { cwd, args, input, timeoutMs = DEFAULT_TIMEOUT_MS }) =>
	new Promise((resolve) => {
		const child = spawn(tool, args, {
			cwd,
			env: { ...process.env, ...TOOL_ENV[tool] },
			windowsHide: true,
			stdio: ["pipe", "pipe", "pipe"],
		});
		const stdout: Buffer[] = [];
		const stderr: Buffer[] = [];
		let settled = false;
		const finish = (result: ToolResult) => {
			if (settled) return;
			settled = true;
			clearTimeout(timer);
			resolve(result);
		};
		const timer = setTimeout(() => child.kill(), timeoutMs);
		child.stdout.on("data", (chunk: Buffer) => stdout.push(chunk));
		child.stderr.on("data", (chunk: Buffer) => stderr.push(chunk));
		child.on("error", (error: NodeJS.ErrnoException) => {
			finish(
				error.code === "ENOENT"
					? { kind: "missing" }
					: { kind: "failed", code: null, stdout: "", stderr: error.message },
			);
		});
		child.on("close", (code) => {
			const out = Buffer.concat(stdout).toString("utf8");
			const err = Buffer.concat(stderr).toString("utf8");
			finish(
				code === 0 ? { kind: "ok", stdout: out, stderr: err } : { kind: "failed", code, stdout: out, stderr: err },
			);
		});
		// A tool that exits before reading its input closes the pipe; that is its exit to report, not an error here.
		child.stdin.on("error", () => {});
		child.stdin.end(input ?? "");
	});
