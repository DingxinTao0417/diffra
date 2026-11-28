// What windows ask of a session's designs (design §8, Designs): artboards' places, comments on elements, snapshots for
// the canvas, Present, export, Save to project, Import canvas… and Put on canvas. The pages themselves are served by
// the protocol handler (design-pages.ts); the HTML stays in main.
import { readFile, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { BrowserWindow, type Input, screen } from "electron";
import {
	type Artboard,
	type ArtboardPlace,
	artboardKey,
	artboardsOf,
	DESIGN_LIMIT,
	type DesignTheme,
	VIEWPORTS,
} from "../shared/design.ts";
import type { RequestParams, RequestResults } from "../shared/ipc.ts";
import type { StringKey } from "../shared/strings.ts";
import {
	CANVAS_FOLDER,
	canvasFiles,
	designName,
	htmlExport,
	PROJECT_DESIGN_FOLDER,
	readCanvas,
} from "./design-export.ts";
import { DESIGN_FILE_LIMIT } from "./design-folder.ts";
import { designFileResponse, designPage, designPageResponse, designTarget, presentUrl } from "./design-pages.ts";
import type { DesignRenderer } from "./design-render.ts";
import { guardDesignWindow } from "./design-windows.ts";
import { type Design, slideCount, summarize } from "./designs.ts";
import type { SessionHost } from "./session-host.ts";

/** What the service asks of the app: dialogs, strings, and how it names a thing for the save dialog. */
export interface DesignServiceOptions {
	host: SessionHost;
	renderer: DesignRenderer;
	/** The interface's strings, for what the user reads: the designs' limit, and the import's error. */
	t: (key: StringKey, values?: Record<string, string>) => string;
	saveFile(window: BrowserWindow, defaultName: string): Promise<string | undefined>;
	pickFolder(window: BrowserWindow): Promise<string | undefined>;
}

// The message that tells the agent which designs came in. The model reads it, so it is not an interface string.
const importNote = (names: string[]) =>
	`The user put these designs on the Design canvas: ${names.join(", ")}. Read them with design_read before changing them.`;

type DesignRequest =
	| "design.place"
	| "design.comment"
	| "design.snapshot"
	| "design.present"
	| "design.export"
	| "design.save"
	| "design.import"
	| "design.putVisual";
type DesignHandlers = {
	[N in DesignRequest]: (params: RequestParams<N>, window: BrowserWindow) => Promise<RequestResults[N]>;
};

// Snapshots are drawn at a quarter of an artboard's size, and the canvas keeps this many in main.
const SNAPSHOT_SCALE = 0.25;
const SNAPSHOT_LIMIT = 200;
// A snapshot of a prototype is cut at this height: below 25% zoom the canvas shows little more.
const SNAPSHOT_MAX_HEIGHT = 4000;

/** The design requests, and the protocol's answer for design addresses. */
export class DesignService {
	private readonly options: DesignServiceOptions;
	// Snapshots by session token, design hash, artboard and theme, oldest first. The token keeps two sessions' designs
	// with the same HTML from sharing a picture: their pages read files of their own folders.
	private readonly snapshots = new Map<string, Promise<string>>();
	// The one Present window, and the session whose design it shows.
	private present: { sessionId: string; window: BrowserWindow } | undefined;

	constructor(options: DesignServiceOptions) {
		this.options = options;
	}

	/** The response for an address under `diffra-visual://design/`. */
	async respond(url: string): Promise<Response> {
		const target = designTarget(url);
		const session = target && this.options.host.designSession(target.token);
		if (!target || !session) return designPageResponse(undefined, "");
		if (target.kind === "file") {
			const bytes = await session.folder.read(target.path).catch(() => undefined);
			return designFileResponse(bytes, target.path);
		}
		const design = session.designs.get(target.view.design);
		return designPageResponse(
			design && designPage(design.html, target.token, target.view, target.theme),
			target.token,
		);
	}

	/** An artboard of a design as a PNG in base64, for `design_screenshot`. */
	async screenshot(token: string, design: Design, board: Artboard, theme: DesignTheme): Promise<string> {
		const png = await this.options.renderer.png(token, board, theme, summarize(design).hash, 1);
		return png.toString("base64");
	}

	handlers(): DesignHandlers {
		const host = this.options.host;
		return {
			"design.place": async ({ sessionId, places }) => {
				const known = new Set(
					host.allDesigns(sessionId).designs.flatMap((design) => artboardsOf(summarize(design)).map(artboardKey)),
				);
				const kept: Record<string, ArtboardPlace | null> = {};
				for (const [key, place] of Object.entries(places)) {
					if (!known.has(key)) continue;
					kept[key] = place && { x: Math.round(place.x), y: Math.round(place.y), user: true };
				}
				if (Object.keys(kept).length > 0) host.placeArtboards(sessionId, kept);
				return null;
			},
			"design.comment": async ({ sessionId, comment }) => {
				host.addDesignComment(sessionId, comment);
				return null;
			},
			"design.snapshot": async ({ sessionId, design: name, board, theme }) => {
				const design = host.design(sessionId, name);
				const artboard = boardOf(design, board);
				const token = host.designToken(sessionId);
				const hash = summarize(design).hash;
				const key = `${token}|${hash}|${artboardKey(artboard)}|${theme}`;
				let snapshot = this.snapshots.get(key);
				if (!snapshot) {
					snapshot = this.options.renderer
						.png(token, artboard, theme, hash, SNAPSHOT_SCALE, SNAPSHOT_MAX_HEIGHT)
						.then((png) => `data:image/png;base64,${png.toString("base64")}`);
					this.snapshots.set(key, snapshot);
					snapshot.catch(() => this.snapshots.delete(key));
					for (const oldest of this.snapshots.keys()) {
						if (this.snapshots.size <= SNAPSHOT_LIMIT) break;
						this.snapshots.delete(oldest);
					}
				} else {
					this.snapshots.delete(key);
					this.snapshots.set(key, snapshot);
				}
				return snapshot;
			},
			"design.present": async ({ sessionId, design: name, slide, theme }) => {
				const design = host.design(sessionId, name);
				if (design.kind !== "deck") throw new Error(`${name} is not a deck.`);
				this.showPresent(sessionId, host.designToken(sessionId), design, slide, theme);
				return null;
			},
			"design.export": async ({ sessionId, design: name, format, board, theme }, window) => {
				const design = host.design(sessionId, name);
				const artboard = boardOf(design, board);
				const token = host.designToken(sessionId);
				const hash = summarize(design).hash;
				const suffix = format === "png" ? `-${artboardKey(artboard).split("/")[1]}` : "";
				const file = await this.options.saveFile(window, `${design.name}${suffix}.${format}`);
				if (!file) return null;
				if (format === "html") {
					await writeFile(file, await htmlExport(design, host.designFolder(sessionId), theme));
				} else if (format === "png") {
					await writeFile(file, await this.options.renderer.png(token, artboard, theme, hash, 2));
				} else {
					await writeFile(file, await this.options.renderer.pdf(token, artboard, theme, hash));
				}
				return null;
			},
			"design.save": async ({ sessionId, target, replace }) => {
				const folder = host.designFolder(sessionId);
				if (target.kind === "design") {
					const design = host.design(sessionId, target.design);
					const path = `${PROJECT_DESIGN_FOLDER}/${design.name}.html`;
					if (!replace && (await folder.exists(path))) return { kind: "exists", path };
					await folder.write(path, await htmlExport(design, folder, "light"));
					return { kind: "saved", path };
				}
				const path = `${PROJECT_DESIGN_FOLDER}/${CANVAS_FOLDER}`;
				if (!replace && (await folder.exists(path))) return { kind: "exists", path };
				const { designs, places } = host.allDesigns(sessionId);
				if (designs.length === 0) throw new Error("The canvas has no designs.");
				for (const [name, text] of canvasFiles(designs, places)) await folder.write(`${path}/${name}`, text);
				return { kind: "saved", path };
			},
			"design.import": async ({ sessionId }, window) => {
				const picked = await this.options.pickFolder(window);
				if (!picked) return 0;
				const read = async (name: string) => {
					const file = join(picked, name);
					const found = await stat(file);
					if (!found.isFile()) throw new Error(`${name} is not a file.`);
					if (found.size > DESIGN_FILE_LIMIT) throw new Error(`${name} is too large.`);
					return readFile(file, "utf8");
				};
				return this.importCanvas(sessionId, read);
			},
			"design.putVisual": async ({ sessionId, itemId }) => {
				const visual = host.visual(sessionId, itemId);
				if (!visual) throw new Error("The visual is gone.");
				const designs = host.allDesigns(sessionId).designs;
				if (designs.length >= DESIGN_LIMIT) throw this.tooMany(designs.length + 1);
				const taken = new Set(designs.map((design) => design.name));
				const name = designName(visual.title, taken);
				const design: Design = {
					name,
					title: visual.title,
					kind: "prototype",
					html: visual.html,
					viewports: [...VIEWPORTS],
				};
				host.putDesigns(sessionId, [design], {}, importNote([name]));
				return name;
			},
		};
	}

	private async importCanvas(sessionId: string, read: (name: string) => Promise<string>): Promise<number> {
		const canvas = await readCanvas(read);
		if (canvas.designs.length === 0) throw new Error("The canvas has no designs.");
		const host = this.options.host;
		const existing = host.allDesigns(sessionId).designs;
		// An imported design whose name is taken gets one of its own, so the canvas's designs are never overwritten, and
		// its places follow it.
		const taken = new Set(existing.map((design) => design.name));
		const renames = new Map<string, string>();
		const designs = canvas.designs.map((design) => {
			if (!taken.has(design.name)) {
				taken.add(design.name);
				return design;
			}
			const name = designName(design.title, taken);
			taken.add(name);
			renames.set(design.name, name);
			return { ...design, name };
		});
		const places: Record<string, ArtboardPlace> = {};
		for (const [key, place] of Object.entries(canvas.places)) {
			const from = key.indexOf("/");
			const name = from === -1 ? key : key.slice(0, from);
			const renamed = renames.get(name);
			places[renamed ? `${renamed}${key.slice(name.length)}` : key] = place;
		}
		const count = existing.length + designs.length;
		if (count > DESIGN_LIMIT) throw this.tooMany(count);
		host.putDesigns(sessionId, designs, places, importNote(designs.map((design) => design.name)));
		return designs.length;
	}

	/** The session the runtime left: a Present window showing its design closes, as its addresses are not served any more. */
	sessionMoved(sessionId: string): void {
		this.closePresent(sessionId);
	}

	/** A session closed: its Present window closes. */
	sessionClosed(sessionId: string): void {
		this.closePresent(sessionId);
	}

	// The error for a session that would have more designs than it keeps.
	private tooMany(count: number): Error {
		return new Error(this.options.t("design.limit", { count: String(count), limit: String(DESIGN_LIMIT) }));
	}

	// Present: a full-screen window of its own on the screen under the pointer, showing one slide's page (served
	// sandboxed, as on the canvas); arrows, Page Up and Down, space, Home and End move, Esc closes, and the keys are
	// read before the page gets them, so the deck's own scripts cannot keep the window from closing. One window at a
	// time: a new Present replaces the one before.
	private showPresent(sessionId: string, token: string, design: Design, first: number, theme: DesignTheme): void {
		this.present?.window.destroy();
		this.present = undefined;
		const count = Math.max(1, slideCount(design.html));
		let slide = Math.min(Math.max(1, first), count);
		const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
		const window = new BrowserWindow({
			...display.bounds,
			fullscreen: true,
			backgroundColor: "#000000",
			autoHideMenuBar: true,
			title: design.title,
			webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false },
		});
		const load = guardDesignWindow(window.webContents);
		const show = () => {
			load(presentUrl(token, design.name, slide, theme)).catch(() => undefined);
		};
		window.webContents.on("before-input-event", (event, input: Input) => {
			if (input.type !== "keyDown") return;
			const next = presentKey(input.key, slide, count);
			if (next === undefined) return;
			event.preventDefault();
			if (next === null) window.close();
			else if (next !== slide) {
				slide = next;
				show();
			}
		});
		window.on("closed", () => {
			if (this.present?.window === window) this.present = undefined;
		});
		this.present = { sessionId, window };
		show();
	}

	private closePresent(sessionId: string): void {
		if (this.present?.sessionId !== sessionId) return;
		const window = this.present.window;
		this.present = undefined;
		window.destroy();
	}
}

// The artboard a window names, which the design must have.
function boardOf(design: Design, board: RequestParams<"design.snapshot">["board"]): Artboard {
	const artboard: Artboard =
		board.kind === "viewport"
			? { kind: "viewport", design: design.name, viewport: board.viewport }
			: { kind: "slide", design: design.name, slide: board.slide };
	if (!artboardsOf(summarize(design)).some((known) => artboardKey(known) === artboardKey(artboard))) {
		throw new Error(`${design.name} has no artboard ${artboardKey(artboard)}.`);
	}
	return artboard;
}

// The slide a key moves Present to; null closes, undefined is not Present's key.
function presentKey(key: string, slide: number, count: number): number | null | undefined {
	switch (key) {
		case "ArrowRight":
		case "ArrowDown":
		case "PageDown":
		case " ":
			return Math.min(slide + 1, count);
		case "ArrowLeft":
		case "ArrowUp":
		case "PageUp":
			return Math.max(slide - 1, 1);
		case "Home":
			return 1;
		case "End":
			return count;
		case "Escape":
			return null;
		default:
			return undefined;
	}
}
