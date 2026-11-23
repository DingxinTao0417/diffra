// The app's logo as PNG images drawn in code: the canvas logo's rounded square with its gradient, or in black for a
// macOS template image, anti-aliased, at any size. The tray's icon is made from it, so the app ships no image file.
import { crc32, deflateSync } from "node:zlib";

// The logo's colors, as the canvas `--logo` gradient: cyan, violet at 55%, pink along the diagonal.
const CYAN = [0x4f, 0xe3, 0xff];
const VIOLET = [0xa7, 0x8b, 0xfa];
const PINK = [0xff, 0x6f, 0xb5];

/** The logo as a PNG of `size` pixels: a rounded square, anti-aliased, in its gradient or in black. */
export function logoPng(size: number, template: boolean): Buffer {
	const margin = size / 16;
	const radius = size * 0.28;
	const samples = 4;
	return png(size, size, (x, y) => {
		let covered = 0;
		for (let i = 0; i < samples; i += 1) {
			for (let j = 0; j < samples; j += 1) {
				if (insideRounded(x + (i + 0.5) / samples, y + (j + 0.5) / samples, size, margin, radius)) covered += 1;
			}
		}
		const alpha = Math.round((covered / samples ** 2) * 255);
		return [...(template ? [0, 0, 0] : gradient((x + y + 1) / (2 * size))), alpha];
	});
}

function insideRounded(px: number, py: number, size: number, margin: number, radius: number): boolean {
	const low = margin + radius;
	const high = size - margin - radius;
	if (px < margin || py < margin || px > size - margin || py > size - margin) return false;
	const dx = Math.max(low - px, 0, px - high);
	const dy = Math.max(low - py, 0, py - high);
	return dx * dx + dy * dy <= radius * radius;
}

function gradient(at: number): number[] {
	const [from, to, share]: [number[], number[], number] =
		at <= 0.55 ? [CYAN, VIOLET, at / 0.55] : [VIOLET, PINK, (at - 0.55) / 0.45];
	return from.map((value, channel) => Math.round(value + ((to[channel] ?? value) - value) * Math.min(1, share)));
}

// An 8-bit RGBA PNG: the signature, IHDR, the rows (each with filter 0) deflated in one IDAT, IEND.
function png(width: number, height: number, pixel: (x: number, y: number) => number[]): Buffer {
	const stride = width * 4 + 1;
	const raw = Buffer.alloc(stride * height);
	for (let y = 0; y < height; y += 1) {
		for (let x = 0; x < width; x += 1) raw.set(pixel(x, y), y * stride + 1 + x * 4);
	}
	const header = Buffer.alloc(13);
	header.writeUInt32BE(width, 0);
	header.writeUInt32BE(height, 4);
	header.set([8, 6, 0, 0, 0], 8);
	const chunk = (type: string, data: Buffer) => {
		const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
		const length = Buffer.alloc(4);
		length.writeUInt32BE(data.length);
		const checksum = Buffer.alloc(4);
		checksum.writeUInt32BE(crc32(body));
		return Buffer.concat([length, body, checksum]);
	};
	return Buffer.concat([
		Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
		chunk("IHDR", header),
		chunk("IDAT", deflateSync(raw)),
		chunk("IEND", Buffer.alloc(0)),
	]);
}
