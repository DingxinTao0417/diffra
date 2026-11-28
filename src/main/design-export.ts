// What leaves the canvas as files (design §8, Designs): a design as one HTML file, with the session's files it linked
// made part of it, and the whole canvas as a `.diffra-design` folder (a manifest and an HTML file per design), which
// Import canvas… reads back. A folder to import is read at a trust boundary: the manifest is checked against its
// schema, and each file against the design limits.
import { Type } from "typebox";
import { Compile } from "typebox/compile";
import {
	type ArtboardPlace,
	artboardKey,
	artboardsOf,
	DESIGN_HTML_LIMIT,
	DESIGN_KINDS,
	DESIGN_LIMIT,
	DESIGN_NAME_PATTERN,
	type DesignTheme,
	VIEWPORTS,
} from "../shared/design.ts";
import { CanvasNumber } from "../shared/ipc.ts";
import { type DesignFolder, fileType } from "./design-folder.ts";
import { standalonePage } from "./design-pages.ts";
import { type Design, summarize } from "./designs.ts";

/** The manifest's file name in a `.diffra-design` folder, and the version this app writes and reads. */
export const MANIFEST_FILE = "manifest.json";
const MANIFEST_VERSION = 1;
/** The folder Save to project writes into, in the session's folder. */
export const PROJECT_DESIGN_FOLDER = "design";
/** The canvas's folder name there. */
export const CANVAS_FOLDER = "canvas.diffra-design";

// An exported page with its linked files inlined stays under this many characters; past it, files stay links.
const INLINE_LIMIT = 50 * 1024 * 1024;

// A place a manifest carries: the coordinates the renderer's drags keep (`design.place`'s bounds), so a canvas this
// app writes is one it reads back.
const ManifestPlace = Type.Object({ x: CanvasNumber, y: CanvasNumber, user: Type.Boolean() });
const placeSchema = Compile(ManifestPlace);

const manifestSchema = Compile(
	Type.Object({
		version: Type.Literal(MANIFEST_VERSION),
		designs: Type.Array(
			Type.Object({
				name: Type.String({ pattern: DESIGN_NAME_PATTERN }),
				title: Type.String({ minLength: 1, maxLength: 200 }),
				kind: Type.Enum([...DESIGN_KINDS]),
				viewports: Type.Array(Type.Enum([...VIEWPORTS]), { maxItems: VIEWPORTS.length }),
				file: Type.String({ pattern: "^[a-z0-9][a-z0-9-]{0,63}\\.html$" }),
			}),
			{ maxItems: DESIGN_LIMIT },
		),
		places: Type.Record(Type.String({ maxLength: 200 }), ManifestPlace),
	}),
);

// The places a manifest keeps: artboards the designs have (a deck's slides as its HTML says), at the canvas's
// coordinates. An agent's `positions` may name a board that is not there or sit beyond the canvas; that board is
// laid out automatically, and an import drops such a place the same way.
function manifestPlaces(designs: Design[], places: Record<string, ArtboardPlace>): Record<string, ArtboardPlace> {
	const keys = new Set(designs.flatMap((design) => artboardsOf(summarize(design)).map(artboardKey)));
	const kept: Record<string, ArtboardPlace> = {};
	for (const [key, place] of Object.entries(places)) {
		if (keys.has(key) && placeSchema.Check(place)) kept[key] = place;
	}
	return kept;
}

/** The files of a `.diffra-design` folder for these designs, by their names in the folder. */
export function canvasFiles(designs: Design[], places: Record<string, ArtboardPlace>): Map<string, string> {
	const files = new Map<string, string>();
	const manifest = {
		version: MANIFEST_VERSION,
		designs: designs.map((design) => ({
			name: design.name,
			title: design.title,
			kind: design.kind,
			viewports: design.viewports,
			file: `${design.name}.html`,
		})),
		places: manifestPlaces(designs, places),
	};
	files.set(MANIFEST_FILE, `${JSON.stringify(manifest, null, "\t")}\n`);
	for (const design of designs) files.set(`${design.name}.html`, design.html);
	return files;
}

/**
 * The designs and places of a `.diffra-design` folder, read with `read` (a file's text by its name in the folder);
 * throws with the reason when the folder is not one this app wrote.
 */
export async function readCanvas(
	read: (name: string) => Promise<string>,
): Promise<{ designs: Design[]; places: Record<string, ArtboardPlace> }> {
	let parsed: unknown;
	try {
		parsed = JSON.parse(await read(MANIFEST_FILE));
	} catch {
		throw new Error(`The folder has no readable ${MANIFEST_FILE}.`);
	}
	if (!manifestSchema.Check(parsed)) throw new Error(`${MANIFEST_FILE} is not a Diffra canvas of version 1.`);
	const designs: Design[] = [];
	for (const entry of parsed.designs) {
		const html = await read(entry.file);
		if (html.length === 0 || html.length > DESIGN_HTML_LIMIT) {
			throw new Error(`${entry.file} is empty or longer than ${DESIGN_HTML_LIMIT} characters.`);
		}
		const viewports = entry.kind === "deck" ? [] : entry.viewports.length > 0 ? entry.viewports : [...VIEWPORTS];
		designs.push({ name: entry.name, title: entry.title, kind: entry.kind, viewports, html });
	}
	return { designs, places: manifestPlaces(designs, parsed.places) };
}

/**
 * A design as one HTML file: the theme's variables, a deck's slides one under another, and the session's files it
 * linked (`files/<path>`) inlined: stylesheets and scripts as elements, other files as `data:` URLs. A file that
 * cannot be read stays a link.
 */
export async function htmlExport(design: Design, folder: DesignFolder, theme: DesignTheme): Promise<string> {
	const inlined = await inlineFiles(design.html, folder);
	return standalonePage(inlined, design.title, design.kind === "deck", theme);
}

// A `files/` address in an attribute or a CSS url(), up to its quote, bracket, space, query or fragment.
const FILE_LINK = /(["'(=\s])files\/([^"'()\s?#<>]+)/g;
const STYLESHEET = /<link\b[^>]*\bhref=["']files\/([^"'?#]+\.css)["'][^>]*>/gi;
const SCRIPT = /<script\b([^>]*)\bsrc=["']files\/([^"'?#]+\.m?js)["']([^>]*)><\/script>/gi;

async function inlineFiles(html: string, folder: DesignFolder): Promise<string> {
	let size = html.length;
	const cache = new Map<string, Buffer | null>();
	const read = async (path: string): Promise<Buffer | null> => {
		const clean = decodePath(path);
		if (clean === null) return null;
		if (!cache.has(clean)) cache.set(clean, await folder.read(clean).catch(() => null));
		const bytes = cache.get(clean) ?? null;
		if (bytes === null || size + bytes.length * 1.4 > INLINE_LIMIT) return null;
		size += bytes.length * 1.4;
		return bytes;
	};
	let out = await replaceAsync(html, STYLESHEET, async (whole, path: string) => {
		const css = await read(path);
		if (css === null) return whole;
		// The stylesheet's own relative URLs name files next to it.
		const base = path.includes("/") ? path.slice(0, path.lastIndexOf("/") + 1) : "";
		const resolved = css
			.toString("utf8")
			.replace(/url\(\s*(["']?)(?!data:|[a-z]+:|\/|#)([^"')]+)\1\s*\)/gi, (_url, _quote, relative: string) => {
				return `url("files/${joinPath(base, relative)}")`;
			});
		return `<style>${resolved.replaceAll("</style", "<\\/style")}</style>`;
	});
	out = await replaceAsync(out, SCRIPT, async (whole, before: string, path: string, after: string) => {
		const script = await read(path);
		if (script === null) return whole;
		return `<script${before}${after}>${script.toString("utf8").replaceAll("</script", "<\\/script")}</script>`;
	});
	return replaceAsync(out, FILE_LINK, async (whole, lead: string, path: string) => {
		const bytes = await read(path);
		return bytes === null ? whole : `${lead}data:${fileType(path).split(";")[0]};base64,${bytes.toString("base64")}`;
	});
}

// A linked path as the folder takes it: decoded, without `.` parts; null for one that leaves the folder.
function decodePath(path: string): string | null {
	let decoded: string;
	try {
		decoded = decodeURIComponent(path);
	} catch {
		return null;
	}
	const parts: string[] = [];
	for (const part of decoded.split("/")) {
		if (part === "" || part === ".") continue;
		if (part === "..") {
			if (parts.length === 0) return null;
			parts.pop();
		} else parts.push(part);
	}
	return parts.length > 0 ? parts.join("/") : null;
}

function joinPath(base: string, relative: string): string {
	return decodePath(`${base}${relative.trim()}`) ?? relative;
}

async function replaceAsync(
	text: string,
	pattern: RegExp,
	replace: (whole: string, ...groups: string[]) => Promise<string>,
): Promise<string> {
	const matches = [...text.matchAll(pattern)];
	const replaced = await Promise.all(matches.map((match) => replace(match[0], ...match.slice(1))));
	let out = "";
	let at = 0;
	matches.forEach((match, index) => {
		out += text.slice(at, match.index) + (replaced[index] ?? match[0]);
		at = match.index + match[0].length;
	});
	return out + text.slice(at);
}

/** A design's name from a title: lowercase letters, digits and dashes, not one of `taken`. */
export function designName(title: string, taken: ReadonlySet<string>): string {
	const base =
		title
			.toLowerCase()
			.normalize("NFKD")
			.replace(/[^a-z0-9]+/g, "-")
			.replace(/^-+|-+$/g, "")
			.slice(0, 48) || "visual";
	if (!taken.has(base)) return base;
	for (let number = 2; ; number += 1) {
		const name = `${base}-${number}`;
		if (!taken.has(name)) return name;
	}
}
