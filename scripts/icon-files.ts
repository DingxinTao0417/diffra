// The icon files electron-builder packages, made from PNG images of the logo: an ICO for Windows (the app and its
// installer) and an ICNS for macOS. Both formats hold the PNG images as they are, so no image tool is needed.

/** A square PNG image and its size in pixels. */
export interface IconImage {
	size: number;
	png: Buffer;
}

/** An ICO file holding one PNG entry per image, as Windows Vista and later read it. */
export function icoFile(images: IconImage[]): Buffer {
	const header = Buffer.alloc(6);
	header.writeUInt16LE(1, 2);
	header.writeUInt16LE(images.length, 4);
	let offset = header.length + images.length * 16;
	const entries = images.map(({ size, png }) => {
		const entry = Buffer.alloc(16);
		// 256 pixels is written as 0: the field is one byte.
		entry.writeUInt8(size % 256, 0);
		entry.writeUInt8(size % 256, 1);
		entry.writeUInt16LE(1, 4);
		entry.writeUInt16LE(32, 6);
		entry.writeUInt32LE(png.length, 8);
		entry.writeUInt32LE(offset, 12);
		offset += png.length;
		return entry;
	});
	return Buffer.concat([header, ...entries, ...images.map(({ png }) => png)]);
}

/** The ICNS types that hold PNG data, by the pixel size each one holds: the 1x types, then the Retina (@2x) ones. */
export const ICNS_TYPES: ReadonlyArray<{ type: string; size: number }> = [
	{ type: "icp4", size: 16 },
	{ type: "icp5", size: 32 },
	{ type: "ic07", size: 128 },
	{ type: "ic08", size: 256 },
	{ type: "ic09", size: 512 },
	{ type: "ic11", size: 32 },
	{ type: "ic12", size: 64 },
	{ type: "ic13", size: 256 },
	{ type: "ic14", size: 512 },
	{ type: "ic10", size: 1024 },
];

/** An ICNS file with every type of `ICNS_TYPES`, each holding the PNG of its size from `png`. */
export function icnsFile(png: (size: number) => Buffer): Buffer {
	const elements = ICNS_TYPES.map(({ type, size }) => {
		const data = png(size);
		const head = Buffer.alloc(8);
		head.write(type, 0, "ascii");
		head.writeUInt32BE(data.length + head.length, 4);
		return Buffer.concat([head, data]);
	});
	const length = elements.reduce((total, element) => total + element.length, 8);
	const header = Buffer.alloc(8);
	header.write("icns", 0, "ascii");
	header.writeUInt32BE(length, 4);
	return Buffer.concat([header, ...elements]);
}
