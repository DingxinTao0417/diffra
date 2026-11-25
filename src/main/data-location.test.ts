import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { copyData, dataLayout, readDataLocation, writeDataLocation } from "./data-location.ts";

const folder = () => mkdtempSync(join(tmpdir(), "diffra-location-"));

describe("data location", () => {
	it("keeps the agent folder and the app's own folder under the chosen one", () => {
		expect(dataLayout("D:/DiffraData")).toEqual({
			desktop: join("D:/DiffraData", "desktop"),
			agent: join("D:/DiffraData", "agent"),
		});
	});

	it("reads the pointer, and its copy source, from the default app folder", () => {
		const dir = folder();
		expect(readDataLocation(dir)).toBeNull();
		writeDataLocation(dir, { folder: "D:/DiffraData" });
		expect(readDataLocation(dir)).toEqual({ folder: "D:/DiffraData" });
		writeDataLocation(dir, { folder: "D:/DiffraData", source: { agent: "C:/a", desktop: "C:/d" } });
		expect(readDataLocation(dir)).toEqual({
			folder: "D:/DiffraData",
			source: { agent: "C:/a", desktop: "C:/d" },
		});
		writeDataLocation(dir, null);
		expect(readDataLocation(dir)).toBeNull();
		rmSync(dir, { recursive: true, force: true });
	});

	it("ignores a pointer it cannot use", () => {
		const dir = folder();
		writeFileSync(join(dir, "location.json"), "not json");
		expect(readDataLocation(dir)).toBeNull();
		writeFileSync(join(dir, "location.json"), JSON.stringify({ folder: 42 }));
		expect(readDataLocation(dir)).toBeNull();
		writeFileSync(join(dir, "location.json"), JSON.stringify({ folder: "D:/x", source: { agent: 1 } }));
		expect(readDataLocation(dir)).toEqual({ folder: "D:/x" });
		rmSync(dir, { recursive: true, force: true });
	});

	it("copies the data without the browser's caches, keeping files already there", () => {
		const dir = folder();
		const source = { agent: join(dir, "old-agent"), desktop: join(dir, "old-desktop") };
		mkdirSync(join(source.agent, "sessions"), { recursive: true });
		writeFileSync(join(source.agent, "sessions", "one.jsonl"), "session");
		writeFileSync(join(source.agent, "settings.json"), "{}");
		mkdirSync(join(source.desktop, "Cache"), { recursive: true });
		writeFileSync(join(source.desktop, "Cache", "big"), "cache");
		writeFileSync(join(source.desktop, "desktop-state.json"), "{}");
		const target = dataLayout(join(dir, "new"));

		copyData(source, target);

		expect(readFileSync(join(target.agent, "sessions", "one.jsonl"), "utf8")).toBe("session");
		expect(readFileSync(join(target.agent, "settings.json"), "utf8")).toBe("{}");
		expect(readFileSync(join(target.desktop, "desktop-state.json"), "utf8")).toBe("{}");
		expect(() => readFileSync(join(target.desktop, "Cache", "big"))).toThrow();
		// A second copy keeps what the first put there.
		writeFileSync(join(target.agent, "settings.json"), "newer");
		copyData(source, target);
		expect(readFileSync(join(target.agent, "settings.json"), "utf8")).toBe("newer");
		rmSync(dir, { recursive: true, force: true });
	});
});
