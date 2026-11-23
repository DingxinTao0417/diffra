// The Terminal pane's tabs of one session: shells the user or Diffra opened in the session's folder, and the
// read-only tabs of the session's background commands. Main keeps them per session and sends them in the session
// stream, so every window that shows the session and a popped-out panel stay in step; each shell tab's output
// has a stream of its own (a background command's tab follows the command's `output` stream).

/** The shells a tab runs: Git Bash (or the user's `shellPath`) and PowerShell on Windows, the login shell elsewhere. */
export const SHELL_KINDS = ["bash", "powershell", "login"] as const;
export type ShellKind = (typeof SHELL_KINDS)[number];

/** A shell this machine has, as the pane's shell menu names it ("Git Bash", "PowerShell", "zsh"). */
export interface ShellChoice {
	kind: ShellKind;
	name: string;
}

/** Where a shell tab's process stands. */
export type ShellStatus = { kind: "running" } | { kind: "exited"; code: number };

/**
 * A tab: a shell named after its program and a number ("pwsh 1", "bash 2"), or a background command's output,
 * named after the command and read-only.
 */
export type TerminalTab =
	| {
			kind: "shell";
			id: string;
			name: string;
			shell: ShellKind;
			status: ShellStatus;
			openedBy: "user" | "diffra";
	  }
	| { kind: "command"; id: string; commandId: string; name: string };

/** A session's tabs in their order, the one the pane shows, and the tabs Diffra started that nobody looked at yet. */
export interface TerminalsState {
	tabs: TerminalTab[];
	active: string | null;
	unseen: string[];
}

/** What a shell tab's output stream sends: output as the shell wrote it, or Clear (the prompt's line stays). */
export type TerminalOutput = { kind: "data"; data: string } | { kind: "clear" };

/** How much of the end of a shell tab's output main keeps for windows that open it later, in characters. */
export const TERMINAL_OUTPUT_LIMIT = 512 * 1024;
