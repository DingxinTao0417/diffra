import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { ProjectTrustStore, SettingsManager } from "@diffra-ai/cli";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ProjectTrust } from "./project-trust.ts";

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

describe("ProjectTrust.trusted", () => {
	it("trusts a folder without project resources, and not one with them, when nobody decided", () => {
		const trust = new ProjectTrust(agentDir);
		expect(trust.trusted(plain)).toBe(true);
		expect(trust.trusted(withSettings)).toBe(false);
	});

	it("follows the decision the CLI stored, either way", () => {
		const store = new ProjectTrustStore(agentDir);
		store.set(withSettings, true);
		store.set(plain, false);
		const trust = new ProjectTrust(agentDir);
		expect(trust.trusted(withSettings)).toBe(true);
		expect(trust.trusted(plain)).toBe(false);
	});

	it('trusts a folder with project resources under the user\'s "always" default', () => {
		writeFileSync(join(agentDir, "settings.json"), JSON.stringify({ defaultProjectTrust: "always" }));
		expect(new ProjectTrust(agentDir).trusted(withSettings)).toBe(true);
	});
});

describe("ProjectTrust.prompt and decide", () => {
	it("asks only about folders with project resources and no decision, under the ask default", () => {
		const trust = new ProjectTrust(agentDir);
		expect(trust.prompt(plain)).toBeNull();
		expect(trust.prompt(withSettings)).toEqual({
			folder: withSettings,
			resources: [".diffra/settings.json"],
			parent: expect.any(String),
		});
		writeFileSync(join(agentDir, "settings.json"), JSON.stringify({ defaultProjectTrust: "never" }));
		expect(trust.prompt(withSettings)).toBeNull();
	});

	it("saves trust for the folder or its parent in the CLI's store", () => {
		const trust = new ProjectTrust(agentDir);
		trust.decide(withSettings, "trust-parent");
		expect(new ProjectTrustStore(agentDir).get(withSettings)).toBe(true);
		expect(new ProjectTrustStore(agentDir).get(dirname(withSettings))).toBe(true);
		trust.decide(withSettings, "deny");
		expect(new ProjectTrustStore(agentDir).get(withSettings)).toBe(false);
		expect(trust.prompt(withSettings)).toBeNull();
	});

	it("keeps a this-session answer in memory only", () => {
		const trust = new ProjectTrust(agentDir);
		trust.decide(withSettings, "session");
		expect(trust.trusted(withSettings)).toBe(true);
		expect(trust.prompt(withSettings)).toBeNull();
		expect(new ProjectTrustStore(agentDir).get(withSettings)).toBeNull();
		expect(new ProjectTrust(agentDir).prompt(withSettings)).not.toBeNull();
		trust.decide(withSettings, "deny-session");
		expect(trust.trusted(withSettings)).toBe(false);
	});
});

describe("ProjectTrust.overview, save and setDefault", () => {
	it("shows a folder's state, the default and the saved decisions, which the CLI's store shares", () => {
		const store = new ProjectTrustStore(agentDir);
		store.set(root, true);
		store.set(plain, false);
		const trust = new ProjectTrust(agentDir);
		const overview = trust.overview(withSettings);
		expect(overview.current).toEqual({
			folder: withSettings,
			trusted: true,
			thisRun: false,
			saved: { path: expect.stringContaining("diffra-trust-"), trusted: true, own: false },
			resources: [".diffra/settings.json"],
		});
		expect(overview.defaultTrust).toBe("ask");
		expect(overview.decisions.map(({ trusted }) => trusted)).toEqual([true, false]);
		expect(overview.file).toBe(join(agentDir, "trust.json"));
		expect(overview.error).toBeNull();
		expect(trust.overview(null).current).toBeNull();
	});

	it("saves, flips and removes a folder's own decision in the CLI's store", () => {
		const trust = new ProjectTrust(agentDir);
		trust.save(withSettings, true);
		expect(new ProjectTrustStore(agentDir).get(withSettings)).toBe(true);
		expect(trust.decided(withSettings)).toBe(true);
		expect(trust.overview(withSettings).current?.saved?.own).toBe(true);
		trust.save(withSettings, false);
		expect(trust.trusted(withSettings)).toBe(false);
		trust.save(withSettings, null);
		expect(new ProjectTrustStore(agentDir).get(withSettings)).toBeNull();
		expect(trust.overview(null).decisions).toEqual([]);
	});

	it("replaces this run's answer when a decision is saved", () => {
		const trust = new ProjectTrust(agentDir);
		trust.decide(withSettings, "deny-session");
		expect(trust.overview(withSettings).current?.thisRun).toBe(true);
		trust.save(withSettings, true);
		expect(trust.trusted(withSettings)).toBe(true);
		expect(trust.overview(withSettings).current?.thisRun).toBe(false);
	});

	it("reports a trust store it cannot read instead of listing nothing", () => {
		writeFileSync(join(agentDir, "trust.json"), "[1, 2]");
		expect(new ProjectTrust(agentDir).overview(null).error).toContain("trust.json");
	});

	it("sets the default for folders without a decision in the user's settings", async () => {
		writeFileSync(join(agentDir, "settings.json"), JSON.stringify({ defaultProvider: "faux" }));
		const trust = new ProjectTrust(agentDir);
		await trust.setDefault("always");
		expect(JSON.parse(readFileSync(join(agentDir, "settings.json"), "utf8"))).toEqual({
			defaultProvider: "faux",
			defaultProjectTrust: "always",
		});
		expect(SettingsManager.create(plain, agentDir).getDefaultProjectTrust()).toBe("always");
		expect(trust.trusted(withSettings)).toBe(true);
		expect(trust.overview(null).defaultTrust).toBe("always");
	});
});
