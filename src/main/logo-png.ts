// The app's logo as PNG images drawn in code: the folded-ribbon D of the design kit (the masters in
// src/renderer/assets/logo/) in its gradients, its small-size version, the black template image of the macOS menu bar,
// and the macOS app icon on its tile, anti-aliased, at any size. The tray's icon and the packaged app icons are made
// from it, so the app ships no image file.
import { crc32, deflateSync } from "node:zlib";

/**
 * Which picture of the logo: the colour symbol; its small-size version (the same drawing scaled 1.1 about the centre,
 * for 16 to 32 pixels); that small version as the black template image the macOS menu bar tints; the symbol on the
 * macOS app icon's tile.
 */
export type LogoImage = "symbol" | "small" | "template" | "macos";

type Point = readonly [x: number, y: number];

// A closed path's pieces after its start, as the kit's SVG paths draw them in their 256-unit canvas.
type Segment =
	| { kind: "line"; to: Point }
	| { kind: "quadratic"; control: Point; to: Point }
	| { kind: "cubic"; control1: Point; control2: Point; to: Point }
	// No arc of the logo is rotated.
	| { kind: "arc"; radii: Point; large: boolean; sweep: boolean; to: Point };

interface Path {
	start: Point;
	segments: readonly Segment[];
}

// Red, green and blue from 0 to 255, opacity from 0 to 1.
type Color = readonly [red: number, green: number, blue: number, opacity: number];

// The kit's paints: one colour, or a linear gradient in the canvas's units with its stops at offsets from 0 to 1.
type Paint =
	| { kind: "solid"; color: Color }
	| { kind: "linear"; from: Point; to: Point; stops: readonly [Stop, ...Stop[]] };

type Stop = readonly [offset: number, color: Color];

// A path in its paint, scaled about the canvas's centre.
interface Layer {
	path: Path;
	paint: Paint;
	scale: number;
}

/** The logo as a PNG of `size` by `size` pixels, transparent around the picture. */
export function logoPng(size: number, image: LogoImage): Buffer {
	// Premultiplied red, green, blue and opacity per pixel, from 0 to 1.
	const pixels = new Float32Array(size * size * 4);
	for (const layer of layers(image)) fill(pixels, size, layer);
	const rgba = new Uint8Array(size * size * 4);
	for (let at = 0; at < pixels.length; at += 4) {
		const opacity = pixels[at + 3] ?? 0;
		if (opacity === 0) continue;
		for (let channel = 0; channel < 3; channel += 1) {
			rgba[at + channel] = Math.round(Math.min(1, (pixels[at + channel] ?? 0) / opacity) * 255);
		}
		rgba[at + 3] = Math.round(Math.min(1, opacity) * 255);
	}
	return png(size, rgba);
}

// diffra-symbol-color.svg. The face's outline leaves out the fold and the slit under it; the one-colour masters fill
// that outline alone, so the fold and the slit become one cut-out.
const FACE: Path = {
	start: [60, 24],
	segments: [
		{ kind: "line", to: [124, 24] },
		{ kind: "arc", radii: [88, 104], large: false, sweep: true, to: [124, 232] },
		{ kind: "line", to: [64, 232] },
		{ kind: "quadratic", control: [120, 180], to: [170, 132] },
		{ kind: "quadratic", control: [124, 88], to: [84, 60] },
		{ kind: "cubic", control1: [136, 110], control2: [130, 156], to: [44, 232] },
		{ kind: "line", to: [44, 40] },
		{ kind: "arc", radii: [16, 16], large: false, sweep: true, to: [60, 24] },
	],
};

// The shadow the fold casts on the lower band.
const SHADE: Path = {
	start: [64, 232],
	segments: [
		{ kind: "quadratic", control: [120, 180], to: [170, 132] },
		{ kind: "line", to: [205.43, 167.42] },
		{ kind: "arc", radii: [88, 104], large: false, sweep: true, to: [124, 232] },
		{ kind: "line", to: [64, 232] },
	],
};

const FOLD: Path = {
	start: [84, 60],
	segments: [
		{ kind: "cubic", control1: [136, 110], control2: [130, 156], to: [44, 232] },
		{ kind: "quadratic", control: [108, 172], to: [170, 132] },
		{ kind: "quadratic", control: [124, 88], to: [84, 60] },
	],
};

const COLOR: ReadonlyArray<{ path: Path; paint: Paint }> = [
	{
		path: FACE,
		paint: {
			kind: "linear",
			from: [44, 24],
			to: [212, 232],
			stops: [
				[0, [0xff, 0x6f, 0xb5, 1]],
				[0.38, [0xa7, 0x8b, 0xfa, 1]],
				[0.68, [0x58, 0x65, 0xf2, 1]],
				[1, [0x4f, 0xe3, 0xff, 1]],
			],
		},
	},
	{
		path: SHADE,
		paint: {
			kind: "linear",
			from: [0, 138],
			to: [0, 202],
			stops: [
				[0, [0x14, 0x10, 0x4f, 0.75]],
				[1, [0x14, 0x10, 0x4f, 0]],
			],
		},
	},
	{
		path: FOLD,
		paint: {
			kind: "linear",
			from: [137, 82],
			to: [84, 192],
			stops: [
				[0, [0x14, 0x10, 0x4f, 1]],
				[0.6, [0x2a, 0x24, 0x90, 1]],
				[1, [0x43, 0x38, 0xca, 1]],
			],
		},
	},
];

// diffra-symbol-small-*.svg: the symbol scaled about the centre, so that 16 to 32 pixel icons are fuller.
const SMALL = 1.1;

// diffra-icon-macos.svg: the ink tile (x and y 100 to 924, radius 185 of its 1024 canvas, here in the 256 canvas) and
// the symbol on it scaled 2.4519 in the 1024 canvas.
const TILE: Path = {
	start: [71.25, 25],
	segments: [
		{ kind: "line", to: [184.75, 25] },
		{ kind: "arc", radii: [46.25, 46.25], large: false, sweep: true, to: [231, 71.25] },
		{ kind: "line", to: [231, 184.75] },
		{ kind: "arc", radii: [46.25, 46.25], large: false, sweep: true, to: [184.75, 231] },
		{ kind: "line", to: [71.25, 231] },
		{ kind: "arc", radii: [46.25, 46.25], large: false, sweep: true, to: [25, 184.75] },
		{ kind: "line", to: [25, 71.25] },
		{ kind: "arc", radii: [46.25, 46.25], large: false, sweep: true, to: [71.25, 25] },
	],
};
const ON_TILE = 2.4519 / 4;
const INK: Color = [0x0e, 0x0f, 0x13, 1];

function layers(image: LogoImage): Layer[] {
	switch (image) {
		case "symbol":
			return COLOR.map((layer) => ({ ...layer, scale: 1 }));
		case "small":
			return COLOR.map((layer) => ({ ...layer, scale: SMALL }));
		case "template":
			return [{ path: FACE, paint: { kind: "solid", color: [0, 0, 0, 1] }, scale: SMALL }];
		case "macos":
			return [
				{ path: TILE, paint: { kind: "solid", color: INK }, scale: 1 },
				...COLOR.map((layer) => ({ ...layer, scale: ON_TILE })),
			];
	}
}

// Rows are sampled at this many heights per pixel; along a row each span's coverage is exact.
const SUBROWS = 16;

// Fills one layer over the pixels: the path's coverage of each pixel (nonzero winding, SVG's default fill rule, which
// the kit's symbol paths use) times its paint at the pixel's centre, composited source-over.
function fill(pixels: Float32Array, size: number, { path, paint, scale }: Layer): void {
	const unit = (scale * size) / 256;
	const edges = edgesOf(flatten(path, unit, ([x, y]) => [(x - 128) * unit + size / 2, (y - 128) * unit + size / 2]));
	const cover = new Float32Array(size + 1);
	const runs = new Float32Array(size + 1);
	const crossings: Array<{ x: number; winding: number }> = [];
	for (let row = 0; row < size; row += 1) {
		const active = edges.filter((edge) => edge.top < row + 1 && edge.bottom > row);
		if (active.length === 0) continue;
		cover.fill(0);
		runs.fill(0);
		for (let sub = 0; sub < SUBROWS; sub += 1) {
			const y = row + (sub + 0.5) / SUBROWS;
			crossings.length = 0;
			for (const edge of active) {
				if (y >= edge.top && y < edge.bottom) {
					crossings.push({ x: edge.x + (y - edge.top) * edge.slope, winding: edge.winding });
				}
			}
			crossings.sort((a, b) => a.x - b.x);
			let winding = 0;
			let left = 0;
			for (const crossing of crossings) {
				if (winding === 0) left = crossing.x;
				winding += crossing.winding;
				if (winding === 0) addSpan(cover, runs, size, left, crossing.x, 1 / SUBROWS);
			}
		}
		let run = 0;
		for (let x = 0; x < size; x += 1) {
			run += runs[x] ?? 0;
			const coverage = Math.min(1, (cover[x] ?? 0) + run);
			// Sums of sixteenths leave rounding dust where nothing is covered.
			if (coverage < 1e-6) continue;
			const [red, green, blue, opacity] = colorAt(
				paint,
				(x + 0.5 - size / 2) / unit + 128,
				(row + 0.5 - size / 2) / unit + 128,
			);
			const alpha = opacity * coverage;
			const at = (row * size + x) * 4;
			const keep = 1 - alpha;
			pixels[at] = (red / 255) * alpha + (pixels[at] ?? 0) * keep;
			pixels[at + 1] = (green / 255) * alpha + (pixels[at + 1] ?? 0) * keep;
			pixels[at + 2] = (blue / 255) * alpha + (pixels[at + 2] ?? 0) * keep;
			pixels[at + 3] = alpha + (pixels[at + 3] ?? 0) * keep;
		}
	}
}

// How far a flattened curve may stray from the true one, in pixels: invisible at 1024.
const TOLERANCE = 0.05;

// The path as a polygon in pixels: `place` maps the canvas to pixels, `unit` is pixels per canvas unit.
function flatten(path: Path, unit: number, place: (point: Point) => Point): Point[] {
	const points: Point[] = [place(path.start)];
	let from = path.start;
	for (const segment of path.segments) {
		switch (segment.kind) {
			case "line":
				points.push(place(segment.to));
				break;
			case "quadratic": {
				const [p0, p1, p2] = [place(from), place(segment.control), place(segment.to)];
				// A chord of 1/n of the curve strays at most |p0 - 2 p1 + p2| / (4 n²).
				const steps = Math.max(1, Math.ceil(Math.sqrt(bend(p0, p1, p2) / (4 * TOLERANCE))));
				for (let step = 1; step <= steps; step += 1) {
					const t = step / steps;
					const [a, b, c] = [(1 - t) ** 2, 2 * t * (1 - t), t ** 2];
					points.push([a * p0[0] + b * p1[0] + c * p2[0], a * p0[1] + b * p1[1] + c * p2[1]]);
				}
				break;
			}
			case "cubic": {
				const [p0, p1, p2, p3] = [place(from), place(segment.control1), place(segment.control2), place(segment.to)];
				// A chord of 1/n of the curve strays at most 3 max(|p0 - 2 p1 + p2|, |p1 - 2 p2 + p3|) / (4 n²).
				const most = Math.max(bend(p0, p1, p2), bend(p1, p2, p3));
				const steps = Math.max(1, Math.ceil(Math.sqrt((3 * most) / (4 * TOLERANCE))));
				for (let step = 1; step <= steps; step += 1) {
					const t = step / steps;
					const [a, b, c, d] = [(1 - t) ** 3, 3 * t * (1 - t) ** 2, 3 * t ** 2 * (1 - t), t ** 3];
					points.push([
						a * p0[0] + b * p1[0] + c * p2[0] + d * p3[0],
						a * p0[1] + b * p1[1] + c * p2[1] + d * p3[1],
					]);
				}
				break;
			}
			case "arc":
				for (const point of arcPoints(from, segment, unit)) points.push(place(point));
				break;
		}
		from = segment.to;
	}
	return points;
}

function bend(p0: Point, p1: Point, p2: Point): number {
	return Math.hypot(p0[0] - 2 * p1[0] + p2[0], p0[1] - 2 * p1[1] + p2[1]);
}

// The points along an SVG arc after its start, in the canvas: its centre and angles from its end points (SVG 1.1,
// appendix F.6.5, without rotation), with angular steps whose chords stray at most TOLERANCE pixels.
function arcPoints(from: Point, { radii, large, sweep, to }: Extract<Segment, { kind: "arc" }>, unit: number): Point[] {
	const [x1, y1] = [(from[0] - to[0]) / 2, (from[1] - to[1]) / 2];
	// Radii too small to reach the end point grow until they do.
	const grow = Math.max(1, Math.sqrt((x1 / radii[0]) ** 2 + (y1 / radii[1]) ** 2));
	const [rx, ry] = [radii[0] * grow, radii[1] * grow];
	const across = rx ** 2 * y1 ** 2 + ry ** 2 * x1 ** 2;
	const root = Math.sqrt(Math.max(0, (rx ** 2 * ry ** 2 - across) / across)) * (large === sweep ? -1 : 1);
	const [cx, cy] = [(root * rx * y1) / ry, (-root * ry * x1) / rx];
	const start = Math.atan2((y1 - cy) / ry, (x1 - cx) / rx);
	let turn = Math.atan2((-y1 - cy) / ry, (-x1 - cx) / rx) - start;
	if (sweep && turn < 0) turn += 2 * Math.PI;
	if (!sweep && turn > 0) turn -= 2 * Math.PI;
	const radius = Math.max(rx, ry) * unit;
	const step = radius > TOLERANCE ? 2 * Math.acos(1 - TOLERANCE / radius) : Math.PI / 2;
	const steps = Math.max(1, Math.ceil(Math.abs(turn) / step));
	const [mx, my] = [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2];
	return Array.from({ length: steps }, (_, index) => {
		const angle = start + (turn * (index + 1)) / steps;
		return [mx + cx + rx * Math.cos(angle), my + cy + ry * Math.sin(angle)] as const;
	});
}

interface Edge {
	top: number;
	bottom: number;
	// x at the top, and its change per pixel down.
	x: number;
	slope: number;
	// +1 where the outline runs down, -1 where it runs up.
	winding: number;
}

// The polygon's sides, closed back to the first point, without the level ones (no row crosses them).
function edgesOf(points: Point[]): Edge[] {
	return points.flatMap((point, index): Edge[] => {
		const next = points[(index + 1) % points.length] ?? point;
		if (point[1] === next[1]) return [];
		const [upper, lower] = point[1] < next[1] ? [point, next] : [next, point];
		return [
			{
				top: upper[1],
				bottom: lower[1],
				x: upper[0],
				slope: (lower[0] - upper[0]) / (lower[1] - upper[1]),
				winding: point[1] < next[1] ? 1 : -1,
			},
		];
	});
}

// Adds a span of one sub-row, `weight` high, to a pixel row: partial pixels at its ends into `cover`, the whole ones
// between as a run that starts and stops in `runs` (summed along the row afterwards).
function addSpan(
	cover: Float32Array,
	runs: Float32Array,
	width: number,
	from: number,
	to: number,
	weight: number,
): void {
	const [left, right] = [Math.max(0, Math.min(width, from)), Math.max(0, Math.min(width, to))];
	if (right <= left) return;
	const [first, last] = [Math.floor(left), Math.floor(right)];
	if (first === last) {
		cover[first] = (cover[first] ?? 0) + (right - left) * weight;
		return;
	}
	cover[first] = (cover[first] ?? 0) + (first + 1 - left) * weight;
	runs[first + 1] = (runs[first + 1] ?? 0) + weight;
	runs[last] = (runs[last] ?? 0) - weight;
	cover[last] = (cover[last] ?? 0) + (right - last) * weight;
}

// The paint at a point of the canvas; a gradient keeps its end colours beyond its ends (SVG's pad).
function colorAt(paint: Paint, x: number, y: number): Color {
	if (paint.kind === "solid") return paint.color;
	const [dx, dy] = [paint.to[0] - paint.from[0], paint.to[1] - paint.from[1]];
	const at = Math.min(1, Math.max(0, ((x - paint.from[0]) * dx + (y - paint.from[1]) * dy) / (dx ** 2 + dy ** 2)));
	let [lowAt, low] = paint.stops[0];
	for (const [highAt, high] of paint.stops) {
		if (highAt >= at) {
			const share = highAt > lowAt ? (at - lowAt) / (highAt - lowAt) : 0;
			const mix = (channel: 0 | 1 | 2 | 3) => low[channel] + (high[channel] - low[channel]) * share;
			return [mix(0), mix(1), mix(2), mix(3)];
		}
		[lowAt, low] = [highAt, high];
	}
	return low;
}

// An 8-bit RGBA PNG: the signature, IHDR, the rows (each with filter 0) deflated in one IDAT, IEND.
function png(size: number, rgba: Uint8Array): Buffer {
	const stride = size * 4 + 1;
	const raw = Buffer.alloc(stride * size);
	for (let y = 0; y < size; y += 1) raw.set(rgba.subarray(y * size * 4, (y + 1) * size * 4), y * stride + 1);
	const header = Buffer.alloc(13);
	header.writeUInt32BE(size, 0);
	header.writeUInt32BE(size, 4);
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
