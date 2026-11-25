import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { machineRoot, makeLocalFolder, RemotePaths, remoteSessionDir } from "./remote-paths.ts";

let dir: string;

beforeEach(() => {
	dir = mkdtempSync(join(tmpdir(), "diffra-remote-paths-"));
});

afterEach(() => {
	rmSync(dir, { recursive: true, force: true });
});

describe("RemotePaths", () => {
	const root = resolve("/stand-in/server-1");
	const paths = new RemotePaths(root, "/home/u/project");

	it("mirrors the remote folder below its machine's local root", () => {
		expect(paths.localCwd).toBe(join(root, "home", "u", "project"));
		expect(paths.toRemote(paths.localCwd)).toBe("/home/u/project");
		expect(paths.toRemote(join(paths.localCwd, "src", "a.ts"))).toBe("/home/u/project/src/a.ts");
		expect(paths.toRemote(root)).toBe("/");
	});

	it("refuses a local path outside the machine's root", () => {
		expect(() => paths.toRemote(resolve("/stand-in/server-2/x"))).toThrow(/not a path of this machine/);
	});

	it("gives tools the model's paths relative to the session's folder", () => {
		expect(paths.toolPath("src/a.ts", "/home/u")).toBe("src/a.ts");
		expect(paths.toolPath("./src/../src/a.ts", "/home/u")).toBe("src/a.ts");
		expect(paths.toolPath("@src/a.ts", "/home/u")).toBe("src/a.ts");
		expect(paths.toolPath(".", "/home/u")).toBe(".");
		// An absolute path is the remote one, never a local one of the same name.
		expect(paths.toolPath("/etc/hosts", "/home/u")).toBe("../../../etc/hosts");
		expect(paths.toolPath("/home/u/project/README.md", "/home/u")).toBe("README.md");
		// Paths Git Bash would turn into drive paths on Windows stay remote paths.
		expect(paths.toolPath("/c/Users/x", "/home/u")).toBe("../../../c/Users/x");
		// `~` is the remote home.
		expect(paths.toolPath("~/.bashrc", "/home/u")).toBe("../.bashrc");
		expect(paths.toolPath("~", "/home/u")).toBe("..");
		// A path below `/` never climbs higher than `/`, as on the machine.
		expect(paths.toolPath("../../../../../../etc", "/home/u")).toBe("../../../etc");
		// Spaces the model wrote as no-break spaces are spaces, as the SDK reads them.
		expect(paths.toolPath("my notes.md", "/home/u")).toBe("my notes.md");
		// The SDK's own local path of the mirror stands for its remote path.
		expect(paths.toolPath(join(paths.localCwd, "src", "b.ts"), "/home/u")).toBe("src/b.ts");
	});

	it("resolves what the SDK makes of a tool path back to the remote path", () => {
		for (const [given, remote] of [
			["src/a.ts", "/home/u/project/src/a.ts"],
			["/etc/hosts", "/etc/hosts"],
			["~/.profile", "/home/u/.profile"],
			["/", "/"],
		] as const) {
			const local = resolve(paths.localCwd, paths.toolPath(given, "/home/u"));
			expect(paths.toRemote(local)).toBe(remote);
		}
	});
});

describe("local folders", () => {
	it("makes the stand-in folder of a remote folder, once per machine and folder", () => {
		const machine = machineRoot(join(dir, "remote"), { kind: "ssh", serverId: "s1" });
		expect(machine).toBe(join(dir, "remote", "s1"));
		const local = makeLocalFolder(machine, "/srv/app/", "linux");
		expect(local).toBe(join(dir, "remote", "s1", "srv", "app"));
		expect(existsSync(local)).toBe(true);
		expect(machineRoot(join(dir, "remote"), { kind: "wsl", distro: "Ubuntu" })).toBe(
			join(dir, "remote", "wsl-Ubuntu"),
		);
	});

	it("refuses on Windows a folder whose names Windows cannot hold", () => {
		const machine = join(dir, "remote", "s1");
		expect(() => makeLocalFolder(machine, "/srv/a:b", "win32")).toThrow(/Windows cannot hold/);
		expect(() => makeLocalFolder(machine, "/srv/trailing.", "win32")).toThrow(/Windows cannot hold/);
		expect(() => makeLocalFolder(machine, "/srv/con", "win32")).toThrow(/Windows cannot hold/);
		expect(existsSync(join(machine, "srv"))).toBe(false);
	});

	it("keeps a machine's sessions apart from the CLI's", () => {
		expect(remoteSessionDir(join(dir, "sessions"), { kind: "ssh", serverId: "s1" })).toBe(
			join(dir, "sessions", "remote", "s1"),
		);
	});
});
