import { afterEach, describe, expect, it, vi } from "vitest";
import { findShells } from "./terminal-shells.ts";

afterEach(() => {
	vi.unstubAllEnvs();
});

describe("findShells", () => {
	it("runs the user's login shell on macOS, as a login shell", () => {
		vi.stubEnv("SHELL", "/bin/zsh");
		const shells = findShells("darwin", undefined);
		expect(shells).toEqual([
			{ kind: "login", file: "/bin/zsh", args: ["-l"], commandArgs: ["-l", "-c"], name: "zsh", label: "zsh" },
		]);
	});

	it.runIf(process.platform === "win32")("finds Git Bash as the bash tool does, then PowerShell, on Windows", () => {
		const shells = findShells("win32", undefined);
		expect(shells.length).toBeGreaterThan(0);
		for (const shell of shells) {
			expect(shell.args).toEqual(shell.kind === "bash" ? ["--login", "-i"] : ["-NoLogo"]);
			expect(shell.commandArgs).toEqual(shell.kind === "bash" ? ["--login", "-c"] : ["-NoLogo", "-Command"]);
			expect(shell.file).toMatch(/\.exe$/i);
		}
		// Git Bash comes first when it is installed: the session's commands run in it.
		expect(shells[0]?.kind).toBe(shells.some((shell) => shell.kind === "bash") ? "bash" : "powershell");
		// A `shellPath` that does not exist leaves bash out instead of failing.
		expect(findShells("win32", "C:\\nowhere\\bash.exe").map((shell) => shell.kind)).toEqual(
			shells.some((shell) => shell.kind === "powershell") ? ["powershell"] : [],
		);
	});
});
