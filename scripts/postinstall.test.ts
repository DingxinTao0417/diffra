import { chmodSync, mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { fixPrebuildModes } from "./postinstall.ts";

let root = "";

afterEach(() => {
	if (root) rmSync(root, { recursive: true, force: true });
});

describe("fixPrebuildModes", () => {
	it("sets the executable bit on spawn-helper, and leaves it where it already is", () => {
		root = mkdtempSync(join(tmpdir(), "diffra-pty-"));
		const prebuilds = join(root, "prebuilds");
		const arm = join(prebuilds, "darwin-arm64");
		const linux = join(prebuilds, "linux-x64");
		mkdirSync(arm, { recursive: true });
		mkdirSync(linux, { recursive: true });
		const helper = join(arm, "spawn-helper");
		const other = join(linux, "spawn-helper");
		writeFileSync(helper, "#!/bin/sh\n", { mode: 0o644 });
		writeFileSync(other, "#!/bin/sh\n", { mode: 0o755 });
		writeFileSync(join(arm, "pty.node"), "", { mode: 0o644 });
		expect(fixPrebuildModes(prebuilds)).toEqual([helper]);
		expect(statSync(helper).mode & 0o111).not.toBe(0);
		// What already ran needs no change, and the modules keep their mode.
		expect(fixPrebuildModes(prebuilds)).toEqual([]);
		expect(statSync(join(arm, "pty.node")).mode & 0o111).toBe(0);
		// No node_modules, no failure.
		chmodSync(other, 0o644);
		expect(fixPrebuildModes(join(root, "missing"))).toEqual([]);
	});
});
