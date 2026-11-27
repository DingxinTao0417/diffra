import { afterEach, describe, expect, it, vi } from "vitest";
import config, { hasNotarizationCredentials } from "../electron-builder.ts";
import { UPDATE_FEEDS } from "../src/main/updater.ts";

afterEach(() => {
	vi.unstubAllEnvs();
});

describe("the packaging configuration", () => {
	it("writes the metadata of the feeds the app's updater reads", () => {
		expect(config.win?.publish).toEqual({ provider: "generic", url: UPDATE_FEEDS.win32 });
		expect(config.mac?.publish).toEqual({ provider: "generic", url: UPDATE_FEEDS.darwin });
	});

	it("packages the built app without the end-to-end entry, and node-pty and the bundled skills outside the asar without a rebuild", () => {
		for (const platform of [config.win, config.mac]) {
			expect(platform?.files).toEqual(
				expect.arrayContaining([
					"out/main/**",
					"!out/main/test-entry.js",
					// What electron-builder leaves out of node_modules by default and the agent core reads.
					expect.objectContaining({
						from: "node_modules/@diffra-ai/cli",
						filter: expect.arrayContaining(["CHANGELOG.md"]),
					}),
				]),
			);
		}
		// Top-level patterns would go to a matcher of their own: see electron-builder.ts.
		expect(config.files).toBeUndefined();
		expect(config.asarUnpack).toEqual([
			"node_modules/node-pty/**",
			"node_modules/@diffra-ai/cli/dist/extensions/skills/bundled/**",
		]);
		expect(config.npmRebuild).toBe(false);
	});

	it("builds NSIS for x64 unsigned, and the dmg and zip for both Mac architectures, signed and notarized", () => {
		expect(config.win?.target).toEqual([{ target: "nsis", arch: ["x64"] }]);
		expect(config.win?.signExecutable).toBe(false);
		expect(config.mac?.target).toEqual([
			{ target: "dmg", arch: ["arm64", "x64"] },
			{ target: "zip", arch: ["arm64", "x64"] },
		]);
		expect(config.mac).toMatchObject({ hardenedRuntime: true, notarize: true, forceCodeSigning: true });
	});
});

describe("notarization credentials", () => {
	it("are one of the three sets electron-builder reads", () => {
		expect(hasNotarizationCredentials({})).toBe(false);
		expect(hasNotarizationCredentials({ APPLE_API_KEY: "/keys/AuthKey.p8" })).toBe(true);
		expect(hasNotarizationCredentials({ APPLE_ID: "me@example.invalid" })).toBe(true);
		expect(hasNotarizationCredentials({ APPLE_KEYCHAIN_PROFILE: "diffra" })).toBe(true);
	});

	it("stop a Mac build without them before it packs, and never a Windows build", () => {
		const beforePack = config.beforePack;
		if (typeof beforePack !== "function") throw new Error("No beforePack hook.");
		for (const name of ["APPLE_API_KEY", "APPLE_ID", "APPLE_KEYCHAIN_PROFILE"]) vi.stubEnv(name, undefined);
		// The hook reads the platform only.
		const packing = (electronPlatformName: string) => ({ electronPlatformName }) as Parameters<typeof beforePack>[0];
		expect(() => beforePack(packing("darwin"))).toThrow(/Notarization needs APPLE_API_KEY/);
		expect(() => beforePack(packing("win32"))).not.toThrow();
		vi.stubEnv("APPLE_KEYCHAIN_PROFILE", "diffra");
		expect(() => beforePack(packing("darwin"))).not.toThrow();
	});
});
