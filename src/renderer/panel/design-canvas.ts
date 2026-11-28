// The Design tab's canvas without React (design §8, Designs): where each artboard goes, what is in view, and the
// view's pan and zoom. By default each design is a row and its artboards go along it; a place the agent or the user
// gave an artboard wins over its place in the rows. The view is one CSS transform: a canvas point p is drawn at
// p * zoom + pan.
import {
	ARTBOARD_MAX_HEIGHT,
	type Artboard,
	type ArtboardPlace,
	artboardKey,
	artboardSize,
	artboardsOf,
	type DesignSummary,
	type DesignsState,
} from "../../shared/design.ts";

/** An artboard where the canvas draws it, in canvas pixels. */
export interface PlacedBoard {
	key: string;
	board: Artboard;
	design: DesignSummary;
	x: number;
	y: number;
	width: number;
	height: number;
}

/** The view: a canvas point p is drawn at p * zoom + pan, in the canvas element's pixels. */
export interface CanvasView {
	x: number;
	y: number;
	zoom: number;
}

export const MIN_ZOOM = 0.05;
export const MAX_ZOOM = 2;
/** Below this zoom every artboard shows its snapshot. */
export const LIVE_ZOOM = 0.25;
/** At most this many artboards are live frames at once. */
export const LIVE_LIMIT = 12;
// The room between artboards in a row, between rows, and around everything when fitting it.
const GAP = 80;
const ROW_GAP = 160;
// The room above an artboard for its label, in screen pixels.
const FIT_MARGIN = 48;

/**
 * Where each artboard goes: in a row per design, or at the place it was given. `heights` are the heights prototypes'
 * pages told, by key; a row is as tall as its tallest artboard.
 */
export function layout(state: DesignsState, heights: ReadonlyMap<string, number>): PlacedBoard[] {
	const placed: PlacedBoard[] = [];
	let rowY = 0;
	for (const design of state.designs) {
		let x = 0;
		let rowHeight = 0;
		for (const board of artboardsOf(design)) {
			const key = artboardKey(board);
			const size = artboardSize(board);
			const height =
				board.kind === "viewport"
					? Math.min(Math.max(heights.get(key) ?? size.height, 1), ARTBOARD_MAX_HEIGHT)
					: size.height;
			const place: ArtboardPlace | undefined = state.places[key];
			placed.push({
				key,
				board,
				design,
				x: place ? place.x : x,
				y: place ? place.y : rowY,
				width: size.width,
				height,
			});
			x += size.width + GAP;
			rowHeight = Math.max(rowHeight, height);
		}
		rowY += rowHeight + ROW_GAP;
	}
	return placed;
}

/** The box around every artboard, or null for none. */
export function bounds(boards: readonly PlacedBoard[]): { x: number; y: number; width: number; height: number } | null {
	if (boards.length === 0) return null;
	const left = Math.min(...boards.map((board) => board.x));
	const top = Math.min(...boards.map((board) => board.y));
	const right = Math.max(...boards.map((board) => board.x + board.width));
	const bottom = Math.max(...boards.map((board) => board.y + board.height));
	return { x: left, y: top, width: right - left, height: bottom - top };
}

/** The view that shows every artboard in an element of this size, at 100% at most. */
export function fitAll(boards: readonly PlacedBoard[], width: number, height: number): CanvasView {
	const box = bounds(boards);
	if (!box || width <= 0 || height <= 0) return { x: FIT_MARGIN, y: FIT_MARGIN, zoom: 0.5 };
	const zoom = clampZoom(Math.min((width - FIT_MARGIN * 2) / box.width, (height - FIT_MARGIN * 2) / box.height, 1));
	return {
		x: (width - box.width * zoom) / 2 - box.x * zoom,
		y: (height - box.height * zoom) / 2 - box.y * zoom,
		zoom,
	};
}

/** The view zoomed to `zoom` around a point of the element, which stays where it is. */
export function zoomAt(view: CanvasView, zoom: number, at: { x: number; y: number }): CanvasView {
	const next = clampZoom(zoom);
	const scale = next / view.zoom;
	return { x: at.x - (at.x - view.x) * scale, y: at.y - (at.y - view.y) * scale, zoom: next };
}

export function clampZoom(zoom: number): number {
	return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom));
}

/**
 * The artboards that are live frames: none below LIVE_ZOOM; else those in view, the ones whose middle is nearest the
 * view's middle first, at most LIVE_LIMIT.
 */
export function liveBoards(
	boards: readonly PlacedBoard[],
	view: CanvasView,
	width: number,
	height: number,
): Set<string> {
	if (view.zoom < LIVE_ZOOM) return new Set();
	const left = -view.x / view.zoom;
	const top = -view.y / view.zoom;
	const right = left + width / view.zoom;
	const bottom = top + height / view.zoom;
	const middle = { x: (left + right) / 2, y: (top + bottom) / 2 };
	const seen = boards.filter(
		(board) => board.x < right && board.x + board.width > left && board.y < bottom && board.y + board.height > top,
	);
	const distance = (board: PlacedBoard) =>
		Math.hypot(board.x + board.width / 2 - middle.x, board.y + board.height / 2 - middle.y);
	return new Set(
		seen
			.sort((a, b) => distance(a) - distance(b))
			.slice(0, LIVE_LIMIT)
			.map((board) => board.key),
	);
}
