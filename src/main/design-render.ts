// Draws a design's page outside any visible window (design §8, Designs): the snapshots the canvas shows for artboards
// that are not live, the agent's `design_screenshot`, PNG export and PDF export. A hidden offscreen window with the
// app's security settings loads the page's own address, which is served sandboxed with the design's policy
// (design-pages.ts), so it runs exactly as in its frame on the canvas; `capturePage` takes the picture and
// `printToPDF` prints it. Windows are made for one drawing each and closed after it, one drawing at a time.
import { BrowserWindow } from "electron";
import {
	ARTBOARD_MAX_HEIGHT,
	type Artboard,
	artboardSize,
	type DesignTheme,
	designUrl,
	SLIDE_HEIGHT,
	SLIDE_WIDTH,
	VIEWPORT_WIDTH,
} from "../shared/design.ts";
import { printUrl } from "./design-pages.ts";
import { guardDesignWindow } from "./design-windows.ts";

// How long a page gets to load and settle before it is drawn as it is, and the pause for its first frames.
const LOAD_TIMEOUT_MS = 15_000;
const SETTLE_MS = 300;
// A CSS pixel is 1/96 inch, as printToPDF measures pages.
const PIXELS_PER_INCH = 96;
// capturePage cannot draw past this many device pixels: it cuts the picture there rather than failing (measured on
// Electron 45: a 28,800-pixel tall page came back 16,384 tall). A page that would be drawn taller is drawn at a
// smaller scale instead, so the whole page is in the picture.
const CAPTURE_MAX_PIXELS = 16_384;

/** Draws designs' pages; one at a time, each in a window of its own. */
export class DesignRenderer {
	private queue: Promise<unknown> = Promise.resolve();

	/** An artboard as a PNG, `scale` device pixels a CSS pixel; a prototype as tall as its page, up to `maxHeight`. */
	png(
		token: string,
		board: Artboard,
		theme: DesignTheme,
		hash: string,
		scale: number,
		maxHeight = ARTBOARD_MAX_HEIGHT,
	): Promise<Buffer> {
		return this.serially(async () => {
			const size = artboardSize(board);
			let page = hiddenWindow(size.width, size.height, scale);
			try {
				await page.load(designUrl(token, board, theme, hash));
				const height = board.kind === "slide" ? SLIDE_HEIGHT : Math.min(await pageHeight(page.window), maxHeight);
				if (height !== size.height) {
					page.window.setContentSize(size.width, height);
					await settle();
				}
				// A page too tall for one capture is drawn again at a scale that fits it whole.
				const fitted = Math.min(scale, CAPTURE_MAX_PIXELS / Math.max(1, height));
				if (fitted < scale) {
					page.window.destroy();
					page = hiddenWindow(size.width, height, fitted);
					await page.load(designUrl(token, board, theme, hash));
					page.window.setContentSize(size.width, height);
					await settle();
				}
				const image = await page.window.webContents.capturePage();
				return image.toPNG();
			} finally {
				page.window.destroy();
			}
		});
	}

	/** A deck as a PDF of one slide a page, or a prototype's page at a viewport's width as one long page. */
	pdf(token: string, board: Artboard, theme: DesignTheme, hash: string): Promise<Buffer> {
		return this.serially(async () => {
			const deck = board.kind === "slide";
			const width = deck ? SLIDE_WIDTH : VIEWPORT_WIDTH[board.viewport];
			const page = hiddenWindow(width, deck ? SLIDE_HEIGHT : artboardSize(board).height, 1);
			try {
				await page.load(deck ? printUrl(token, board.design, theme) : designUrl(token, board, theme, hash));
				if (deck) {
					return await page.window.webContents.printToPDF({ printBackground: true, preferCSSPageSize: true });
				}
				const height = Math.min(await pageHeight(page.window), ARTBOARD_MAX_HEIGHT);
				return await page.window.webContents.printToPDF({
					printBackground: true,
					margins: { top: 0, bottom: 0, left: 0, right: 0 },
					pageSize: { width: width / PIXELS_PER_INCH, height: height / PIXELS_PER_INCH },
				});
			} finally {
				page.window.destroy();
			}
		});
	}

	private serially<T>(draw: () => Promise<T>): Promise<T> {
		const next = this.queue.then(draw, draw);
		this.queue = next.catch(() => undefined);
		return next;
	}
}

// A hidden window and the one way to load into it: its own address, which its guard allows (design-windows.ts).
function hiddenWindow(width: number, height: number, scale: number): HiddenWindow {
	const window = new BrowserWindow({
		show: false,
		width,
		height,
		useContentSize: true,
		enableLargerThanScreen: true,
		frame: false,
		webPreferences: {
			offscreen: { deviceScaleFactor: scale },
			contextIsolation: true,
			sandbox: true,
			nodeIntegration: false,
			javascript: true,
			backgroundThrottling: false,
		},
	});
	const loadUrl = guardDesignWindow(window.webContents);
	return { window, load: (url) => loadPage(loadUrl, url) };
}

interface HiddenWindow {
	window: BrowserWindow;
	/** Loads the page as main's own and waits for its scripts' first frames; one that never finishes is drawn as it is. */
	load(url: string): Promise<void>;
}

async function loadPage(load: (url: string) => Promise<void>, url: string): Promise<void> {
	const timeout = new Promise<void>((resolve) => setTimeout(resolve, LOAD_TIMEOUT_MS));
	await Promise.race([load(url), timeout]);
	await settle();
}

function settle(): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, SETTLE_MS));
}

// The page's height, as the script Diffra adds measures it for the canvas.
async function pageHeight(window: BrowserWindow): Promise<number> {
	const measured: unknown = await window.webContents.executeJavaScript(
		"Math.ceil(Math.max(document.body ? document.body.scrollHeight : 0, document.documentElement.scrollHeight))",
	);
	return typeof measured === "number" && Number.isFinite(measured) && measured > 0 ? measured : 1;
}
