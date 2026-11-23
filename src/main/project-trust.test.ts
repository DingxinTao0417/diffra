import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ProjectTrustStore } from "@diffra-ai/cli";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { projectTrusted } from "./project-trust.ts";

let root: string;
let agentDir: string;
let plain: string;
let withSettings: string;

beforeEach(() => {
	root = mkdtempSync(join(tmpdir(), "diffra-trust-"));
	agentDir = join(root, "agent");
	plain = join(root, "plain");
	withSettings = join(root, "with-settings");
	mkdirSync(agentDir);
	mkdirSync(plain);
	mkdirSync(join(withSettings, ".diffra"), { recursive: true });
	writeFileSync(join(withSettings, ".diffra", "settings.json"), "{}");
});

afterEach(() => {
	rmSync(root, { recursive: true, force: true });
});

describe("projectTrusted", () => {
	it("trusts a folder without project resources, and not one with them, when the CLI never decided", () => {
		expect(projectTrusted(plain, agentDir)).toBe(true);
		expect(projectTrusted(withSettings, agentDir)).toBe(false);
	});

	it("follows the decision the CLI stored, either way", () => {
		const store = new ProjectTrustStore(agentDir);
		store.set(withSettings, true);
		store.set(plain, false);
		expect(projectTrusted(withSettings, agentDir)).toBe(true);
		expect(projectTrusted(plain, agentDir)).toBe(false);
	});

	it('trusts a folder with project resources under the user\'s "always" default', () => {
		writeFileSync(join(agentDir, "settings.json"), JSON.stringify({ defaultProjectTrust: "always" }));
		expect(projectTrusted(withSettings, agentDir)).toBe(true);
	});
});
