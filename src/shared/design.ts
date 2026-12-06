// A session's designs: the prototypes and visual work (slides, a one-pager) the agent keeps changing with its design
// tools, drawn on the Design tab's infinite canvas. Their HTML stays in main (main/designs.ts replays it from the
// session's branch); windows get what the canvas lays out and serve-addresses to frame. Main and renderer share the
// kinds, the limits, the viewports, the addresses and the messages a design's page posts.
import { VISUAL_SCHEME } from "./visual.ts";

/** A design is a prototype of an interface, or a deck of slides (a `<section data-slide>` each). */
export const DESIGN_KINDS = ["prototype", "deck"] as const;
export type DesignKind = (typeof DESIGN_KINDS)[number];

/** The widths a prototype is drawn at, in CSS pixels. */
export const VIEWPORTS = ["desktop", "tablet", "phone"] as const;
export type Viewport = (typeof VIEWPORTS)[number];
export const VIEWPORT_WIDTH: Record<Viewport, number> = { desktop: 1440, tablet: 834, phone: 390 };
/** A slide's size, in CSS pixels. */
export const SLIDE_WIDTH = 1920;
export const SLIDE_HEIGHT = 1080;
/** The height a prototype's artboard starts at before its page says, and the most it grows to. */
export const ARTBOARD_START_HEIGHT = 900;
export const ARTBOARD_MAX_HEIGHT = 10_000;

/** A design's name: lowercase letters, digits and dashes, as a file name and an address part. */
export const DESIGN_NAME_PATTERN = "^[a-z0-9][a-z0-9-]{0,63}$";
const DESIGN_NAME = new RegExp(DESIGN_NAME_PATTERN);
/** The most characters of HTML a design may have, as a visual. */
export const DESIGN_HTML_LIMIT = 300_000;
/** The most designs one session has. */
export const DESIGN_LIMIT = 50;
/** The most slides of a deck the canvas draws. */
export const SLIDE_LIMIT = 100;

export function isDesignName(name: string): boolean {
	return DESIGN_NAME.test(name);
}

/** Where an artboard sits on the canvas, in canvas pixels; `user` says the user dragged it there. */
export interface ArtboardPlace {
	x: number;
	y: number;
	user: boolean;
}

/**
 * One artboard of the canvas: a prototype at one viewport, or one slide of a deck. Its key is unique on the canvas:
 * `<design>/<viewport>` or `<design>/slide-<n>` (1-based).
 */
export type Artboard =
	| { kind: "viewport"; design: string; viewport: Viewport }
	| { kind: "slide"; design: string; slide: number };

export function artboardKey(board: Artboard): string {
	return board.kind === "viewport" ? `${board.design}/${board.viewport}` : `${board.design}/slide-${board.slide}`;
}

/** What windows know of a design: everything but its HTML, and a hash of that, which changes when it does. */
export interface DesignSummary {
	name: string;
	title: string;
	kind: DesignKind;
	viewports: Viewport[];
	/** How many slides a deck has, as its HTML says; 0 for a prototype. */
	slides: number;
	hash: string;
}

/**
 * A session's designs in the order they were made, the places the agent or the user gave artboards (by key; the
 * others are placed automatically), the token their addresses carry (random per open session), and the latest turn
 * that changed designs and was not undone, which the toolbar's Undo last turn undoes.
 */
export interface DesignsState {
	designs: DesignSummary[];
	places: Record<string, ArtboardPlace>;
	token: string;
	undoTurn: string | null;
}

export const NO_DESIGNS: DesignsState = { designs: [], places: {}, token: "", undoTurn: null };

/** The start of every design's address: `diffra-visual://design/<token>/`. */
export const DESIGN_PREFIX = `${VISUAL_SCHEME}://design/`;

/** How a design's page is drawn: its theme, and the viewport or slide its artboard shows. */
export type DesignTheme = "light" | "dark";

/**
 * The address of an artboard's page: `diffra-visual://design/<token>/<name>?…`. A design links the session's files
 * as `files/<path>`, which resolves to `diffra-visual://design/<token>/files/<path>` next to it. `v` (the HTML's
 * hash) starts the page over when the design changes.
 */
export function designUrl(token: string, board: Artboard, theme: DesignTheme, hash: string): string {
	const view = board.kind === "viewport" ? `viewport=${board.viewport}` : `slide=${board.slide}`;
	return `${DESIGN_PREFIX}${encodeURIComponent(token)}/${encodeURIComponent(board.design)}?${view}&theme=${theme}&v=${encodeURIComponent(hash)}`;
}

/** The size an artboard is drawn at before its page tells its height. */
export function artboardSize(board: Artboard): { width: number; height: number } {
	return board.kind === "slide"
		? { width: SLIDE_WIDTH, height: SLIDE_HEIGHT }
		: { width: VIEWPORT_WIDTH[board.viewport], height: ARTBOARD_START_HEIGHT };
}

/** The artboards of a design, in the order the canvas lays them out. */
export function artboardsOf(design: DesignSummary): Artboard[] {
	if (design.kind === "deck") {
		const count = Math.max(1, Math.min(design.slides, SLIDE_LIMIT));
		return Array.from({ length: count }, (_, index) => ({ kind: "slide", design: design.name, slide: index + 1 }));
	}
	return design.viewports.map((viewport) => ({ kind: "viewport", design: design.name, viewport }));
}

/** The element a click picked in an artboard, as the page's script reads it. */
export interface PickedElement {
	selector: string;
	/** The element's outer HTML, cut to PICK_HTML_LIMIT characters. */
	html: string;
	/** Its box in the page, in CSS pixels. */
	box: { x: number; y: number; width: number; height: number };
}

/** A picked element's HTML is cut to this many characters. */
export const PICK_HTML_LIMIT = 2000;
const SELECTOR_LIMIT = 500;

/**
 * What a design's page tells its artboard through `postMessage`: its height, a script error, the element a click
 * picked while commenting.
 */
export type DesignMessage =
	| { kind: "height"; height: number }
	| { kind: "error"; message: string }
	| { kind: "picked"; element: PickedElement };

/** The tag the messages of the script Diffra adds to every design carry. */
export const DESIGN_MESSAGE_TAG = "diffra-design";
const ERROR_LIMIT = 300;

/** What the artboard tells its page: start or stop picking elements, or let the picked one go. */
export type DesignCommand = { kind: "pick"; on: boolean } | { kind: "unpick" };

/**
 * A message a design's frame posted, or undefined when it is none of Diffra's (trust boundary: the agent's own
 * scripts in the page can post anything).
 */
export function readDesignMessage(data: unknown): DesignMessage | undefined {
	if (typeof data !== "object" || data === null) return undefined;
	const fields = new Map(Object.entries(data));
	if (fields.get("tag") !== DESIGN_MESSAGE_TAG) return undefined;
	const kind = fields.get("kind");
	const number = (name: string) => {
		const value = fields.get(name);
		return typeof value === "number" && Number.isFinite(value) ? value : undefined;
	};
	const height = number("height");
	if (kind === "height" && height !== undefined && height >= 0) return { kind: "height", height: Math.ceil(height) };
	const message = fields.get("message");
	if (kind === "error" && typeof message === "string") {
		return { kind: "error", message: message.length > ERROR_LIMIT ? `${message.slice(0, ERROR_LIMIT)}…` : message };
	}
	if (kind === "picked") {
		const element = pickedElement(fields.get("element"));
		return element && { kind: "picked", element };
	}
	return undefined;
}

function pickedElement(value: unknown): PickedElement | undefined {
	if (typeof value !== "object" || value === null) return undefined;
	const fields = new Map(Object.entries(value));
	const selector = fields.get("selector");
	const html = fields.get("html");
	const box = fields.get("box");
	if (typeof selector !== "string" || selector === "" || typeof html !== "string") return undefined;
	if (typeof box !== "object" || box === null) return undefined;
	const sides = new Map(Object.entries(box));
	const side = (name: string) => {
		const number = sides.get(name);
		return typeof number === "number" && Number.isFinite(number) ? number : 0;
	};
	return {
		selector: selector.slice(0, SELECTOR_LIMIT),
		html: html.slice(0, PICK_HTML_LIMIT),
		box: { x: side("x"), y: side("y"), width: side("width"), height: side("height") },
	};
}
