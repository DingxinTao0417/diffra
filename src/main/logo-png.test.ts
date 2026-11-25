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
	it("draws each picture at the size asked as a valid PNG", () => {
		for (const image of ["symbol", "small", "template", "macos"] as const) {
			for (const size of [16, 32, 256]) {
				const { width, height } = decode(logoPng(size, image));
				expect([image, width, height]).toEqual([image, size, size]);
			}
		}
	});

	it("leaves the canvas clear around the symbol and in the slit under the fold", () => {
		const image = decode(logoPng(256, "symbol"));
		for (const [x, y] of [
			[0, 0],
			[255, 255],
			[20, 128],
			[60, 226],
		] as const) {
			expect(image.pixel(x, y)[3]).toBe(0);
		}
	});

	it("fills the face with its gradient's colour at the point and the fold with its dark one", () => {
		const image = decode(logoPng(256, "symbol"));
		// 17% along the face's gradient from (44, 24) to (212, 232): between pink #FF6FB5 and violet #A78BFA at 38%.
		expectColor(image.pixel(100, 36), [216, 123, 211, 255]);
		// 34% along the fold's gradient from (137, 82) to (84, 192): between #14104F and #2A2490 at 60%.
		expectColor(image.pixel(130, 125), [33, 27, 116, 255]);
	});

	it("anti-aliases the edges", () => {
		const image = decode(logoPng(100, "symbol"));
		// The D's straight side is at x 17.19 (44 of 256): pixel 17 is mostly covered.
		const edge = image.pixel(17, 50)[3] ?? 0;
		expect(edge).toBeGreaterThan(180);
		expect(edge).toBeLessThan(230);
		expect(image.pixel(16, 50)[3]).toBe(0);
		expect(image.pixel(18, 50)[3]).toBe(255);
	});

	it("draws the small version 1.1 times as large about the centre", () => {
		// Left of the symbol's side (x 44), inside the small version's (x 35.6).
		expect(decode(logoPng(256, "symbol")).pixel(40, 128)[3]).toBe(0);
		expect(decode(logoPng(256, "small")).pixel(40, 128)[3]).toBe(255);
	});

	it("draws the template for the macOS menu bar in black on transparent, the fold and the slit cut out", () => {
		const image = decode(logoPng(32, "template"));
		for (let y = 0; y < 32; y += 1) {
			for (let x = 0; x < 32; x += 1) expect(image.pixel(x, y).slice(0, 3)).toEqual([0, 0, 0]);
		}
		expect(image.pixel(12, 3)[3]).toBe(255);
		expect(image.pixel(0, 0)[3]).toBe(0);
		// The fold's point, cut out of the one-colour D.
		expect(image.pixel(16, 15)[3]).toBe(0);
	});

	it("draws the macOS app icon: the symbol on the ink tile with clear rounded corners", () => {
		const image = decode(logoPng(256, "macos"));
		expect(image.pixel(0, 0)[3]).toBe(0);
		expect(image.pixel(26, 26)[3]).toBe(0);
		expectColor(image.pixel(30, 128), [0x0e, 0x0f, 0x13, 255]);
		expectColor(image.pixel(110, 71), [216, 123, 211, 255]);
	});
});

// Each channel within 2 of the expected value.
function expectColor(actual: number[], expected: number[]): void {
	expected.forEach((value, channel) => {
		expect(Math.abs((actual[channel] ?? 0) - value), `${actual} for ${expected}`).toBeLessThanOrEqual(2);
	});
}
