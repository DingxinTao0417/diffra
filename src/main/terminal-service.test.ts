import { describe, expect, it, vi } from "vitest";
import type { BackgroundCommandSummary } from "../shared/session.ts";
import { translate } from "../shared/strings.ts";
import { TERMINAL_OUTPUT_LIMIT, type TerminalOutput, type TerminalsState } from "../shared/terminals.ts";
import { type Pty, type SpawnPty, startedOutput, TerminalService } from "./terminal-service.ts";
import type { Shell } from "./terminal-shells.ts";

const POWERSHELL: Shell = {
	kind: "powershell",
	file: "pwsh.exe",
	args: ["-NoLogo"],
	commandArgs: ["-NoLogo", "-Command"],
	name: "PowerShell",
	label: "pwsh",
};
const BASH: Shell = {
	kind: "bash",
	file: "bash.exe",
	args: ["--login", "-i"],
	commandArgs: ["--login", "-c"],
	name: "Git Bash",
	label: "bash",
};
const PS_PROMPT = "PS C:\\project> ";
// Git Bash's prompt: a blank line, user@host and the folder, then `$ ` on a line of its own.
const BASH_PROMPT = "\r\n\x1b[32mme@host \x1b[35mMINGW64 \x1b[33m/c/project\x1b[0m\r\n$ ";

/**
 * A shell in a pseudoterminal, as node-pty would give it: it prints its prompt once it starts, echoes a command
 * line and answers it with `answer`, then prints the prompt again (unless `answer` says it keeps running).
 */
class FakeShell implements Pty {
	readonly written: string[] = [];
	size = { cols: 0, rows: 0 };
	killed = false;
	private readonly prompt: string;
	private readonly answer: (command: string) => { output: string; done: boolean };
	private readonly data = new Set<(data: string) => void>();
	private readonly exits = new Set<(exit: { exitCode: number }) => void>();

	constructor(prompt: string, answer: (command: string) => { output: string; done: boolean }) {
		this.prompt = prompt;
		this.answer = answer;
		setTimeout(() => this.emit(prompt), 10);
	}

	onData(listener: (data: string) => void): void {
		this.data.add(listener);
	}

	onExit(listener: (exit: { exitCode: number }) => void): void {
		this.exits.add(listener);
	}

	write(data: string): void {
		this.written.push(data);
		if (!data.endsWith("\r")) return;
		const command = data.slice(0, -1);
		const { output, done } = this.answer(command);
		setTimeout(() => this.emit(`${command}\r\n${output}${done ? this.prompt : ""}`), 20);
	}

	resize(cols: number, rows: number): void {
		this.size = { cols, rows };
	}

	kill(): void {
		this.killed = true;
	}

	emit(data: string): void {
		for (const listener of this.data) listener(data);
	}

	exit(code: number): void {
		for (const listener of this.exits) listener({ exitCode: code });
	}
}

function echo(command: string): { output: string; done: boolean } {
	const said = /^echo (.+)$/.exec(command);
	if (said) return { output: `${said[1]}\r\n`, done: true };
	if (command === "npm run dev")
		return { output: "VITE ready in 312 ms\r\n  Local: http://localhost:5173/\r\n", done: false };
	return { output: "", done: true };
}

/** A service with fake shells, recording what it tells the session. */
function service(
	options: { shells?: Shell[]; prompt?: string; watching?: boolean; commands?: Map<string, string> } = {},
) {
	const spawned: Array<{ shell: Shell; cwd: string; shellProcess: FakeShell }> = [];
	const spawn: SpawnPty = (shell, { cwd }) => {
		const shellProcess = new FakeShell(options.prompt ?? PS_PROMPT, echo);
		spawned.push({ shell, cwd, shellProcess });
		return shellProcess;
	};
	const states: TerminalsState[] = [];
	const outputs: Array<{ tabId: string; output: TerminalOutput }> = [];
	const watching = { value: options.watching ?? false };
	const terminals = new TerminalService({
		cwd: () => "C:\\project",
		shells: () => options.shells ?? [POWERSHELL, BASH],
		spawn,
		env: { PATH: "C:\\bin" },
		t: (key, values) => translate("en", key, values),
		readCommand: (source) => options.commands?.get(source.id),
		watching: () => watching.value,
		onChange: (state) => states.push(state),
		onOutput: (tabId, output) => outputs.push({ tabId, output }),
	});
	const shellOf = (index: number) => {
		const found = spawned[index];
		if (!found) throw new Error(`No shell ${index}.`);
		return found.shellProcess;
	};
	return { terminals, spawned, states, outputs, watching, shellOf };
}

function command(id: string, status: BackgroundCommandSummary["status"] = "running"): BackgroundCommandSummary {
	return {
		id,
		command: "npm run dev\n# and wait",
		shell: "bash",
		status,
		exitCode: null,
		startedAt: 1,
		endedAt: null,
		error: null,
	};
}

describe("TerminalService", () => {
	it("opens a tab in the session's folder with the session's shell or the one asked for, named after it", () => {
		const { terminals, spawned, states } = service();
		expect(terminals.choices()).toEqual([
			{ kind: "powershell", name: "PowerShell" },
			{ kind: "bash", name: "Git Bash" },
		]);
		const first = terminals.open(null, "user");
		const second = terminals.open("bash", "user");
		expect(spawned.map(({ shell, cwd }) => [shell.kind, cwd])).toEqual([
			["powershell", "C:\\project"],
			["bash", "C:\\project"],
		]);
		expect(first).toEqual({
			kind: "shell",
			id: "t1",
			name: "pwsh 1",
			shell: "powershell",
			status: { kind: "running" },
			openedBy: "user",
		});
		expect(second).toMatchObject({ id: "t2", name: "bash 2", shell: "bash" });
		// The user's tab shows.
		expect(states.at(-1)).toEqual({ tabs: [first, second], active: "t2", unseen: [] });
		expect(() => service({ shells: [] }).terminals.open(null, "user")).toThrow("No shell was found");
		expect(() => service({ shells: [POWERSHELL] }).terminals.open("bash", "user")).toThrow("No bash shell");
	});

	it("streams a shell's output, keeps it for windows that open the tab later, types and resizes", async () => {
		const { terminals, outputs, shellOf } = service();
		const tab = terminals.open(null, "user");
		await vi.waitFor(() => expect(terminals.output(tab.id)).toBe(PS_PROMPT));
		expect(outputs).toEqual([{ tabId: "t1", output: { kind: "data", data: PS_PROMPT } }]);
		terminals.write(tab.id, "l");
		terminals.write(tab.id, "s\r");
		expect(shellOf(0).written).toEqual(["l", "s\r"]);
		terminals.resize(tab.id, 120, 40);
		expect(shellOf(0).size).toEqual({ cols: 120, rows: 40 });
		expect(terminals.output("nope")).toBeUndefined();
		expect(() => terminals.write("nope", "x")).toThrow("No shell tab");
	});

	it("keeps only the end of a long output, from the start of a line", async () => {
		const { terminals, shellOf } = service();
		const tab = terminals.open(null, "user");
		await vi.waitFor(() => expect(terminals.output(tab.id)).toBe(PS_PROMPT));
		shellOf(0).emit(`${"x".repeat(TERMINAL_OUTPUT_LIMIT)}\r\nlast line\r\n`);
		const kept = terminals.output(tab.id) ?? "";
		expect(kept.length).toBeLessThanOrEqual(TERMINAL_OUTPUT_LIMIT);
		expect(kept).toBe("last line\r\n");
	});

	it("runs a command and returns its output once the prompt is back", async () => {
		const { terminals, shellOf } = service();
		const tab = terminals.target(undefined);
		const progress: string[] = [];
		const result = await terminals.run(tab.id, "echo hello from pwsh", 5000, undefined, (output) =>
			progress.push(output),
		);
		expect(shellOf(0).written).toEqual(["echo hello from pwsh\r"]);
		expect(result).toEqual({ tab: "pwsh 1", end: { kind: "prompt" }, output: "hello from pwsh" });
		expect(progress.at(-1)).toContain("hello from pwsh");
		// The prompt after a command that printed it, or the same command again, is the one after the echo.
		const again = await terminals.run(tab.id, "echo hello from pwsh", 5000, undefined);
		expect(again).toEqual({ tab: "pwsh 1", end: { kind: "prompt" }, output: "hello from pwsh" });
		// Several lines would end at the first one's prompt: Diffra joins commands on one line.
		await expect(terminals.run(tab.id, "echo a\necho b", 5000, undefined)).rejects.toThrow("one command line");
	});

	it("leaves Git Bash's prompt lines out of a command's output", async () => {
		const { terminals } = service({ shells: [BASH], prompt: BASH_PROMPT });
		const tab = terminals.target(undefined);
		const result = await terminals.run(tab.id, "echo hi", 5000, undefined);
		expect(result).toEqual({ tab: "bash 1", end: { kind: "prompt" }, output: "hi" });
		// The second command's output ends at the blank line its prompt starts with, and loses it as well.
		const again = await terminals.run(tab.id, "echo there", 5000, undefined);
		expect(again).toEqual({ tab: "bash 1", end: { kind: "prompt" }, output: "there" });
	});

	it("starts a new tab at its prompt: Git Bash's first blank line is dropped, its window title kept", async () => {
		const { terminals, outputs } = service({ shells: [BASH], prompt: `\x1b]0;MINGW64:/c/project\x07${BASH_PROMPT}` });
		const tab = terminals.open(null, "user");
		await vi.waitFor(() => expect(outputs.length).toBeGreaterThan(0));
		expect(outputs[0]?.output).toEqual({
			kind: "data",
			data: `\x1b]0;MINGW64:/c/project\x07${BASH_PROMPT.slice(2)}`,
		});
		expect((await terminals.read(tab.name, 5)).split("\n")[0]).toBe("me@host MINGW64 /c/project");
	});

	it("drops line breaks only before the first visible character, across chunks", () => {
		expect(startedOutput("\x1b]0;title\x07\r\n")).toEqual({ data: "\x1b]0;title\x07", printed: false });
		expect(startedOutput("\r\n\x1b[32mme\r\n\r\n$ ")).toEqual({ data: "\x1b[32mme\r\n\r\n$ ", printed: true });
		expect(startedOutput("PS C:\\project> ")).toEqual({ data: "PS C:\\project> ", printed: true });
	});

	it("returns what a command printed so far when it keeps running, or when the run is stopped", async () => {
		const { terminals } = service();
		const tab = terminals.target(undefined);
		const result = await terminals.run(tab.id, "npm run dev", 1500, undefined);
		expect(result).toEqual({
			tab: "pwsh 1",
			end: { kind: "timeout", seconds: 2 },
			output: "VITE ready in 312 ms\n  Local: http://localhost:5173/",
		});
		const stopping = new AbortController();
		const stopped = terminals.run(tab.id, "npm run dev", 60_000, stopping.signal);
		setTimeout(() => stopping.abort(), 500);
		expect(await stopped).toMatchObject({ end: { kind: "stopped" } });
	});

	it("reads a tab's last lines as the screen shows them, and lists the tabs", async () => {
		const commands = new Map([["c1", "\x1b[32mready\x1b[0m\nbuilding 10%\rbuilding 100%\n\n"]]);
		const { terminals } = service({ commands });
		expect(await terminals.read(undefined, 40)).toBe("The session has no terminal tabs.");
		const tab = terminals.open(null, "user");
		await terminals.run(tab.id, "echo one", 5000, undefined);
		await terminals.run(tab.id, "echo two", 5000, undefined);
		// Names match without regard to case.
		expect(await terminals.read("PWSH 1", 3)).toBe("PS C:\\project> echo two\ntwo\nPS C:\\project>");
		terminals.followCommand(command("c1"));
		terminals.showCommand("c1");
		expect(await terminals.read("npm run dev", 10)).toBe("ready\nbuilding 100%");
		expect(await terminals.read(undefined, 40)).toBe(
			[
				"Terminal tabs of this session:",
				"- pwsh 1: PowerShell, running, opened by the user",
				"- npm run dev: background command, running, read-only, shown in the pane",
			].join("\n"),
		);
		await expect(terminals.read("bash 9", 40)).rejects.toThrow(
			'No terminal tab "bash 9". The tabs are: pwsh 1, npm run dev.',
		);
	});

	it("keeps a tab whose shell exited, with its code, and refuses to run in it", async () => {
		const { terminals, shellOf, states } = service();
		const tab = terminals.open(null, "user");
		await vi.waitFor(() => expect(terminals.output(tab.id)).toBe(PS_PROMPT));
		shellOf(0).exit(3);
		expect(states.at(-1)?.tabs[0]).toMatchObject({ status: { kind: "exited", code: 3 } });
		expect(terminals.output(tab.id)).toContain("[The shell exited with code 3]");
		terminals.write(tab.id, "ls\r");
		terminals.resize(tab.id, 90, 20);
		expect(shellOf(0).written).toEqual([]);
		expect(shellOf(0).size).toEqual({ cols: 0, rows: 0 });
		expect(() => terminals.target("pwsh 1")).toThrow("has exited");
		expect(await terminals.read("pwsh 1", 40)).toContain("[The shell exited with code 3]");
	});

	it("closes a tab, ending its shell, and shows the next one; dispose ends every running shell", async () => {
		const { terminals, shellOf, states } = service();
		terminals.open(null, "user");
		terminals.open(null, "user");
		terminals.open(null, "user");
		terminals.select("t2");
		terminals.close("t2");
		expect(shellOf(1).killed).toBe(true);
		expect(states.at(-1)).toMatchObject({ tabs: [{ id: "t1" }, { id: "t3" }], active: "t3" });
		terminals.close("t3");
		expect(states.at(-1)).toMatchObject({ tabs: [{ id: "t1" }], active: "t1" });
		expect(() => terminals.close("t3")).toThrow("No terminal tab");
		terminals.open(null, "user");
		shellOf(3).exit(0);
		terminals.dispose();
		expect([shellOf(0).killed, shellOf(3).killed]).toEqual([true, false]);
	});

	it("runs a dev server's command in a tab named after it, says how it ended, and stops one with Ctrl C", async () => {
		const { terminals, spawned, shellOf } = service({ prompt: "" });
		const tab = terminals.openCommand("web", "npm run dev", "user");
		expect(tab).toMatchObject({ id: "t1", name: "web", shell: "powershell", openedBy: "user" });
		expect(spawned[0]?.shell).toMatchObject({ file: "pwsh.exe", args: ["-NoLogo", "-Command", "npm run dev"] });
		shellOf(0).emit("VITE ready in 312 ms\r\nError: port 5173 is in use\r\n\r\n");
		const exited = terminals.whenExited("t1");
		shellOf(0).exit(1);
		await expect(exited).resolves.toBe(1);
		await expect(terminals.whenExited("t1")).resolves.toBe(1);
		// The line above the one saying how the shell ended.
		await expect(terminals.lastLines("t1", 5)).resolves.toEqual([
			"VITE ready in 312 ms",
			"Error: port 5173 is in use",
		]);

		const api = terminals.openCommand("api", "node api.js", "diffra");
		vi.useFakeTimers();
		try {
			terminals.stop(api.id);
			expect(shellOf(1).written).toEqual(["\x03"]);
			vi.advanceTimersByTime(2999);
			expect(shellOf(1).killed).toBe(false);
			vi.advanceTimersByTime(1);
			expect(shellOf(1).killed).toBe(true);
		} finally {
			vi.useRealTimers();
		}
		// A tab closed while its command runs tells its waiters with null.
		const docs = terminals.openCommand("docs", "npm run docs", "user");
		const closed = terminals.whenExited(docs.id);
		terminals.close(docs.id);
		await expect(closed).resolves.toBeNull();
	});

	it("clears a shell tab's screen: windows clear theirs, and a window that opens it later starts at the prompt", async () => {
		const { terminals, outputs } = service();
		const tab = terminals.open(null, "user");
		await terminals.run(tab.id, "echo noise", 5000, undefined);
		terminals.clear(tab.id);
		expect(outputs.at(-1)).toEqual({ tabId: "t1", output: { kind: "clear" } });
		expect(terminals.output(tab.id)).toBe(PS_PROMPT);
		expect(await terminals.read("pwsh 1", 40)).toBe(PS_PROMPT.trimEnd());
	});

	it("shows Diffra's tab unless the user has the pane on screen, where it waits with a dot until selected", () => {
		const { terminals, states, watching } = service();
		terminals.target(undefined);
		expect(states.at(-1)).toMatchObject({ active: "t1", unseen: ["t1"] });
		terminals.select("t1");
		terminals.open(null, "user");
		watching.value = true;
		terminals.target(undefined);
		expect(states.at(-1)).toMatchObject({ active: "t2", unseen: ["t3"] });
		// Running in the tab the user looks at needs no dot.
		terminals.target("pwsh 2");
		expect(states.at(-1)).toMatchObject({ active: "t2", unseen: ["t3"] });
		terminals.select("t3");
		expect(states.at(-1)).toMatchObject({ active: "t3", unseen: [] });
		expect(() => terminals.select("t9")).toThrow("No terminal tab");
	});

	it("opens a read-only background command tab only when explicitly requested", () => {
		const { terminals, states } = service();
		terminals.followCommand(command("c1"));
		expect(terminals.state()).toEqual({ tabs: [], active: null, unseen: [] });
		terminals.showCommand("c1");
		const tab = { kind: "command", id: "command:c1", source: { kind: "background", id: "c1" }, name: "npm run dev" };
		expect(states.at(-1)).toEqual({ tabs: [tab], active: "command:c1", unseen: [] });
		expect(() => terminals.target("npm run dev")).toThrow("takes no input");
		// Its end changes its state, not the tabs.
		terminals.followCommand(command("c1", "exited"));
		expect(states.at(-1)?.tabs).toEqual([tab]);
		terminals.close("command:c1");
		terminals.followCommand(command("c1", "exited"));
		expect(states.at(-1)).toEqual({ tabs: [], active: null, unseen: [] });
		terminals.showCommand("c1");
		expect(states.at(-1)).toEqual({ tabs: [tab], active: "command:c1", unseen: [] });
		expect(() => terminals.showCommand("c9")).toThrow("No background command");
		// Another session's commands replace them; the shells stay.
		terminals.open(null, "user");
		terminals.resetCommands([command("c2")]);
		expect(states.at(-1)?.tabs.map((each) => each.id)).toEqual(["t1"]);
		terminals.showCommand("c2");
		expect(states.at(-1)?.tabs.map((each) => each.id)).toEqual(["t1", "command:c2"]);
	});
});
