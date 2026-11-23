// The tool check with fake programs: which copy of ripgrep and fd counts, what is missing and whether the agent
// would download it, and the optional tools.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { checkTools, type Probe } from "./tool-check.ts";
import type { ToolRunner } from "./tool-runner.ts";

let agentDir: string;

beforeEach(() => {
	agentDir = mkdtempSync(join(tmpdir(), "diffra-tools-"));
});

afterEach(() => {
	rmSync(agentDir, { recursive: true, force: true });
});

// Programs that print a version, by the name or path they are started with; any other is not installed.
function probeOf(versions: Record<string, string>): Probe {
	return async (program) => {
		const version = versions[program];
		return version === undefined ? { kind: "missing" } : { kind: "ran", output: `${version}\nmore lines\n` };
	};
}

const ghMissing: ToolRunner = async () => ({ kind: "missing" });

describe("checkTools", () => {
	it("prefers the agent's own ripgrep and fd, then PATH, and lists the optional tools", async () => {
		const bin = join(agentDir, "bin");
		mkdirSync(bin);
		const rg = join(bin, process.platform === "win32" ? "rg.exe" : "rg");
		writeFileSync(rg, "");
		const tools = await checkTools({
			agentDir,
			shellPath: undefined,
			offline: false,
			runTool: async () => ({ kind: "ok", stdout: "gh version 2.83.0 (2026-11-01)\n", stderr: "" }),
			probe: probeOf({
				[rg]: "ripgrep 15.2.0",
				rg: "ripgrep 14.0.0",
				fdfind: "fdfind 9.0.0",
				git: "git version 2.47.1",
				pdftotext: "pdftotext version 24.02.0",
			}),
		});
		expect(tools.map(({ tool }) => tool)).toEqual(["shell", "git", "ripgrep", "fd", "pdftotext", "gh"]);
		expect(tools.find(({ tool }) => tool === "ripgrep")?.state).toEqual({
			kind: "found",
			detail: "ripgrep 15.2.0",
			managed: true,
		});
		// Debian names fd `fdfind`, as the SDK's tool manager knows.
		expect(tools.find(({ tool }) => tool === "fd")?.state).toEqual({
			kind: "found",
			detail: "fdfind 9.0.0",
			managed: false,
		});
		expect(tools.find(({ tool }) => tool === "git")).toMatchObject({
			optional: false,
			state: { kind: "found", detail: "git version 2.47.1" },
		});
		expect(tools.find(({ tool }) => tool === "pdftotext")).toMatchObject({
			optional: true,
			state: { kind: "found" },
		});
		expect(tools.find(({ tool }) => tool === "gh")).toMatchObject({
			optional: true,
			state: { kind: "found", detail: "gh version 2.83.0 (2026-11-01)" },
		});
	});

	it("says what is missing, and that the agent downloads ripgrep and fd unless offline", async () => {
		const missing = async (offline: boolean) =>
			checkTools({ agentDir, shellPath: undefined, offline, runTool: ghMissing, probe: probeOf({}) });
		const online = await missing(false);
		expect(online.find(({ tool }) => tool === "ripgrep")?.state).toEqual({ kind: "missing", downloads: true });
		expect(online.find(({ tool }) => tool === "git")?.state).toEqual({ kind: "missing", downloads: false });
		expect(online.find(({ tool }) => tool === "gh")?.state).toEqual({ kind: "missing", downloads: false });
		const offline = await missing(true);
		expect(offline.find(({ tool }) => tool === "fd")?.state).toEqual({ kind: "missing", downloads: false });
	});
});
