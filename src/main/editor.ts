// Open in editor: the external editor's command (the SDK's `getExternalEditorCommand`: the `externalEditor`
// setting, then $VISUAL, $EDITOR, then Notepad on Windows and nano elsewhere) split into its program and arguments,
// with the file, and its line where the editor takes one, as arguments of their own. A GUI editor starts as a
// process of its own, without a shell. A terminal editor (nano, vim and the like) runs in a Terminal tab of the
// session, whose shell reads the file's path from an environment variable, so a path is never written into a
// command line a shell parses; on Windows a GUI editor that is a batch file (VS Code's `code.cmd`) can only run
// through cmd.exe, and gets the path the same way. Source files never open with the system's default app: a `.js`
// file would run in Windows Script Host.
import { spawn } from "node:child_process";
import { statSync } from "node:fs";
import { posix, win32 } from "node:path";
import { splitCommand } from "../shared/command-line.ts";
import type { EditorCandidate } from "../shared/editors.ts";
import type { ShellKind } from "../shared/terminals.ts";

/** What Open in editor starts. */
export type EditorLaunch =
	/** A program of its own, run with `args` (the editor's own, then its line option) and then `target`. */
	| { kind: "gui"; program: string; args: string[]; target: string }
	/** A terminal editor in a Terminal tab named `name`: the setting's command, its line option, then `target`. */
	| { kind: "terminal"; name: string; command: string; args: string[]; target: string };

/** The environment variable a terminal editor's shell, or cmd.exe, reads the file (the launch's target) from. */
export const EDITOR_TARGET_VARIABLE = "DIFFRA_EDITOR_TARGET";

/** What the editor's command starts for `file` (an absolute path), at `line` when the editor takes one. */
export function editorLaunch(command: string, file: string, line: number | null): EditorLaunch {
	const [program, ...own] = splitCommand(command);
	if (!program) throw new Error("No external editor is set.");
	const name = programName(program);
	const placed = line === null ? { args: [], target: file } : lineOption(name, file, line);
	if (runsInTerminal(name, own)) return { kind: "terminal", name, command: command.trim(), ...placed };
	return { kind: "gui", program, args: [...own, ...placed.args], target: placed.target };
}

/**
 * The line a terminal editor's shell runs: the setting's command as the user typed it, the line option, and the file
 * from the environment variable, quoted for the shell. PowerShell runs the command with `&`, so a quoted path works.
 */
export function editorShellLine(launch: Extract<EditorLaunch, { kind: "terminal" }>, shell: ShellKind): string {
	if (shell === "powershell") {
		const args = launch.args.map((arg) => `'${arg.replaceAll("'", "''")}'`);
		return ["&", launch.command, ...args, `$env:${EDITOR_TARGET_VARIABLE}`].join(" ");
	}
	const args = launch.args.map((arg) => `'${arg.replaceAll("'", `'\\''`)}'`);
	return [launch.command, ...args, `"$${EDITOR_TARGET_VARIABLE}"`].join(" ");
}

/** How a GUI editor's process starts: its program and arguments, raw for cmd.exe, and what its environment adds. */
export interface EditorSpawn {
	file: string;
	args: string[];
	/** cmd.exe gets its command line as written, not quoted again by Node. */
	verbatim: boolean;
	env: Record<string, string>;
}

/**
 * How to start a GUI editor whose program resolved to `resolved`: the program itself with the target as its last
 * argument, or on Windows a batch file through cmd.exe, which reads the target from the environment inside quotes.
 */
export function editorSpawn(
	resolved: string,
	launch: Extract<EditorLaunch, { kind: "gui" }>,
	platform: NodeJS.Platform,
	comspec: string,
): EditorSpawn {
	if (platform !== "win32" || !/\.(cmd|bat)$/i.test(resolved)) {
		return { file: resolved, args: [...launch.args, launch.target], verbatim: false, env: {} };
	}
	// `/s` strips the outer quotes; inside them cmd sees the batch file, the editor's own arguments and the target.
	// A Windows path cannot hold a quote, so the expanded target stays one quoted argument whatever else it holds.
	const line = [cmdWord(resolved), ...launch.args.map(cmdWord), `"%${EDITOR_TARGET_VARIABLE}%"`].join(" ");
	return {
		file: comspec,
		args: ["/d", "/s", "/c", `"${line}"`],
		verbatim: true,
		env: { [EDITOR_TARGET_VARIABLE]: launch.target },
	};
}

/** The program a command names, found on the PATH (with PATHEXT on Windows); null when there is none. */
export function findProgram(
	program: string,
	env: NodeJS.ProcessEnv,
	platform: NodeJS.Platform,
	exists: (path: string) => boolean = isFile,
): string | null {
	const windows = platform === "win32";
	const path = windows ? win32 : posix;
	const extensions = windows ? (env.PATHEXT ?? ".COM;.EXE;.BAT;.CMD").split(";").filter(Boolean) : [];
	const candidates = (base: string) =>
		windows && path.extname(base) === "" ? extensions.map((extension) => base + extension.toLowerCase()) : [base];
	if (path.isAbsolute(program) || program.includes("/") || (windows && program.includes("\\"))) {
		return candidates(program).find(exists) ?? null;
	}
	for (const folder of (env.PATH ?? "").split(windows ? ";" : ":")) {
		if (folder === "") continue;
		const found = candidates(path.join(folder, program)).find(exists);
		if (found) return found;
	}
	return null;
}

/** Starts a GUI editor as a process of its own, detached from the app; throws when it cannot be found or started. */
export async function startEditor(launch: Extract<EditorLaunch, { kind: "gui" }>, cwd: string): Promise<void> {
	const resolved = findProgram(launch.program, process.env, process.platform);
	if (!resolved) throw new Error(`The external editor "${launch.program}" was not found.`);
	const how = editorSpawn(resolved, launch, process.platform, process.env.ComSpec ?? "cmd.exe");
	await new Promise<void>((resolve, reject) => {
		const child = spawn(how.file, how.args, {
			cwd,
			env: { ...process.env, ...how.env },
			detached: true,
			stdio: "ignore",
			windowsVerbatimArguments: how.verbatim,
			// Only cmd.exe's console hides; a GUI editor started hidden would never show its window.
			windowsHide: how.verbatim,
		});
		child.once("error", (error) => reject(new Error(`The external editor could not start: ${error.message}`)));
		child.once("spawn", () => {
			child.unref();
			resolve();
		});
	});
}

// The editors looked for, best first: VS Code, then the editors built like it, then the other GUI ones. `paths` are
// where an install puts the command when it is not on the PATH (a Mac app's own, or Windows' Programs folder).
interface EditorFamily {
	name: string;
	/** The names the command goes by on the PATH. */
	commands: string[];
	mac?: string[];
	win?: string[];
}

const FAMILIES: EditorFamily[] = [
	{
		name: "Visual Studio Code",
		commands: ["code"],
		mac: ["/Applications/Visual Studio Code.app/Contents/Resources/app/bin/code"],
		win: ["%LOCALAPPDATA%\\Programs\\Microsoft VS Code\\bin\\code.cmd"],
	},
	{
		name: "Visual Studio Code Insiders",
		commands: ["code-insiders"],
		mac: ["/Applications/Visual Studio Code - Insiders.app/Contents/Resources/app/bin/code-insiders"],
		win: ["%LOCALAPPDATA%\\Programs\\Microsoft VS Code Insiders\\bin\\code-insiders.cmd"],
	},
	{
		name: "Cursor",
		commands: ["cursor"],
		mac: ["/Applications/Cursor.app/Contents/Resources/app/bin/cursor"],
		win: ["%LOCALAPPDATA%\\Programs\\cursor\\resources\\app\\bin\\cursor.cmd"],
	},
	{
		name: "Windsurf",
		commands: ["windsurf"],
		mac: ["/Applications/Windsurf.app/Contents/Resources/app/bin/windsurf"],
		win: ["%LOCALAPPDATA%\\Programs\\Windsurf\\bin\\windsurf.cmd"],
	},
	{
		name: "VSCodium",
		commands: ["codium"],
		mac: ["/Applications/VSCodium.app/Contents/Resources/app/bin/codium"],
	},
	{
		name: "Zed",
		commands: ["zed"],
		mac: ["/Applications/Zed.app/Contents/MacOS/zed"],
	},
	{
		name: "Sublime Text",
		commands: ["subl", "sublime_text"],
		mac: ["/Applications/Sublime Text.app/Contents/SharedSupport/bin/subl"],
	},
	{
		name: "IntelliJ IDEA",
		commands: ["idea", "idea64"],
		mac: ["/Applications/IntelliJ IDEA.app/Contents/MacOS/idea"],
	},
	{
		name: "WebStorm",
		commands: ["webstorm", "webstorm64"],
		mac: ["/Applications/WebStorm.app/Contents/MacOS/webstorm"],
	},
	{ name: "PyCharm", commands: ["pycharm", "pycharm64"], mac: ["/Applications/PyCharm.app/Contents/MacOS/pycharm"] },
	{ name: "GoLand", commands: ["goland", "goland64"], mac: ["/Applications/GoLand.app/Contents/MacOS/goland"] },
	{ name: "Notepad++", commands: ["notepad++"], win: ["%ProgramFiles%\\Notepad++\\notepad++.exe"] },
];

/** The editors this machine has, best first: VS Code and the editors built like it, the other GUI ones, $VISUAL and
 * $EDITOR, and Notepad (nano on macOS) last, so Open in editor always has one. */
export function detectEditors(
	platform: NodeJS.Platform,
	env: NodeJS.ProcessEnv,
	exists: (path: string) => boolean = isFile,
): EditorCandidate[] {
	const windows = platform === "win32";
	const found: EditorCandidate[] = [];
	const seen = new Set<string>();
	const add = (command: string) => {
		const name = programName(splitCommand(command)[0] ?? command);
		if (name === "" || seen.has(name)) return;
		seen.add(name);
		const family = FAMILIES.find((each) => each.commands.some((known) => programName(known) === name));
		found.push({
			command,
			name: family?.name ?? name,
			terminal: runsInTerminal(name, splitCommand(command).slice(1)),
		});
	};
	for (const family of FAMILIES) {
		const paths = (windows ? family.win : platform === "darwin" ? family.mac : undefined) ?? [];
		const installed = paths.map((path) => expandPath(path, env)).find((path) => exists(path));
		if (installed) {
			add(`"${installed}"`);
			continue;
		}
		const onPath = family.commands.find((command) => findProgram(command, env, platform, exists) !== null);
		if (onPath) add(onPath);
	}
	for (const editor of [env.VISUAL, env.EDITOR]) {
		const program = editor?.trim().split(/\s+/)[0];
		if (program && findProgram(program, env, platform, exists) !== null) add(editor?.trim() ?? "");
	}
	add(windows ? "notepad" : "nano");
	return found;
}

// A path with %VARIABLES% filled in, as Windows installers name their folders.
function expandPath(path: string, env: NodeJS.ProcessEnv): string {
	return path.replace(/%([^%]+)%/g, (whole, name: string) => env[name] ?? whole);
}

// The program's name without its folder and Windows extension, lowercase: "code", "nvim", "notepad++".
function programName(program: string): string {
	return win32
		.basename(program)
		.replace(/\.(exe|cmd|bat|com)$/i, "")
		.toLowerCase();
}

// Editors that draw in a terminal; emacs and emacsclient only when told to (-nw, -t).
const TERMINAL_EDITORS = new Set([
	"vim",
	"vi",
	"nvim",
	"nano",
	"pico",
	"micro",
	"hx",
	"helix",
	"kak",
	"ne",
	"joe",
	"mg",
]);
const EMACS_TERMINAL_FLAGS = new Set(["-nw", "-t", "--tty", "--no-window-system"]);

function runsInTerminal(name: string, args: string[]): boolean {
	if (TERMINAL_EDITORS.has(name)) return true;
	return (name === "emacs" || name === "emacsclient") && args.some((arg) => EMACS_TERMINAL_FLAGS.has(arg));
}

// How each editor family takes a line; editors not listed open the file at its top.
const GOTO = new Set(["code", "code-insiders", "codium", "vscodium", "cursor", "windsurf"]);
const COLON = new Set(["subl", "sublime_text", "zed", "hx", "helix"]);
const LINE_FLAG = new Set([
	"idea",
	"idea64",
	"webstorm",
	"webstorm64",
	"pycharm",
	"pycharm64",
	"goland",
	"goland64",
	"rider",
	"rider64",
	"clion",
	"clion64",
	"phpstorm",
	"phpstorm64",
	"rubymine",
	"rubymine64",
	"studio",
	"studio64",
]);
const SHORT_LINE_FLAG = new Set(["mate", "kate"]);
const PLUS = new Set([
	"vim",
	"vi",
	"nvim",
	"gvim",
	"mvim",
	"nano",
	"pico",
	"emacs",
	"emacsclient",
	"micro",
	"kak",
	"gedit",
	"ne",
	"joe",
	"mg",
]);

function lineOption(name: string, file: string, line: number): { args: string[]; target: string } {
	if (GOTO.has(name)) return { args: ["--goto"], target: `${file}:${line}` };
	if (COLON.has(name)) return { args: [], target: `${file}:${line}` };
	if (LINE_FLAG.has(name)) return { args: ["--line", String(line)], target: file };
	if (SHORT_LINE_FLAG.has(name)) return { args: ["-l", String(line)], target: file };
	if (name === "notepad++") return { args: [`-n${line}`], target: file };
	if (PLUS.has(name)) return { args: [`+${line}`], target: file };
	return { args: [], target: file };
}

// A word of cmd.exe's command line from the user's own setting or a line option, quoted when it holds a space.
function cmdWord(word: string): string {
	return /[\s&|<>^()]/.test(word) ? `"${word}"` : word;
}

function isFile(path: string): boolean {
	try {
		return statSync(path).isFile();
	} catch {
		return false;
	}
}
