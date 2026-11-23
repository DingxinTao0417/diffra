import { describe, expect, it } from "vitest";
import { type ReleaseServer, releasePlan, releaseServer } from "./release-plan.ts";

// As electron-builder writes them (release/latest.yml, release/latest-mac.yml).
const WIN_METADATA = `version: 0.1.0
files:
  - url: Diffra-Setup-0.1.0.exe
    sha512: c2hhNTEy
    size: 98765432
path: Diffra-Setup-0.1.0.exe
sha512: c2hhNTEy
releaseDate: '2026-11-23T10:00:00.000Z'
`;
const MAC_METADATA = `version: 0.1.0
files:
  - url: Diffra-0.1.0-arm64.zip
    sha512: YQ==
    size: 1
  - url: Diffra-0.1.0-x64.zip
    sha512: Yg==
    size: 2
  - url: Diffra-0.1.0-arm64.dmg
    sha512: Yw==
    size: 3
  - url: Diffra-0.1.0-x64.dmg
    sha512: ZA==
    size: 4
path: Diffra-0.1.0-arm64.zip
sha512: YQ==
releaseDate: '2026-11-23T10:00:00.000Z'
`;

const SERVER: ReleaseServer = {
	host: "update.example.invalid",
	user: "deploy",
	port: "2222",
	key: "C:\\keys\\diffra",
	root: "/var/www/diffra-update",
};

// Every file a test lists exists in release/.
function plan(platform: "win" | "mac", metadata: string, present: string[], version = "0.1.0") {
	return releasePlan({
		platform,
		version,
		metadata,
		exists: (name) => present.includes(name),
		server: SERVER,
		stamp: "20261123100000",
	});
}

const WIN_FILES = ["Diffra-Setup-0.1.0.exe", "Diffra-Setup-0.1.0.exe.blockmap"];

describe("releaseServer", () => {
	it("reads the server from the environment, with the default port, key and folder", () => {
		expect(releaseServer({ DIFFRA_DEPLOY_HOST: "example.invalid", DIFFRA_DEPLOY_USER: "deploy" })).toEqual({
			kind: "ok",
			value: { host: "example.invalid", user: "deploy", port: "22", key: null, root: "/var/www/diffra-update" },
		});
		expect(
			releaseServer({
				DIFFRA_DEPLOY_HOST: "example.invalid",
				DIFFRA_DEPLOY_USER: "deploy",
				DIFFRA_DEPLOY_PORT: "2222",
				DIFFRA_DEPLOY_KEY: "/home/me/.ssh/diffra",
				DIFFRA_UPDATE_DIR: "/srv/updates/",
			}),
		).toEqual({
			kind: "ok",
			value: {
				host: "example.invalid",
				user: "deploy",
				port: "2222",
				key: "/home/me/.ssh/diffra",
				root: "/srv/updates",
			},
		});
	});

	it("refuses to run without the host and the user", () => {
		expect(releaseServer({})).toEqual({
			kind: "refused",
			reason:
				"Set DIFFRA_DEPLOY_HOST and DIFFRA_DEPLOY_USER before releasing (see the header of scripts/release.ts).",
		});
		expect(releaseServer({ DIFFRA_DEPLOY_HOST: "example.invalid", DIFFRA_DEPLOY_USER: "" })).toMatchObject({
			kind: "refused",
			reason: expect.stringMatching(/^Set DIFFRA_DEPLOY_USER before/),
		});
	});

	it("refuses a folder that is not a plain absolute path", () => {
		for (const folder of ["var/www", "/var/www/it's", "/var/www/a b", "/var/www/../etc"]) {
			expect(
				releaseServer({ DIFFRA_DEPLOY_HOST: "h", DIFFRA_DEPLOY_USER: "u", DIFFRA_UPDATE_DIR: folder }).kind,
			).toBe("refused");
		}
	});
});

describe("releasePlan", () => {
	it("uploads the Windows installer and its blockmap, then latest.yml, into a staging folder next to the feed", () => {
		const result = plan("win", WIN_METADATA, WIN_FILES);
		if (result.kind !== "ok") throw new Error(result.reason);
		const staging = "/var/www/diffra-update.staging-win-20261123100000";
		expect(result.value).toMatchObject({
			version: "0.1.0",
			files: [...WIN_FILES, "latest.yml"],
			staging,
			target: "/var/www/diffra-update/win",
		});
		const options = ["-o", "BatchMode=yes", "-o", "IdentitiesOnly=yes", "-i", "C:\\keys\\diffra"];
		const [makeStaging, upload, switchIn] = result.value.commands;
		expect(makeStaging).toEqual({
			program: "ssh",
			args: [...options, "-p", "2222", "deploy@update.example.invalid", `mkdir -p '${staging}'`],
		});
		expect(upload).toEqual({
			program: "scp",
			args: [...options, "-P", "2222", ...WIN_FILES, "latest.yml", `deploy@update.example.invalid:${staging}/`],
		});
		expect(switchIn?.program).toBe("ssh");
		expect(switchIn?.args.slice(0, -1)).toEqual([...options, "-p", "2222", "deploy@update.example.invalid"]);
		expect(switchIn?.args.at(-1)?.split(" && ")).toEqual([
			"set -eu",
			"mkdir -p '/var/www/diffra-update/win'",
			`chmod 644 '${staging}/Diffra-Setup-0.1.0.exe' '${staging}/Diffra-Setup-0.1.0.exe.blockmap' '${staging}/latest.yml'`,
			`mv '${staging}/Diffra-Setup-0.1.0.exe' '/var/www/diffra-update/win/Diffra-Setup-0.1.0.exe'`,
			`mv '${staging}/Diffra-Setup-0.1.0.exe.blockmap' '/var/www/diffra-update/win/Diffra-Setup-0.1.0.exe.blockmap'`,
			`mv '${staging}/latest.yml' '/var/www/diffra-update/win/latest.yml'`,
			`rmdir '${staging}'`,
		]);
	});

	it("moves every macOS zip and dmg with its blockmap before latest-mac.yml", () => {
		const installers = [
			"Diffra-0.1.0-arm64.zip",
			"Diffra-0.1.0-x64.zip",
			"Diffra-0.1.0-arm64.dmg",
			"Diffra-0.1.0-x64.dmg",
		];
		const present = installers.flatMap((name) => [name, `${name}.blockmap`]);
		const result = plan("mac", MAC_METADATA, present);
		if (result.kind !== "ok") throw new Error(result.reason);
		expect(result.value.files).toEqual([...present, "latest-mac.yml"]);
		expect(result.value.target).toBe("/var/www/diffra-update/mac");
		const moves = (result.value.commands[2]?.args.at(-1) ?? "")
			.split(" && ")
			.filter((step) => step.startsWith("mv "));
		expect(moves.at(-1)).toBe(
			"mv '/var/www/diffra-update.staging-mac-20261123100000/latest-mac.yml' '/var/www/diffra-update/mac/latest-mac.yml'",
		);
		expect(moves).toHaveLength(9);
	});

	it("leaves the key to ssh when none is set", () => {
		const result = releasePlan({
			platform: "win",
			version: "0.1.0",
			metadata: WIN_METADATA,
			exists: () => true,
			server: { ...SERVER, key: null },
			stamp: "20261123100000",
		});
		if (result.kind !== "ok") throw new Error(result.reason);
		expect(result.value.commands[1]?.args.slice(0, 4)).toEqual(["-o", "BatchMode=yes", "-P", "2222"]);
	});

	it("refuses metadata of another version than package.json's", () => {
		expect(plan("win", WIN_METADATA, WIN_FILES, "0.1.1")).toEqual({
			kind: "refused",
			reason: "release/latest.yml is for 0.1.0, package.json says 0.1.1: build again.",
		});
		expect(plan("win", "files: []\n", WIN_FILES)).toMatchObject({
			reason: expect.stringMatching(/is for no version/),
		});
	});

	it("refuses when an installer or a blockmap is missing", () => {
		expect(plan("win", WIN_METADATA, ["Diffra-Setup-0.1.0.exe"])).toEqual({
			kind: "refused",
			reason: "Missing in release/: Diffra-Setup-0.1.0.exe.blockmap",
		});
	});

	it("refuses metadata that names no file, or a file that is no plain name", () => {
		expect(plan("win", "version: 0.1.0\n", WIN_FILES)).toEqual({
			kind: "refused",
			reason: "release/latest.yml names no installer.",
		});
		const outside = WIN_METADATA.replace("- url: Diffra-Setup-0.1.0.exe", "- url: ../Diffra-Setup-0.1.0.exe");
		expect(plan("win", outside, [])).toMatchObject({
			kind: "refused",
			reason: expect.stringMatching(/no plain names/),
		});
		const quoted = WIN_METADATA.replace("- url: Diffra-Setup-0.1.0.exe", '- url: "it\'s.exe"');
		expect(plan("win", quoted, [])).toMatchObject({ kind: "refused", reason: expect.stringMatching(/it's\.exe/) });
	});

	it("reads quoted values as electron-builder may write them", () => {
		const quoted = WIN_METADATA.replace("version: 0.1.0", "version: '0.1.0'").replace(
			"- url: Diffra-Setup-0.1.0.exe",
			"- url: 'Diffra-Setup-0.1.0.exe'",
		);
		expect(plan("win", quoted, WIN_FILES).kind).toBe("ok");
	});
});
