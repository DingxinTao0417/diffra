import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { splitCommand } from "../shared/command-line.ts";
import {
	detectEditors,
	EDITOR_TARGET_VARIABLE,
	type EditorLaunch,
	editorLaunch,
	editorShellLine,
	editorSpawn,
	findProgram,
} from "./editor.ts";

// A file whose name a shell would read as more than a path.
const FILE = "/work/my project/a&b $(touch x).ts";

type Gui = Extract<EditorLaunch, { kind: "gui" }>;
type Terminal = Extract<EditorLaunch, { kind: "terminal" }>;

describe("editorLaunch", () => {
	it("splits the editor's command, keeping quoted paths whole", () => {
		expect(splitCommand("code --wait")).toEqual(["code", "--wait"]);
		expect(splitCommand('"C:\\Program Files\\Microsoft VS Code\\bin\\code.cmd" --wait')).toEqual([
			"C:\\Program Files\\Microsoft VS Code\\bin\\code.cmd",
			"--wait",
		]);
		expect(splitCommand("  '/Applications/My Editor/bin/edit'   -w ")).toEqual([
			"/Applications/My Editor/bin/edit",
			"-w",
		]);
		expect(splitCommand("")).toEqual([]);
	});

	it("starts a GUI editor with the file as an argument of its own, and its line where the editor takes one", () => {
		expect(editorLaunch("code --wait", FILE, 19)).toEqual({
			kind: "gui",
			program: "code",
			args: ["--wait", "--goto"],
			target: `${FILE}:19`,
		});
		expect(editorLaunch("code --wait", FILE, null)).toEqual({
			kind: "gui",
			program: "code",
			args: ["--wait"],
			target: FILE,
		});
		expect(editorLaunch("notepad", FILE, 19)).toEqual({ kind: "gui", program: "notepad", args: [], target: FILE });
		expect(editorLaunch("subl -w", FILE, 7)).toMatchObject({ args: ["-w"], target: `${FILE}:7` });
		expect(editorLaunch("idea64.exe", FILE, 7)).toMatchObject({ args: ["--line", "7"], target: FILE });
		expect(editorLaunch('"C:\\Tools\\Notepad++\\notepad++.exe"', FILE, 7)).toMatchObject({
			program: "C:\\Tools\\Notepad++\\notepad++.exe",
			args: ["-n7"],
			target: FILE,
		});
		// emacs draws its own window unless told to stay in the terminal.
		expect(editorLaunch("emacs", FILE, 3)).toMatchObject({ kind: "gui", args: ["+3"], target: FILE });
	});

	it("runs a terminal editor in a Terminal tab, named after it", () => {
		expect(editorLaunch("nano", FILE, 19)).toEqual({
			kind: "terminal",
			name: "nano",
			command: "nano",
			args: ["+19"],
			target: FILE,
		});
		expect(editorLaunch("vim -u NONE", FILE, null)).toEqual({
			kind: "terminal",
			name: "vim",
			command: "vim -u NONE",
			args: [],
			target: FILE,
		});
		expect(editorLaunch("emacsclient -t", FILE, 2)).toMatchObject({ kind: "terminal", args: ["+2"] });
		expect(editorLaunch("hx", FILE, 2)).toMatchObject({ kind: "terminal", args: [], target: `${FILE}:2` });
		expect(() => editorLaunch("   ", FILE, null)).toThrow("No external editor is set.");
	});

	it("never writes the file into the shell's command line: the shell reads it from the environment", () => {
		const nano = editorLaunch("nano", FILE, 19) as Terminal;
		expect(editorShellLine(nano, "bash")).toBe(`nano '+19' "$${EDITOR_TARGET_VARIABLE}"`);
		expect(editorShellLine(nano, "login")).toBe(`nano '+19' "$${EDITOR_TARGET_VARIABLE}"`);
		expect(editorShellLine(nano, "powershell")).toBe(`& nano '+19' $env:${EDITOR_TARGET_VARIABLE}`);
		const quoted = editorLaunch("'/opt/my tools/vim'", FILE, null) as Terminal;
		expect(editorShellLine(quoted, "powershell")).toBe(`& '/opt/my tools/vim' $env:${EDITOR_TARGET_VARIABLE}`);
		for (const shell of ["bash", "powershell"] as const) expect(editorShellLine(nano, shell)).not.toContain("touch");
	});
});

describe("editorSpawn", () => {
	const code = editorLaunch("code --wait", FILE, 19) as Gui;

	it("starts a program directly, the file last", () => {
		expect(editorSpawn("/usr/local/bin/code", code, "darwin", "cmd.exe")).toEqual({
			file: "/usr/local/bin/code",
			args: ["--wait", "--goto", `${FILE}:19`],
			verbatim: false,
			env: {},
		});
		expect(editorSpawn("C:\\Windows\\System32\\notepad.exe", code, "win32", "cmd.exe")).toMatchObject({
			file: "C:\\Windows\\System32\\notepad.exe",
			verbatim: false,
		});
	});

	it("runs a Windows batch file through cmd.exe, which reads the file from the environment inside quotes", () => {
		const resolved = "C:\\Program Files\\Microsoft VS Code\\bin\\code.cmd";
		const how = editorSpawn(resolved, code, "win32", "C:\\Windows\\system32\\cmd.exe");
		expect(how).toEqual({
			file: "C:\\Windows\\system32\\cmd.exe",
			args: ["/d", "/s", "/c", `""${resolved}" --wait --goto "%${EDITOR_TARGET_VARIABLE}%""`],
			verbatim: true,
			env: { [EDITOR_TARGET_VARIABLE]: `${FILE}:19` },
		});
		expect(how.args.join(" ")).not.toContain("touch");
	});
});

describe("findProgram", () => {
	let folder: string;
	beforeEach(() => {
		folder = mkdtempSync(join(tmpdir(), "diffra-editor-"));
		mkdirSync(join(folder, "bin"));
	});
	afterEach(() => rmSync(folder, { recursive: true, force: true }));

	it.runIf(process.platform === "win32")("finds a program on the PATH with the extensions of PATHEXT", () => {
		writeFileSync(join(folder, "bin", "code.cmd"), "@echo off\n");
		const env = { PATH: `C:\\nowhere;${join(folder, "bin")}`, PATHEXT: ".COM;.EXE;.BAT;.CMD" };
		expect(findProgram("code", env, "win32")).toBe(join(folder, "bin", "code.cmd"));
		expect(findProgram(join(folder, "bin", "code"), env, "win32")).toBe(join(folder, "bin", "code.cmd"));
		expect(findProgram("subl", env, "win32")).toBeNull();
	});

	it.runIf(process.platform !== "win32")("finds a program on the PATH", () => {
		writeFileSync(join(folder, "bin", "code"), "#!/bin/sh\n", { mode: 0o755 });
		const env = { PATH: `/nowhere:${join(folder, "bin")}` };
		expect(findProgram("code", env, process.platform)).toBe(join(folder, "bin", "code"));
		expect(findProgram(join(folder, "bin", "code"), env, process.platform)).toBe(join(folder, "bin", "code"));
		expect(findProgram("subl", env, process.platform)).toBeNull();
	});
});

describe("detecting editors", () => {
	// No PATH and a made-up /Applications: what each case has installed is the stub's answer, on any machine.
	const env = { PATH: "", PATHEXT: ".EXE;.CMD" } as NodeJS.ProcessEnv;
	const installed =
		(...paths: string[]) =>
		(path: string) =>
			paths.includes(path);
	const VSCODE = "/Applications/Visual Studio Code.app/Contents/Resources/app/bin/code";

	it("puts VS Code first, then the editors built like it, then the last one a machine always has", () => {
		const found = detectEditors("darwin", env, installed(VSCODE));
		expect(found).toEqual([
			{ command: `"${VSCODE}"`, name: "Visual Studio Code", terminal: false },
			{ command: "nano", name: "nano", terminal: true },
		]);
		const both = detectEditors(
			"darwin",
			env,
			installed(VSCODE, "/Applications/Cursor.app/Contents/Resources/app/bin/cursor"),
		);
		expect(both.map((editor) => editor.name)).toEqual(["Visual Studio Code", "Cursor", "nano"]);
	});

	it("takes $VISUAL and $EDITOR after the GUI editors, and Notepad on Windows", () => {
		const found = detectEditors(
			"darwin",
			{ ...env, PATH: "/bin", VISUAL: "emacs", EDITOR: "vi" },
			installed("/bin/emacs", "/bin/vi"),
		);
		expect(found.map((editor) => editor.command)).toEqual(["emacs", "vi", "nano"]);
		expect(found[1]).toMatchObject({ terminal: true });
		expect(detectEditors("win32", env, installed())).toEqual([
			{ command: "notepad", name: "notepad", terminal: false },
		]);
		// A command that is not installed is left out.
		expect(detectEditors("darwin", { ...env, EDITOR: "not-there" }, installed()).map((each) => each.command)).toEqual(
			["nano"],
		);
	});

	it("finds VS Code in a Windows Programs folder, under the variables of its path", () => {
		const program = "C:\\Users\\someone\\AppData\\Local\\Programs\\Microsoft VS Code\\bin\\code.cmd";
		const found = detectEditors(
			"win32",
			{ ...env, LOCALAPPDATA: "C:\\Users\\someone\\AppData\\Local" },
			installed(program),
		);
		expect(found[0]).toEqual({ command: `"${program}"`, name: "Visual Studio Code", terminal: false });
	});
});
