import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { launchPath, parseLaunch, readLaunchFile } from "./launch-config.ts";

let folder: string;

beforeEach(() => {
	folder = mkdtempSync(join(tmpdir(), "diffra-launch-"));
});

afterEach(() => {
	rmSync(folder, { recursive: true, force: true });
});

describe("launch.json", () => {
	it("lists its servers, with `/` as the page when none is named", () => {
		const read = parseLaunch(
			JSON.stringify({
				servers: [
					{ name: "web", command: "npm run dev", port: 5173, path: "/login" },
					{ name: "docs", command: "npm run docs", port: 4000 },
				],
			}),
		);
		expect(read).toEqual({
			file: { kind: "loaded" },
			servers: [
				{ name: "web", command: "npm run dev", port: 5173, path: "/login" },
				{ name: "docs", command: "npm run docs", port: 4000, path: "/" },
			],
		});
	});

	it("says what is wrong with a file that is not valid, and lists no servers from it", () => {
		const broken = parseLaunch("{ servers: [");
		expect(broken.file.kind).toBe("invalid");
		expect(broken.servers).toEqual([]);
		const port = parseLaunch(JSON.stringify({ servers: [{ name: "web", command: "npm run dev", port: 70_000 }] }));
		expect(port.file).toMatchObject({ kind: "invalid", error: expect.stringContaining("/servers/0/port") });
		const named = parseLaunch(
			JSON.stringify({
				servers: [
					{ name: "web", command: "a", port: 1 },
					{ name: "web", command: "b", port: 2 },
				],
			}),
		);
		expect(named.file).toEqual({ kind: "invalid", error: 'Two servers are named "web".' });
		expect(
			parseLaunch(JSON.stringify({ servers: [{ name: "web", command: "a", port: 1, path: "login" }] })).file.kind,
		).toBe("invalid");
	});

	it("reads a folder's .diffra/launch.json; a folder without one has no servers", async () => {
		await expect(readLaunchFile(folder)).resolves.toEqual({ file: { kind: "missing" }, servers: [] });
		mkdirSync(join(folder, ".diffra"));
		writeFileSync(
			launchPath(folder),
			JSON.stringify({ servers: [{ name: "web", command: "npm run dev", port: 5173 }] }),
		);
		await expect(readLaunchFile(folder)).resolves.toMatchObject({
			file: { kind: "loaded" },
			servers: [{ name: "web" }],
		});
	});
});
