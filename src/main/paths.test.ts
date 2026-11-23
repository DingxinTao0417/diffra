import { mkdirSync, mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { samePath } from "./paths.ts";

let root: string;

beforeEach(() => {
	root = mkdtempSync(join(tmpdir(), "diffra-paths-"));
	mkdirSync(join(root, "real", "project"), { recursive: true });
	// A junction needs no rights on Windows; elsewhere it is a symbolic link.
	symlinkSync(join(root, "real"), join(root, "link"), "junction");
});

afterEach(() => {
	rmSync(root, { recursive: true, force: true });
});

describe("samePath", () => {
	it("knows a folder through a link, as git and the trust store print it", () => {
		expect(samePath(join(root, "link", "project"))(join(root, "real", "project"))).toBe(true);
		expect(samePath(join(root, "real", "project"))(join(root, "link", "project", "."))).toBe(true);
		expect(samePath(join(root, "real", "project"))(join(root, "real"))).toBe(false);
	});

	it.runIf(process.platform === "win32")("compares without case on Windows", () => {
		expect(samePath(join(root, "real", "project"))(join(root, "real", "PROJECT"))).toBe(true);
	});
});
