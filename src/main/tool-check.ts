// The programs sessions use, as the setup's last step and Settings › About list them: the shell the bash tool runs
// (Git Bash on Windows, the login shell on macOS), git, ripgrep and fd (the agent's own copies in `<agent dir>/bin`
// first, then PATH, as the SDK looks for them; C47), and the optional pdftotext and GitHub CLI. Each is asked for
// its version with a short time limit; nothing is installed or downloaded here.
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import type { ToolCheck } from "../shared/onboarding.ts";
import { findShells } from "./terminal-shells.ts";
import type { ToolRunner } from "./tool-runner.ts";

/** What running a program printed, or that it is not installed. */
export type ProbeResult = { kind: "ran"; output: string } | { kind: "missing" };

/** Runs a program with arguments and a time limit; the tests run the real programs, which only print versions. */
export type Probe = (program: string, args: string[]) => Promise<ProbeResult>;

const PROBE_TIMEOUT_MS = 5000;

/** Checks every program; `shellPath` is the user's setting, `offline` whether the agent may download its tools. */
export async function checkTools(options: {
	agentDir: string;
	shellPath: string | undefined;
	offline: boolean;
	runTool: ToolRunner;
	probe?: Probe;
}): Promise<ToolCheck[]> {
	const probe = options.probe ?? runProbe;
	const shell = findShells(process.platform, options.shellPath)[0];
	const managed = (name: string) => join(options.agentDir, "bin", process.platform === "win32" ? `${name}.exe` : name);
	const versionOf = async (program: string, args: string[]): Promise<string | null> => {
		const result = await probe(program, args);
		return result.kind === "ran" ? firstLine(result.output) || program : null;
	};
	// The agent's own copy first, then each name on PATH, as the SDK's tool manager finds them.
	const agentTool = async (
		tool: "ripgrep" | "fd",
		binary: string,
		names: string[],
		versionArgs: string[],
	): Promise<ToolCheck> => {
		const own = managed(binary);
		if (existsSync(own)) {
			const version = await versionOf(own, versionArgs);
			return { tool, name: null, optional: false, state: { kind: "found", detail: version ?? own, managed: true } };
		}
		for (const name of names) {
			const version = await versionOf(name, versionArgs);
			if (version !== null)
				return { tool, name: null, optional: false, state: { kind: "found", detail: version, managed: false } };
		}
		return { tool, name: null, optional: false, state: { kind: "missing", downloads: !options.offline } };
	};
	const onPath = async (tool: ToolCheck["tool"], program: string, args: string[], optional: boolean) => {
		const version = await versionOf(program, args);
		return {
			tool,
			name: null,
			optional,
			state:
				version === null
					? { kind: "missing" as const, downloads: false }
					: { kind: "found" as const, detail: version, managed: false },
		};
	};
	const gh = await options.runTool("gh", { cwd: options.agentDir, args: ["--version"], timeoutMs: PROBE_TIMEOUT_MS });
	return [
		{
			tool: "shell",
			name: shell?.name ?? null,
			optional: false,
			state: shell ? { kind: "found", detail: shell.file, managed: false } : { kind: "missing", downloads: false },
		},
		await onPath("git", "git", ["--version"], false),
		await agentTool("ripgrep", "rg", ["rg"], ["--version"]),
		await agentTool("fd", "fd", ["fd", "fdfind"], ["--version"]),
		await onPath("pdftotext", "pdftotext", ["-v"], true),
		{
			tool: "gh",
			name: null,
			optional: true,
			state:
				gh.kind === "missing"
					? { kind: "missing", downloads: false }
					: { kind: "found", detail: gh.kind === "ok" ? firstLine(gh.stdout) : "gh", managed: false },
		},
	];
}

// pdftotext prints its version to stderr and may exit with 99 for `-v`; any program that started counts as there.
const runProbe: Probe = (program, args) =>
	new Promise((resolve) => {
		execFile(
			program,
			args,
			{ timeout: PROBE_TIMEOUT_MS, windowsHide: true, encoding: "utf8" },
			(error, stdout, stderr) => {
				if (error?.code === "ENOENT") resolve({ kind: "missing" });
				else resolve({ kind: "ran", output: `${stdout}${stderr}` });
			},
		);
	});

function firstLine(text: string): string {
	return text.trim().split(/\r?\n/)[0]?.trim() ?? "";
}
