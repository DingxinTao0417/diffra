import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	builtInExtensions,
	type ExtensionAPI,
	type InlineExtension,
	type ResourcesDiscoverEvent,
	type ResourcesDiscoverResult,
} from "@diffra-ai/cli";
import { afterEach, describe, expect, it, vi } from "vitest";
import { unpackedPath, withUnpackedSkills } from "./bundled-skills.ts";

afterEach(() => {
	vi.unstubAllEnvs();
});

function skillsExtension(): InlineExtension {
	const found = builtInExtensions.find((extension) => typeof extension !== "function" && extension.name === "skills");
	if (!found) throw new Error("The CLI has no built-in skills extension");
	return found;
}

describe("unpackedPath", () => {
	it("moves a path inside app.asar to the unpacked copy", () => {
		const inside = join("/Applications", "Diffra.app", "Contents", "Resources", "app.asar", "node_modules", "x");
		expect(unpackedPath(inside)).toBe(
			join("/Applications", "Diffra.app", "Contents", "Resources", "app.asar.unpacked", "node_modules", "x"),
		);
	});

	it("leaves other paths alone", () => {
		const path = join("/Users", "me", "node_modules", "@diffra-ai", "cli", "dist");
		expect(unpackedPath(path)).toBe(path);
		expect(unpackedPath(join("/tmp", "app.asar.unpacked", "x"))).toBe(join("/tmp", "app.asar.unpacked", "x"));
	});
});

describe("withUnpackedSkills", () => {
	it("leaves every other extension as it is", () => {
		const others = builtInExtensions.filter((extension) => extension !== skillsExtension());
		for (const extension of others) expect(withUnpackedSkills(extension)).toBe(extension);
	});

	it("gives the session the unpacked copy of the bundled skills when they are in an asar", async () => {
		const asarPackage = join("/Applications", "Diffra.app", "Contents", "Resources", "app.asar", "node_modules");
		vi.stubEnv("DIFFRA_PACKAGE_DIR", join(asarPackage, "@diffra-ai", "cli"));
		const discovered = await discoverSkillPaths(withUnpackedSkills(skillsExtension()));
		expect(discovered).toEqual([
			join(
				"/Applications",
				"Diffra.app",
				"Contents",
				"Resources",
				"app.asar.unpacked",
				"node_modules",
				"@diffra-ai",
				"cli",
				"dist",
				"extensions",
				"skills",
				"bundled",
			),
		]);
	});

	it("keeps the package's own folder outside an asar", async () => {
		const discovered = await discoverSkillPaths(withUnpackedSkills(skillsExtension()));
		expect(discovered).toEqual(await discoverSkillPaths(skillsExtension()));
		expect(discovered?.[0] && existsSync(join(discovered[0], "ui-ux-pro-max", "SKILL.md"))).toBe(true);
	});
});

/** The skill folders an extension's resources_discover handler returns, the way the session asks for them. */
async function discoverSkillPaths(extension: InlineExtension): Promise<string[] | undefined> {
	if (typeof extension === "function") throw new Error("Expected a named extension");
	let handler: ((event: ResourcesDiscoverEvent, ctx: never) => unknown) | undefined;
	// Only the calls the skills extension makes while it loads: it listens and registers its commands.
	const api = {
		on: (event: string, registered: typeof handler) => {
			if (event === "resources_discover") handler = registered;
			return () => {};
		},
		registerCommand: () => {},
	} as unknown as ExtensionAPI;
	await extension.factory(api);
	if (!handler) throw new Error("The extension does not discover resources");
	const result = (await handler(
		{ type: "resources_discover", cwd: tmpdir(), reason: "startup" },
		undefined as never,
	)) as ResourcesDiscoverResult | undefined;
	return result?.skillPaths;
}
