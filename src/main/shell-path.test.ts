// The macOS login shell's PATH: parsing what the shell printed and merging it with the inherited PATH. The shell
// itself only runs on a Mac; these tests give a fake runner its output.
import { describe, expect, it, vi } from "vitest";
import { loginShellPath, mergePath, parseShellPath } from "./shell-path.ts";

const MARK = "__DIFFRA_PATH__";

describe("parseShellPath", () => {
	it("reads the PATH between the marks, whatever the profile printed around it", () => {
		const output = `Last login: Sun Nov 22\n\u001b[32mwelcome\u001b[0m\n${MARK}/opt/homebrew/bin:/usr/bin:/bin\n${MARK}motd`;
		expect(parseShellPath(output)).toBe("/opt/homebrew/bin:/usr/bin:/bin");
	});

	it("finds nothing without both marks or with an empty PATH", () => {
		expect(parseShellPath("/usr/bin:/bin")).toBeNull();
		expect(parseShellPath(`${MARK}/usr/bin`)).toBeNull();
		expect(parseShellPath(`${MARK}\n${MARK}`)).toBeNull();
	});
});

describe("mergePath", () => {
	it("puts the login shell's folders first and keeps the inherited ones it lacks, each once", () => {
		expect(
			mergePath("/opt/homebrew/bin:/usr/bin:/bin", "/usr/bin:/bin:/usr/sbin:/sbin:/Applications/Tool.app/bin"),
		).toBe("/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin:/Applications/Tool.app/bin");
	});

	it("leaves out empty folders", () => {
		expect(mergePath("/a::/b:", ":/c")).toBe("/a:/b:/c");
	});
});

describe("loginShellPath", () => {
	it("asks the shell once, interactive and login, with the time limit, and merges what it printed", async () => {
		const run = vi.fn(async () => `${MARK}/opt/homebrew/bin:/usr/bin\n${MARK}`);
		expect(await loginShellPath("/bin/zsh", "/usr/bin:/bin", 3000, run)).toBe("/opt/homebrew/bin:/usr/bin:/bin");
		expect(run).toHaveBeenCalledTimes(1);
		expect(run).toHaveBeenCalledWith("/bin/zsh", expect.stringContaining("printenv PATH"), 3000);
	});

	it("keeps the inherited PATH when the shell fails, runs too long or prints no PATH", async () => {
		const inherited = "/usr/bin:/bin:/usr/sbin:/sbin";
		expect(
			await loginShellPath("/bin/zsh", inherited, 3000, async () => Promise.reject(new Error("timed out"))),
		).toBe(inherited);
		expect(await loginShellPath("/bin/zsh", inherited, 3000, async () => "no marks here")).toBe(inherited);
	});
});
