// macOS gives an app opened from the Finder or the Dock a short PATH (/usr/bin:/bin:/usr/sbin:/sbin), so git, gh and
// node installed with Homebrew (/opt/homebrew/bin) look missing to the Changes pane, sessions' commands and the
// terminal's tools. At start the app asks the login shell for its PATH once, with a time limit, and puts its folders
// in front of the inherited ones; when the shell fails or takes too long, the inherited PATH stays as it was.
import { execFile } from "node:child_process";

// Printed around the PATH, so what the shell's profile prints itself (a banner, a theme's escapes) is left out.
const MARK = "__DIFFRA_PATH__";
const COMMAND = `printf '%s' '${MARK}'; printenv PATH; printf '%s' '${MARK}'`;

/** Runs `shell -ilc command` and resolves its output, or rejects when it fails or runs past `timeoutMs`. */
export type ShellRunner = (shell: string, command: string, timeoutMs: number) => Promise<string>;

/** The PATH between the marks of the command's output, or null when the output has none. */
export function parseShellPath(output: string): string | null {
	const start = output.indexOf(MARK);
	const end = output.lastIndexOf(MARK);
	if (start < 0 || end <= start) return null;
	const path = output.slice(start + MARK.length, end).trim();
	return path === "" ? null : path;
}

/** The login shell's folders first, then the inherited ones it lacks; each folder once, empty ones left out. */
export function mergePath(login: string, inherited: string): string {
	const folders = [...login.split(":"), ...inherited.split(":")].filter((folder) => folder !== "");
	return [...new Set(folders)].join(":");
}

/** The PATH the login shell sets up, merged with `inherited`; `inherited` itself when the shell gives none. */
export async function loginShellPath(
	shell: string,
	inherited: string,
	timeoutMs: number,
	run: ShellRunner = runShell,
): Promise<string> {
	try {
		const path = parseShellPath(await run(shell, COMMAND, timeoutMs));
		return path === null ? inherited : mergePath(path, inherited);
	} catch {
		return inherited;
	}
}

// Interactive and login, as Terminal.app starts it, so both .zprofile and .zshrc run; oh-my-zsh skips its update
// prompt, which would wait for an answer until the time limit.
const runShell: ShellRunner = (shell, command, timeoutMs) =>
	new Promise((resolve, reject) => {
		execFile(
			shell,
			["-ilc", command],
			{ timeout: timeoutMs, encoding: "utf8", env: { ...process.env, DISABLE_AUTO_UPDATE: "true" } },
			(error, stdout) => (error ? reject(error) : resolve(stdout)),
		);
	});
