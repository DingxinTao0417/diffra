// The shells a terminal tab can run, found as the session's own commands find theirs: on Windows Git Bash (or the
// user's `shellPath` setting), resolved by the SDK's `getShellConfig` as the bash tool resolves it, and PowerShell
// (PowerShell 7 when installed) as the powershell tool resolves it; on macOS (and Linux) the user's login shell.
// Tabs run them interactively and as login shells, so the user's profile and PATH apply, as in a terminal app; a
// dev server's tab runs its command with the same shell, which exits when the command does.
import { userInfo } from "node:os";
import { basename, win32 } from "node:path";
import { getPowerShellConfig, getShellConfig } from "@diffra-ai/cli";
import type { ShellKind } from "../shared/terminals.ts";

/**
 * A shell a tab can start: its program and arguments, the arguments that make it run one command and exit (the
 * command follows them), its name in the shell menu, and the word its tabs are named with.
 */
export interface Shell {
	kind: ShellKind;
	file: string;
	args: string[];
	commandArgs: string[];
	name: string;
	label: string;
}

/** The shells this machine has, the one the session's commands use first; `shellPath` is the user's setting. */
export function findShells(platform: NodeJS.Platform, shellPath: string | undefined): Shell[] {
	if (platform !== "win32") return [loginShell()];
	const shells: Shell[] = [];
	// Each finder throws when the shell is not installed; the menu then leaves it out.
	try {
		const file = getShellConfig(shellPath).shell;
		const program = win32.basename(file).replace(/\.exe$/i, "");
		// Git for Windows' bash; a `shellPath` elsewhere (MSYS2, Cygwin, WSL) is named by its program.
		const name = /[\\/]git[\\/]/i.test(file) ? "Git Bash" : program;
		// The legacy WSL launcher takes its commands on stdin and has no login switch of its own.
		const wsl = /[\\/]system32[\\/]bash\.exe$/i.test(file);
		shells.push({
			kind: "bash",
			file,
			args: wsl ? [] : ["--login", "-i"],
			commandArgs: wsl ? ["-c"] : ["--login", "-c"],
			name,
			label: program,
		});
	} catch {}
	try {
		const file = getPowerShellConfig().shell;
		shells.push({
			kind: "powershell",
			file,
			args: ["-NoLogo"],
			commandArgs: ["-NoLogo", "-Command"],
			name: "PowerShell",
			label: win32.basename(file).replace(/\.exe$/i, ""),
		});
	} catch {}
	return shells;
}

// The shell the user logs in with ($SHELL, else the account's), started as a login shell as Terminal.app does.
function loginShell(): Shell {
	const file = process.env.SHELL || userInfo().shell || "/bin/zsh";
	const program = basename(file);
	return { kind: "login", file, args: ["-l"], commandArgs: ["-l", "-c"], name: program, label: program };
}
