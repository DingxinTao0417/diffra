import { describe, expect, it } from "vitest";
import { logoPng } from "../src/main/logo-png.ts";
import { ICNS_TYPES, icnsFile, icoFile } from "./icon-files.ts";

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

// The width a PNG's header gives.
const pngWidth = (png: Buffer) => png.readUInt32BE(16);

describe("icoFile", () => {
	it("lists each image with its size and points at its PNG", () => {
		const images = [16, 48, 256].map((size) => ({ size, png: logoPng(size, "symbol") }));
		const file = icoFile(images);
		expect([file.readUInt16LE(0), file.readUInt16LE(2), file.readUInt16LE(4)]).toEqual([0, 1, 3]);
		images.forEach(({ size, png }, index) => {
			const entry = file.subarray(6 + index * 16, 22 + index * 16);
			// One byte per side, 0 for 256; one plane of 32 bits.
			expect([entry.readUInt8(0), entry.readUInt8(1)]).toEqual([size % 256, size % 256]);
			expect([entry.readUInt16LE(4), entry.readUInt16LE(6)]).toEqual([1, 32]);
			const length = entry.readUInt32LE(8);
			const offset = entry.readUInt32LE(12);
			expect(file.subarray(offset, offset + length).equals(png)).toBe(true);
		});
		expect(file.length).toBe(6 + 3 * 16 + images.reduce((total, { png }) => total + png.length, 0));
	});
});

describe("icnsFile", () => {
	it("holds every type with a PNG of its size, and its length covers the file", () => {
		const file = icnsFile((size) => logoPng(size, "macos"));
		expect(file.subarray(0, 4).toString("ascii")).toBe("icns");
		expect(file.readUInt32BE(4)).toBe(file.length);
		const found: Array<{ type: string; size: number }> = [];
		for (let at = 8; at < file.length; ) {
			const length = file.readUInt32BE(at + 4);
			const png = file.subarray(at + 8, at + length);
			expect([...png.subarray(0, 8)]).toEqual(PNG_SIGNATURE);
			found.push({ type: file.subarray(at, at + 4).toString("ascii"), size: pngWidth(png) });
			at += length;
		}
		expect(found).toEqual(ICNS_TYPES);
	});
});
