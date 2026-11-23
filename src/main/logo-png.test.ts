import { crc32, inflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { logoPng } from "./logo-png.ts";

// The chunks of a PNG, with their checksums checked, and its pixels as RGBA rows.
function decode(png: Buffer): { width: number; height: number; pixel: (x: number, y: number) => number[] } {
	expect([...png.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
	const chunks = new Map<string, Buffer>();
	for (let at = 8; at < png.length; ) {
		const length = png.readUInt32BE(at);
		const type = png.subarray(at + 4, at + 8).toString("ascii");
		const data = png.subarray(at + 8, at + 8 + length);
		expect(png.readUInt32BE(at + 8 + length)).toBe(crc32(png.subarray(at + 4, at + 8 + length)));
		chunks.set(type, data);
		at += 12 + length;
	}
	const header = chunks.get("IHDR");
	const data = chunks.get("IDAT");
	if (!header || !data || !chunks.has("IEND")) throw new Error("A chunk is missing.");
	const width = header.readUInt32BE(0);
	const height = header.readUInt32BE(4);
	expect([...header.subarray(8)]).toEqual([8, 6, 0, 0, 0]);
	const raw = inflateSync(data);
	return {
		width,
		height,
		pixel: (x, y) => [...raw.subarray(y * (width * 4 + 1) + 1 + x * 4, y * (width * 4 + 1) + 5 + x * 4)],
	};
}

describe("logoPng", () => {
	it("draws the logo's rounded square: clear corners, an opaque middle in the gradient", () => {
		const image = decode(logoPng(32, false));
		expect([image.width, image.height]).toEqual([32, 32]);
		expect(image.pixel(0, 0)[3]).toBe(0);
		expect(image.pixel(31, 31)[3]).toBe(0);
		expect(image.pixel(16, 16)[3]).toBe(255);
		// Cyan at the top left, pink at the bottom right.
		const [r1, , b1] = image.pixel(4, 4);
		const [r2, , b2] = image.pixel(27, 27);
		expect(b1).toBeGreaterThan(r1 ?? 0);
		expect(r2).toBeGreaterThan(b2 ?? 0);
	});

	it("draws a black template image for the macOS menu bar", () => {
		const image = decode(logoPng(16, true));
		expect(image.pixel(8, 8)).toEqual([0, 0, 0, 255]);
		expect(image.pixel(0, 0)[3]).toBe(0);
	});
});
