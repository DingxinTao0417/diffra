// The Terminal pane's tabs of one session (the TerminalService of design §3): shells in node-pty pseudoterminals
// (ConPTY on Windows) opened in the session's folder, each with the end of its output kept for windows that open
// it later and a screen main reads, and the read-only tabs of the session's background commands. It carries out
// Diffra's terminal tools: `terminal_run` types a command into a tab and waits until the shell's prompt is back,
// `terminal_read` reads a tab's last lines or lists the tabs. A dev server runs in a tab of its own, named after it,
// whose shell exits with the server, and so does a terminal editor the Files pane opens a file in. Tabs end with the
// session: `dispose` ends every shell's process.
import { spawn } from "node-pty";
import { plainOutput } from "../shared/plain-text.ts";
import type { BackgroundCommandSummary } from "../shared/session.ts";
import type { StringKey } from "../shared/strings.ts";
import {
	type ShellChoice,
	type ShellKind,
	TERMINAL_OUTPUT_LIMIT,
	type TerminalOutput,
	type TerminalsState,
	type TerminalTab,
} from "../shared/terminals.ts";
import { TerminalScreen } from "./terminal-screen.ts";
import type { Shell } from "./terminal-shells.ts";

/** The part of a node-pty pseudoterminal the service uses. */
export interface Pty {
	onData(listener: (data: string) => void): unknown;
	onExit(listener: (exit: { exitCode: number }) => void): unknown;
	write(data: string): void;
	resize(columns: number, rows: number): void;
	kill(): void;
}

/** Starts a shell in a pseudoterminal. */
export type SpawnPty = (
	shell: Shell,
	options: { cwd: string; cols: number; rows: number; env: Record<string, string | undefined> },
) => Pty;

/** Starts a shell with node-pty. */
export const spawnPty: SpawnPty = (shell, { cwd, cols, rows, env }) =>
	spawn(shell.file, shell.args, { name: "xterm-256color", cwd, cols, rows, env });

export interface TerminalServiceOptions {
	/** The session's folder, where tabs open. */
	cwd: () => string;
	/** The shells this machine has, the session's own first; asked once, when a tab first needs them. */
	shells: () => Shell[];
	spawn: SpawnPty;
	/** The environment shells start with. */
	env: Record<string, string | undefined>;
	t: (key: StringKey, values?: Record<string, string>) => string;
	/** The end of a background command's output, as the SDK keeps it. */
	readCommand: (commandId: string) => string | undefined;
	/** Whether the user has the Terminal pane on screen: a tab Diffra starts then waits behind the one shown. */
	watching: () => boolean;
	/** The tabs, the one shown or the dots changed. */
	onChange: (state: TerminalsState) => void;
	/** A shell tab wrote output, or was cleared. */
	onOutput: (tabId: string, output: TerminalOutput) => void;
}

/** How `run` stopped waiting: the prompt came back, the shell exited, the time ran out, or the run was stopped. */
export type RunEnd =
	| { kind: "prompt" }
	| { kind: "exited"; code: number }
	| { kind: "timeout"; seconds: number }
	| { kind: "stopped" };

/** What a command typed into a tab printed until `run` stopped waiting. */
export interface RunResult {
	tab: string;
	end: RunEnd;
	output: string;
}

type ShellTab = Extract<TerminalTab, { kind: "shell" }>;

/** A shell tab's process and what main keeps of it. */
interface ShellProcess {
	tab: ShellTab;
	pty: Pty;
	screen: TerminalScreen;
	/** The end of the raw output, for windows that open the tab later. */
	output: string;
	/** Whether anything was typed into it yet. */
	typed: boolean;
	/** Whether the shell has printed anything visible yet; until then its line breaks are dropped (startedOutput). */
	printed: boolean;
	/**
	 * The lines above the prompt of the first command Diffra ran in a new tab: the prompt's own lines (Git Bash's
	 * blank line and user@host line), which come back above each prompt.
	 */
	promptLines: string[] | null;
	/** Called after every chunk of output and when the shell exits. */
	listeners: Set<() => void>;
	/** Called with the exit code when the shell exits, or with null when its tab closes first. */
	exitWaiters: Set<(code: number | null) => void>;
}

// Shells start at this size; the pane fits them to its width once it shows them.
const COLS = 100;
const ROWS = 30;
// A shell is ready for a command once its output has been quiet this long, or after the longer wait at most.
const READY_QUIET_MS = 300;
const READY_MAX_MS = 15_000;
// Output settles this long before `run` checks whether the prompt is back.
const SETTLE_MS = 150;
// How much of a command `run` looks for in the row the shell echoes it on.
const ECHO_CHARS = 16;
// What `run` and `read` give Diffra of a long output: its end.
const RESULT_LINES = 200;
const RESULT_CHARS = 20_000;
// How long a stopped tab's process has to end after Ctrl C before it is ended outright.
const STOP_GRACE_MS = 3000;

/** The terminal tabs of one session. */
export class TerminalService {
	private readonly options: TerminalServiceOptions;
	private readonly shells = new Map<string, ShellProcess>();
	// Background commands by id, for their tabs' state; and the ones that ever had a tab, so a closed one stays closed.
	private readonly commands = new Map<string, BackgroundCommandSummary>();
	private readonly tabbed = new Set<string>();
	private found: Shell[] | undefined;
	private tabs: TerminalTab[] = [];
	private active: string | null = null;
	private unseen: string[] = [];
	private opened = 0;

	constructor(options: TerminalServiceOptions) {
		this.options = options;
	}

	/** The tabs, the one shown and the dots, as the session snapshot carries them. */
	state(): TerminalsState {
		return { tabs: this.tabs, active: this.active, unseen: this.unseen };
	}

	/** The shells a tab can run, the session's own first. */
	choices(): ShellChoice[] {
		return this.availableShells().map(({ kind, name }) => ({ kind, name }));
	}

	/** Opens a shell tab in the session's folder, with `kind` or the session's shell, and returns it. */
	open(kind: ShellKind | null, openedBy: "user" | "diffra"): ShellTab {
		const shells = this.availableShells();
		const shell = kind === null ? shells[0] : shells.find((candidate) => candidate.kind === kind);
		if (!shell) throw new Error(kind === null ? "No shell was found for a terminal." : `No ${kind} shell was found.`);
		this.opened += 1;
		return this.start(shell, shell.args, `${shell.label} ${this.opened}`, openedBy);
	}

	/**
	 * Opens a tab named `name` whose shell (the session's) runs `command` and exits with it, such as a dev server;
	 * `env` adds to the shell's environment, such as a path the command reads from a variable.
	 */
	openCommand(name: string, command: string, openedBy: "user" | "diffra", env: Record<string, string> = {}): ShellTab {
		const shell = this.availableShells()[0];
		if (!shell) throw new Error("No shell was found for a terminal.");
		this.opened += 1;
		return this.start(shell, [...shell.commandArgs, command], name, openedBy, env);
	}

	/** The kind of the session's shell, which `openCommand` runs commands with; null when there is none. */
	shellKind(): ShellKind | null {
		return this.availableShells()[0]?.kind ?? null;
	}

	private start(
		shell: Shell,
		args: string[],
		name: string,
		openedBy: "user" | "diffra",
		env: Record<string, string> = {},
	): ShellTab {
		const tab: ShellTab = {
			kind: "shell",
			id: `t${this.opened}`,
			name,
			shell: shell.kind,
			status: { kind: "running" },
			openedBy,
		};
		const pty = this.options.spawn(
			{ ...shell, args },
			{ cwd: this.options.cwd(), cols: COLS, rows: ROWS, env: { ...this.options.env, ...env } },
		);
		const term: ShellProcess = {
			tab,
			pty,
			screen: new TerminalScreen(COLS, ROWS),
			output: "",
			typed: false,
			printed: false,
			promptLines: null,
			listeners: new Set(),
			exitWaiters: new Set(),
		};
		this.shells.set(tab.id, term);
		pty.onData((data) => this.received(term, data));
		pty.onExit(({ exitCode }) => this.exited(term, exitCode));
		this.tabs = [...this.tabs, tab];
		this.place(tab.id, openedBy);
		this.changed();
		return tab;
	}

	/** Opens a shell tab and types `command` into it once its prompt is up, such as `gh auth login`. */
	openWith(command: string): ShellTab {
		const tab = this.open(null, "user");
		const term = this.require(tab.id);
		void this.whenQuiet(term).then(() => this.write(tab.id, `${command}\r`));
		return tab;
	}

	/** The end of a shell tab's output, for a window that opens it; undefined for other tabs. */
	output(tabId: string): string | undefined {
		return this.shells.get(tabId)?.output;
	}

	/** Types into a shell tab whose process runs. */
	write(tabId: string, data: string): void {
		const term = this.require(tabId);
		if (term.tab.status.kind !== "running") return;
		term.typed = true;
		term.pty.write(data);
	}

	/** Gives a shell tab the size of the window that shows it. */
	resize(tabId: string, cols: number, rows: number): void {
		const term = this.require(tabId);
		if (term.tab.status.kind !== "running") return;
		term.pty.resize(cols, rows);
		term.screen.resize(cols, rows);
	}

	/** Shows a tab; a tab Diffra started loses its dot. */
	select(tabId: string): void {
		if (!this.tabs.some((tab) => tab.id === tabId)) throw new Error(`No terminal tab ${tabId}.`);
		if (this.active === tabId && !this.unseen.includes(tabId)) return;
		this.active = tabId;
		this.unseen = this.unseen.filter((id) => id !== tabId);
		this.changed();
	}

	/** Ends a shell tab's process, or closes a command's tab; the tab after it shows, or the one before. */
	close(tabId: string): void {
		const index = this.tabs.findIndex((tab) => tab.id === tabId);
		if (index === -1) throw new Error(`No terminal tab ${tabId}.`);
		const term = this.shells.get(tabId);
		if (term) {
			this.shells.delete(tabId);
			end(term);
		}
		this.tabs = this.tabs.filter((tab) => tab.id !== tabId);
		if (this.active === tabId) this.active = (this.tabs[index] ?? this.tabs[index - 1])?.id ?? null;
		this.unseen = this.unseen.filter((id) => id !== tabId);
		this.changed();
	}

	/** Stops a shell tab's process as Ctrl C does, and ends it outright when it still runs a moment later. */
	stop(tabId: string): void {
		const term = this.require(tabId);
		if (term.tab.status.kind !== "running") return;
		term.pty.write("\x03");
		setTimeout(() => {
			if (this.shells.get(tabId) === term && term.tab.status.kind === "running") term.pty.kill();
		}, STOP_GRACE_MS);
	}

	/** Resolves with a shell tab's exit code once its process exits, or with null when the tab closes first. */
	whenExited(tabId: string): Promise<number | null> {
		const term = this.require(tabId);
		const status = term.tab.status;
		if (status.kind === "exited") return Promise.resolve(status.code);
		return new Promise((resolve) => term.exitWaiters.add(resolve));
	}

	/** The last `count` lines a shell tab shows that are not blank, above the line saying how its shell ended. */
	async lastLines(tabId: string, count: number): Promise<string[]> {
		const term = this.require(tabId);
		await term.screen.settled();
		const lines = term.screen.tail(count + 1);
		if (term.tab.status.kind === "exited") lines.pop();
		return lines
			.map((line) => line.trim())
			.filter((line) => line !== "")
			.slice(-count);
	}

	/** Clears a shell tab's screen; windows clear theirs, and one that opens the tab later starts from the prompt. */
	clear(tabId: string): void {
		const term = this.require(tabId);
		term.screen.clear();
		term.output = term.screen.row(term.screen.cursorRow());
		this.options.onOutput(tabId, { kind: "clear" });
	}

	/** Follows a background command: a new one gets a read-only tab, with a dot. */
	followCommand(command: BackgroundCommandSummary): void {
		this.commands.set(command.id, command);
		if (this.tabbed.has(command.id)) return;
		this.tabbed.add(command.id);
		this.tabs = [...this.tabs, commandTab(command)];
		this.place(commandTabId(command.id), "diffra");
		this.changed();
	}

	/** Starts over with the background commands of the session the SDK put in the runtime's place. */
	resetCommands(commands: BackgroundCommandSummary[]): void {
		this.commands.clear();
		this.tabbed.clear();
		this.tabs = this.tabs.filter((tab) => tab.kind === "shell");
		if (this.active !== null && !this.tabs.some((tab) => tab.id === this.active))
			this.active = this.tabs[0]?.id ?? null;
		this.unseen = this.unseen.filter((id) => this.tabs.some((tab) => tab.id === id));
		for (const command of commands) this.followCommand(command);
		this.changed();
	}

	/** Shows a background command's tab, opening it again when it was closed; returns the tab's id. */
	showCommand(commandId: string): string {
		const command = this.commands.get(commandId);
		if (!command) throw new Error(`No background command ${commandId}.`);
		const id = commandTabId(commandId);
		if (!this.tabs.some((tab) => tab.id === id)) this.tabs = [...this.tabs, commandTab(command)];
		this.active = id;
		this.unseen = this.unseen.filter((other) => other !== id);
		this.changed();
		return id;
	}

	/**
	 * The shell tab Diffra runs a command in: the one named (by its name, such as "pwsh 1", or its id), or a new
	 * tab with the session's shell. It shows unless the user has another tab of the pane on screen; then it gets a dot.
	 */
	target(name: string | undefined): ShellTab {
		if (name === undefined) return this.open(null, "diffra");
		const tab = this.find(name);
		if (tab.kind === "command") throw new Error(`${tab.name} is a background command's output; it takes no input.`);
		if (tab.status.kind === "exited") throw new Error(`The shell of ${tab.name} has exited.`);
		this.place(tab.id, "diffra");
		this.changed();
		return tab;
	}

	/**
	 * Types `command` into a shell tab and waits until the shell shows its prompt again, the shell exits, `timeoutMs`
	 * pass or `signal` stops the run; returns what the command printed. A command still running keeps running.
	 * `onOutput` gets the output so far as it comes.
	 */
	async run(
		tabId: string,
		command: string,
		timeoutMs: number,
		signal: AbortSignal | undefined,
		onOutput?: (output: string) => void,
	): Promise<RunResult> {
		const term = this.require(tabId);
		// A second line would run once the first one's prompt is back, and that prompt would end the wait.
		if (/[\r\n]/.test(command.trim())) {
			throw new Error("terminal_run takes one command line; join commands with && or ; instead.");
		}
		await this.whenQuiet(term);
		if (term.tab.status.kind === "exited") return { tab: term.tab.name, end: term.tab.status, output: "" };
		await term.screen.settled();
		const screen = term.screen;
		const fresh = !term.typed;
		const before = screen.cursorRow();
		// The row the shell echoes the command on, and the prompt before it, once the echo shows. The prompt is read
		// there, not before typing: a prompt may still be printing (Git Bash's branch comes from a slow git call).
		let start: number | null = null;
		let prompt = "";
		const echoed = command.trim().slice(0, ECHO_CHARS);
		this.write(tabId, `${command.trim()}\r`);
		const end = await new Promise<RunEnd>((resolve) => {
			let settle: ReturnType<typeof setTimeout> | undefined;
			const finish = (how: RunEnd) => {
				clearTimeout(settle);
				clearTimeout(deadline);
				term.listeners.delete(listener);
				signal?.removeEventListener("abort", stop);
				resolve(how);
			};
			const check = async () => {
				await screen.settled();
				const row = screen.cursorRow();
				for (let index = before; start === null && index <= row; index += 1) {
					const at = screen.row(index).indexOf(echoed);
					if (at === -1) continue;
					start = index;
					prompt = screen.row(index).slice(0, at).trimEnd();
				}
				onOutput?.(
					screen
						.lines(start ?? before, row + 1)
						.slice(1)
						.join("\n"),
				);
				if (term.tab.status.kind === "exited") finish({ kind: "exited", code: term.tab.status.code });
				// The prompt is back once the cursor sits on a later row that reads as the prompt did.
				else if (start !== null && row > start && prompt !== "" && screen.row(row).trimEnd() === prompt) {
					finish({ kind: "prompt" });
				}
			};
			const listener = () => {
				clearTimeout(settle);
				settle = setTimeout(() => void check(), SETTLE_MS);
			};
			const stop = () => finish({ kind: "stopped" });
			const deadline = setTimeout(
				() => finish({ kind: "timeout", seconds: Math.round(timeoutMs / 1000) }),
				timeoutMs,
			);
			term.listeners.add(listener);
			if (signal?.aborted) stop();
			else signal?.addEventListener("abort", stop, { once: true });
		});
		await screen.settled();
		const first = start ?? before;
		if (fresh && start !== null) term.promptLines ??= screen.lines(0, start);
		const last = screen.cursorRow();
		// The first line is the prompt with the command, which may wrap over several rows.
		const lines = screen.lines(first, end.kind === "prompt" ? last : last + 1).slice(1);
		if (end.kind === "prompt") dropPrompt(lines, term.promptLines ?? []);
		while (lines.length > 0 && lines.at(-1)?.trim() === "") lines.pop();
		return { tab: term.tab.name, end, output: clip(lines) };
	}

	/** A tab's last `count` lines, by its name or id; with no tab, the list of tabs. */
	async read(name: string | undefined, count: number): Promise<string> {
		if (name === undefined) return this.list();
		const tab = this.find(name);
		if (tab.kind === "command") {
			const lines = plainOutput(this.options.readCommand(tab.commandId) ?? "").split("\n");
			while (lines.length > 0 && lines.at(-1)?.trim() === "") lines.pop();
			return clip(lines.slice(-count));
		}
		const term = this.require(tab.id);
		await term.screen.settled();
		return clip(term.screen.tail(count));
	}

	/** Ends every shell's process; the session ends. */
	dispose(): void {
		for (const term of this.shells.values()) end(term);
		this.shells.clear();
	}

	private availableShells(): Shell[] {
		this.found ??= this.options.shells();
		return this.found;
	}

	private find(name: string): TerminalTab {
		const wanted = name.trim().toLowerCase();
		const tab = this.tabs.find((candidate) => candidate.id === name || candidate.name.toLowerCase() === wanted);
		if (tab) return tab;
		const names = this.tabs.map((candidate) => candidate.name).join(", ");
		throw new Error(`No terminal tab "${name}". ${names ? `The tabs are: ${names}.` : "There are no tabs."}`);
	}

	private require(tabId: string): ShellProcess {
		const term = this.shells.get(tabId);
		if (!term) throw new Error(`No shell tab ${tabId}.`);
		return term;
	}

	// The user's tab shows; Diffra's shows unless the user has the pane on screen, and gets a dot until seen.
	private place(id: string, openedBy: "user" | "diffra"): void {
		if (openedBy === "user") {
			this.active = id;
			this.unseen = this.unseen.filter((other) => other !== id);
			return;
		}
		const watching = this.options.watching();
		if (watching && this.active === id) return;
		if (this.active === null || !watching) this.active = id;
		if (!this.unseen.includes(id)) this.unseen = [...this.unseen, id];
	}

	private list(): string {
		if (this.tabs.length === 0) return "The session has no terminal tabs.";
		const shells = new Map(this.availableShells().map((shell) => [shell.kind, shell.name]));
		const lines = this.tabs.map((tab) => {
			const shown = tab.id === this.active ? ", shown in the pane" : "";
			if (tab.kind === "command") {
				const command = this.commands.get(tab.commandId);
				return `- ${tab.name}: background command, ${command?.status ?? "running"}, read-only${shown}`;
			}
			const status = tab.status.kind === "running" ? "running" : `exited with code ${tab.status.code}`;
			const opener = tab.openedBy === "user" ? "opened by the user" : "opened by you";
			return `- ${tab.name}: ${shells.get(tab.shell) ?? tab.shell}, ${status}, ${opener}${shown}`;
		});
		return `Terminal tabs of this session:\n${lines.join("\n")}`;
	}

	private received(term: ShellProcess, chunk: string): void {
		let data = chunk;
		if (!term.printed) {
			const start = startedOutput(data);
			term.printed = start.printed;
			data = start.data;
		}
		term.output = keepEnd(term.output + data);
		term.screen.write(data);
		this.options.onOutput(term.tab.id, { kind: "data", data });
		for (const listener of term.listeners) listener();
	}

	private exited(term: ShellProcess, code: number): void {
		if (!this.shells.has(term.tab.id)) return;
		term.tab = { ...term.tab, status: { kind: "exited", code } };
		this.tabs = this.tabs.map((tab) => (tab.id === term.tab.id ? term.tab : tab));
		// The tab stays, with a faint last line saying how the shell ended.
		this.received(term, `\r\n\x1b[2m${this.options.t("terminal.exited", { code: String(code) })}\x1b[0m\r\n`);
		for (const waiter of term.exitWaiters) waiter(code);
		term.exitWaiters.clear();
		this.changed();
	}

	// Resolves once the shell's output has been quiet for a moment after it wrote something (its prompt is up),
	// once it exited, or after the longest wait.
	private whenQuiet(term: ShellProcess): Promise<void> {
		return new Promise((resolve) => {
			let quiet: ReturnType<typeof setTimeout> | undefined;
			const done = () => {
				clearTimeout(quiet);
				clearTimeout(longest);
				term.listeners.delete(listener);
				resolve();
			};
			const listener = () => {
				clearTimeout(quiet);
				quiet = term.tab.status.kind === "exited" ? setTimeout(done, 0) : setTimeout(done, READY_QUIET_MS);
			};
			const longest = setTimeout(done, READY_MAX_MS);
			term.listeners.add(listener);
			if (term.output !== "" || term.tab.status.kind === "exited") listener();
		});
	}

	private changed(): void {
		this.options.onChange(this.state());
	}
}

function commandTabId(commandId: string): string {
	return `command:${commandId}`;
}

// A background command's tab, named after the command's first line.
function commandTab(command: BackgroundCommandSummary): TerminalTab {
	const line = command.command.trim().split("\n")[0] ?? "";
	return {
		kind: "command",
		id: commandTabId(command.id),
		commandId: command.id,
		name: line.length > 40 ? `${line.slice(0, 39)}…` : line,
	};
}

function end(term: ShellProcess): void {
	if (term.tab.status.kind === "running") term.pty.kill();
	for (const waiter of term.exitWaiters) waiter(null);
	term.exitWaiters.clear();
	term.listeners.clear();
	term.screen.dispose();
}

// The end of the raw output, cut at a line start so a window that replays it never starts inside an escape sequence.
function keepEnd(output: string): string {
	if (output.length <= TERMINAL_OUTPUT_LIMIT) return output;
	const tail = output.slice(-TERMINAL_OUTPUT_LIMIT);
	const line = tail.indexOf("\n");
	return line === -1 ? tail : tail.slice(line + 1);
}

// An escape sequence at the start of a text: OSC (ended by BEL or ST), CSI, or a two-character one.
// biome-ignore lint/suspicious/noControlCharactersInRegex: escape sequences start with the ESC control character
const ESCAPE_START = /^\x1b(\][^\x07\x1b]*(\x07|\x1b\\)|\[[0-?]*[ -/]*[@-~]|[@-Z\\-_])/;

/**
 * A shell's first output without the line breaks before its first visible character: Git Bash's prompt starts with a
 * blank line, which would leave an empty first row in a new tab. Escape sequences (the window title Git Bash sets
 * first) pass; `printed` says whether something visible came.
 */
export function startedOutput(data: string): { data: string; printed: boolean } {
	let kept = "";
	let index = 0;
	while (index < data.length) {
		const sequence = ESCAPE_START.exec(data.slice(index));
		if (sequence) {
			kept += sequence[0];
			index += sequence[0].length;
		} else if (data[index] === "\r" || data[index] === "\n") {
			index += 1;
		} else {
			return { data: kept + data.slice(index), printed: true };
		}
	}
	return { data: kept, printed: false };
}

// Takes the prompt's own lines (Git Bash's blank line and user@host line) off the end of a command's output.
function dropPrompt(lines: string[], promptLines: string[]): void {
	let matched = 0;
	while (
		matched < promptLines.length &&
		matched < lines.length &&
		lines[lines.length - 1 - matched] === promptLines[promptLines.length - 1 - matched]
	) {
		matched += 1;
	}
	lines.splice(lines.length - matched, matched);
}

// The end of a long output, as Diffra gets it.
function clip(lines: string[]): string {
	const text = lines.slice(-RESULT_LINES).join("\n");
	return text.length > RESULT_CHARS ? text.slice(-RESULT_CHARS) : text;
}
