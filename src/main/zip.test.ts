import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { crc32, inflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { writeZip, zipArchive } from "./zip.ts";

// Reads an archive back through its central directory, as an unzip program does.
function unzip(archive: Buffer): Array<{ name: string; text: string; crcMatches: boolean }> {
	const end = archive.length - 22;
	expect(archive.readUInt32LE(end)).toBe(0x06054b50);
	const count = archive.readUInt16LE(end + 10);
	let at = archive.readUInt32LE(end + 16);
	const files = [];
	for (let index = 0; index < count; index += 1) {
		expect(archive.readUInt32LE(at)).toBe(0x02014b50);
		const checksum = archive.readUInt32LE(at + 16);
		const compressed = archive.readUInt32LE(at + 20);
		const nameLength = archive.readUInt16LE(at + 28);
		const offset = archive.readUInt32LE(at + 42);
		const name = archive.subarray(at + 46, at + 46 + nameLength).toString("utf8");
		const local = offset + 30 + archive.readUInt16LE(offset + 26);
		const data = inflateRawSync(archive.subarray(local, local + compressed));
		files.push({ name, text: data.toString("utf8"), crcMatches: crc32(data) === checksum });
		at += 46 + nameLength;
	}
	return files;
}

describe("zipArchive", () => {
	it("holds each file deflated, with its name, size and checksum", () => {
		const entries = [
			{ name: "report.json", text: `${JSON.stringify({ id: "r1", hint: "崩溃了" }, null, 2)}\n` },
			{ name: "session.jsonl", text: '{"type":"session"}\n'.repeat(200) },
			{ name: "empty.md", text: "" },
		];
		expect(unzip(zipArchive(entries, new Date(2026, 10, 23, 8, 30, 12)))).toEqual(
			entries.map(({ name, text }) => ({ name, text, crcMatches: true })),
		);
	});

	it("writes the archive to a file", async () => {
		const dir = mkdtempSync(join(tmpdir(), "diffra-zip-"));
		try {
			const file = join(dir, "report.zip");
			await writeZip(file, [{ name: "a.txt", text: "hello" }]);
			expect(unzip(readFileSync(file))).toEqual([{ name: "a.txt", text: "hello", crcMatches: true }]);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
});
