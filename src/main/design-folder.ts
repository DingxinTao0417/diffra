// The session's folder as designs use it: reading a file a design links (its stylesheets, fonts, images and scripts,
// served under the design's address), and writing and reading what Save to project and Import canvas keep there.
// A session on this machine reads it through Node, a session on a server through its Machine. Every path is resolved
// inside the folder through links (realpath) and refused outside it: a design's page names paths, and its HTML is
// the agent's.
import { mkdir, readdir, readFile, realpath, stat, writeFile } from "node:fs/promises";
import { isAbsolute, join, posix, relative, sep } from "node:path";
import { type Machine, NotFound } from "./machine.ts";

/** The most a file a design links, or one of an imported canvas, may have, in bytes. */
export const DESIGN_FILE_LIMIT = 20 * 1024 * 1024;

/** The session's folder, for designs. Paths are relative to it, with `/`. */
export interface DesignFolder {
	/** The folder as the machine names it. */
	readonly root: string;
	/** A file's bytes; throws when it is outside the folder, missing, a folder, or over the limit. */
	read(path: string): Promise<Buffer>;
	/** Whether something is at the path (inside the folder). */
	exists(path: string): Promise<boolean>;
	/** The names in a folder (inside the folder). */
	list(path: string): Promise<string[]>;
	/** Writes a file whole, making the folders above it. */
	write(path: string, data: string | Buffer): Promise<void>;
	/** The path as the machine names it, for messages and the save dialog. */
	full(path: string): string;
}

// A relative path inside the folder, with `/`; throws for one that leaves it before links are resolved.
function cleanPath(path: string): string {
	const named = path.replaceAll("\\", "/");
	if (named.startsWith("/") || /^[a-zA-Z]:/.test(named)) throw new Error(`${path} is not a path in the folder.`);
	const clean = posix.normalize(named);
	if (clean === ".." || clean.startsWith("../")) throw new Error(`${path} is outside the session's folder.`);
	return clean === "." ? "" : clean;
}

/** The folder of a session on this machine. */
export function localDesignFolder(root: () => string): DesignFolder {
	// The real path, resolved through links, must stay inside the folder's own real path.
	const inside = async (path: string, mustExist: boolean): Promise<string> => {
		const base = await realpath(root());
		const named = join(base, cleanPath(path));
		let real: string;
		try {
			real = await realpath(named);
		} catch (error) {
			if (mustExist) throw new NotFound(`${path} does not exist in the session's folder.`);
			// A file to write: its nearest folder that exists must be inside.
			if (!(error instanceof Error)) throw error;
			const parent = join(named, "..");
			if (parent === named) throw error;
			const parentReal = await inside(relative(base, parent).split(sep).join("/"), false);
			return join(parentReal, relative(parent, named));
		}
		const from = relative(base, real);
		if (from === ".." || from.startsWith(`..${sep}`) || isAbsolute(from)) {
			throw new Error(`${path} is outside the session's folder.`);
		}
		return real;
	};
	return {
		get root() {
			return root();
		},
		async read(path) {
			const full = await inside(path, true);
			const found = await stat(full);
			if (!found.isFile()) throw new Error(`${path} is not a file.`);
			if (found.size > DESIGN_FILE_LIMIT) throw new Error(`${path} is larger than ${DESIGN_FILE_LIMIT} bytes.`);
			return readFile(full);
		},
		async exists(path) {
			try {
				await inside(path, true);
				return true;
			} catch (error) {
				if (error instanceof NotFound) return false;
				throw error;
			}
		},
		async list(path) {
			return readdir(await inside(path, true));
		},
		async write(path, data) {
			const full = await inside(path, false);
			await mkdir(join(full, ".."), { recursive: true });
			await writeFile(full, data);
		},
		full(path) {
			return join(root(), cleanPath(path));
		},
	};
}

/** The folder of a session on a server, through its machine. */
export function remoteDesignFolder(machine: Machine, root: string): DesignFolder {
	const inside = async (path: string, mustExist: boolean): Promise<string> => {
		const base = await machine.realPath(root);
		const named = posix.join(base, cleanPath(path));
		let real: string;
		try {
			real = await machine.realPath(named);
		} catch (error) {
			if (mustExist) throw error instanceof NotFound ? error : new NotFound(`${path} does not exist.`);
			const parent = posix.dirname(named);
			if (parent === named) throw error;
			const parentReal = await inside(posix.relative(base, parent), false);
			return posix.join(parentReal, posix.basename(named));
		}
		const from = posix.relative(base, real);
		if (from === ".." || from.startsWith("../")) throw new Error(`${path} is outside the session's folder.`);
		return real;
	};
	return {
		root,
		async read(path) {
			const full = await inside(path, true);
			const found = await machine.stat(full);
			if (found?.kind !== "file") throw new Error(`${path} is not a file.`);
			return machine.readFile(full, DESIGN_FILE_LIMIT);
		},
		async exists(path) {
			try {
				await inside(path, true);
				return true;
			} catch (error) {
				if (error instanceof NotFound) return false;
				throw error;
			}
		},
		async list(path) {
			return (await machine.list(await inside(path, true))).map((entry) => entry.name);
		},
		async write(path, data) {
			const full = await inside(path, false);
			await machine.mkdir(posix.dirname(full));
			await machine.writeFile(full, data);
		},
		full(path) {
			return posix.join(root, cleanPath(path));
		},
	};
}

/** The content type a design's linked file is served with, by its extension. */
export function fileType(path: string): string {
	const extension = path.split(".").at(-1)?.toLowerCase() ?? "";
	return FILE_TYPES[extension] ?? "application/octet-stream";
}

const FILE_TYPES: Record<string, string> = {
	css: "text/css; charset=utf-8",
	js: "text/javascript; charset=utf-8",
	mjs: "text/javascript; charset=utf-8",
	json: "application/json; charset=utf-8",
	html: "text/html; charset=utf-8",
	htm: "text/html; charset=utf-8",
	svg: "image/svg+xml",
	png: "image/png",
	jpg: "image/jpeg",
	jpeg: "image/jpeg",
	gif: "image/gif",
	webp: "image/webp",
	avif: "image/avif",
	ico: "image/x-icon",
	woff: "font/woff",
	woff2: "font/woff2",
	ttf: "font/ttf",
	otf: "font/otf",
	mp4: "video/mp4",
	webm: "video/webm",
	mp3: "audio/mpeg",
	wav: "audio/wav",
	txt: "text/plain; charset=utf-8",
};
