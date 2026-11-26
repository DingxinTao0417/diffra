import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import JSZip from "jszip";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as XLSX from "xlsx";
import { type FilesChange, PREVIEW_LINES } from "../shared/files.ts";
import {
	contentHash,
	FileService,
	fileView,
	ignoredPath,
	opensInDefaultApp,
	previewKind,
	resolveInside,
} from "./file-service.ts";
import type { WatchFolder } from "./file-watch.ts";
import type { TreeStatus } from "./git-service.ts";

let root: string;
let folder: string;
let outside: string;

// A 1×1 PNG and the start of a PDF: enough for the viewer to tell them by name and send them as data.
const PNG = Buffer.from(
	"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
	"base64",
);
const PDF = Buffer.from("%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n");

function write(path: string, content: string | Buffer): void {
	mkdirSync(join(folder, path, ".."), { recursive: true });
	writeFileSync(join(folder, path), content);
}

// A link to a folder: a junction on Windows, which needs no extra rights, a symbolic link elsewhere.
function linkFolder(target: string, path: string): void {
	symlinkSync(target, join(folder, path), "junction");
}

beforeEach(() => {
	root = mkdtempSync(join(tmpdir(), "diffra-files-"));
	folder = join(root, "project");
	outside = join(root, "outside");
	mkdirSync(folder);
	mkdirSync(outside);
	writeFileSync(join(outside, "secret.txt"), "not for the pane");
	write("src/todo.js", "export function completeTodo(todos, id) {\n  return todos;\n}\n");
	write("README.md", "# Todo\n");
	write(".env.local", "KEY=1\n");
	write("node_modules/x/index.js", "module.exports = 1;\n");
});

afterEach(() => {
	rmSync(root, { recursive: true, force: true });
});

function service(
	options: { status?: TreeStatus | null; watch?: WatchFolder; onChange?: (change: FilesChange) => void } = {},
) {
	const treeStatus = vi.fn(async () => options.status ?? null);
	const files = new FileService({
		cwd: () => folder,
		treeStatus,
		search: async () => [],
		watch: options.watch,
		onChange: options.onChange ?? (() => {}),
	});
	return { files, treeStatus };
}

describe("resolveInside", () => {
	it("resolves a path relative to the folder or absolute inside it, through links", () => {
		expect(resolveInside(folder, "src/todo.js").path).toBe("src/todo.js");
		expect(resolveInside(folder, "src\\todo.js").path).toBe("src/todo.js");
		expect(resolveInside(folder, join(folder, "src", "todo.js")).path).toBe("src/todo.js");
		expect(resolveInside(folder, "src/../README.md").path).toBe("README.md");
		expect(resolveInside(folder, "").path).toBe("");
		linkFolder(join(folder, "src"), "source");
		expect(resolveInside(folder, "source/todo.js").path).toBe("src/todo.js");
	});

	it("refuses `..`, absolute paths elsewhere, links pointing outside, and files that are not there", () => {
		expect(() => resolveInside(folder, "../outside/secret.txt")).toThrow("outside the session's folder");
		expect(() => resolveInside(folder, join(outside, "secret.txt"))).toThrow("outside the session's folder");
		linkFolder(outside, "elsewhere");
		expect(() => resolveInside(folder, "elsewhere/secret.txt")).toThrow("outside the session's folder");
		expect(() => resolveInside(folder, "elsewhere")).toThrow("outside the session's folder");
		expect(() => resolveInside(folder, "missing.txt")).toThrow("not in the session's folder");
	});

	it("refuses a file link pointing outside, where the system allows making one", () => {
		try {
			symlinkSync(join(outside, "secret.txt"), join(folder, "secret.txt"));
		} catch {
			// Windows makes file links only with Developer Mode or as an administrator.
			return;
		}
		expect(() => resolveInside(folder, "secret.txt")).toThrow("outside the session's folder");
	});
});

describe("FileService tree", () => {
	const status: TreeStatus = {
		changed: new Map([
			["src/todo.js", "modified"],
			["README.md", "untracked"],
		]),
		ignored: new Set(["node_modules/", ".env.local"]),
	};

	it("lists a folder's entries, folders first, with git's status and the files git ignores", async () => {
		linkFolder(outside, "elsewhere");
		const { files } = service({ status });
		const listing = await files.list("");
		expect(listing.more).toBe(0);
		expect(
			listing.entries.map(({ name, kind, status, ignored, outside }) => ({ name, kind, status, ignored, outside })),
		).toEqual([
			{ name: "elsewhere", kind: "folder", status: null, ignored: false, outside: true },
			{ name: "node_modules", kind: "folder", status: null, ignored: true, outside: false },
			{ name: "src", kind: "folder", status: null, ignored: false, outside: false },
			{ name: ".env.local", kind: "file", status: null, ignored: true, outside: false },
			{ name: "README.md", kind: "file", status: "untracked", ignored: false, outside: false },
		]);
		expect((await files.list("src")).entries).toEqual([
			{ name: "todo.js", path: "src/todo.js", kind: "file", status: "modified", ignored: false, outside: false },
		]);
		// git lists an ignored folder once; what is inside it is ignored too.
		expect((await files.list("node_modules/x")).entries[0]).toMatchObject({
			path: "node_modules/x/index.js",
			ignored: true,
		});
		await expect(files.list("elsewhere")).rejects.toThrow("outside the session's folder");
		await expect(files.list("..")).rejects.toThrow("outside the session's folder");
	});

	it("hides the .git folder and lists outside a repository without statuses", async () => {
		write(".git/HEAD", "ref: refs/heads/main\n");
		const { files } = service();
		const names = (await files.list("")).entries.map((entry) => [entry.name, entry.status, entry.ignored]);
		expect(names).toEqual([
			["node_modules", null, false],
			["src", null, false],
			[".env.local", null, false],
			["README.md", null, false],
		]);
	});

	it("tells ignored paths by themselves and by the ignored folders they are in", () => {
		const ignored = new Set(["dist/", "debug.log", "src/gen/"]);
		expect(ignoredPath(ignored, "dist", true)).toBe(true);
		expect(ignoredPath(ignored, "dist/a/b.js", false)).toBe(true);
		expect(ignoredPath(ignored, "debug.log", false)).toBe(true);
		expect(ignoredPath(ignored, "src/gen/x.ts", false)).toBe(true);
		expect(ignoredPath(ignored, "src/main.ts", false)).toBe(false);
		expect(ignoredPath(ignored, "distance.txt", false)).toBe(false);
	});
});

describe("FileService reading", () => {
	it("reads a text file whole", async () => {
		const { files } = service();
		const text = "export function completeTodo(todos, id) {\n  return todos;\n}\n";
		expect(await files.read("src/todo.js", false)).toEqual({
			kind: "text",
			size: text.length,
			text,
			head: false,
			hash: contentHash(Buffer.from(text)),
		});
		write("bom.txt", "﻿first line\r\nsecond line\r\n");
		expect(await files.read("bom.txt", false)).toMatchObject({ text: "first line\r\nsecond line\r\n" });
	});

	it("says when a file is too large, by size or by lines, and reads its first 2,000 lines on request", async () => {
		const { files } = service();
		const big = "const x = 1; // filler filler filler filler filler filler\n".repeat(20_000);
		write("big.js", big);
		expect(await files.read("big.js", false)).toEqual({ kind: "large", size: big.length });
		const head = await files.read("big.js", true);
		expect(head).toMatchObject({ kind: "text", head: true, size: big.length, hash: null });
		expect(head.kind === "text" && head.text.split("\n")).toHaveLength(PREVIEW_LINES);
		write("long.txt", "x\n".repeat(10_001));
		expect(await files.read("long.txt", false)).toMatchObject({ kind: "large" });
		expect(await files.read("long.txt", true)).toMatchObject({ kind: "text", head: true });
	});

	it("sends images and PDFs as data, says binary for other files, and missing for a file gone", async () => {
		const { files } = service();
		write("docs/screenshot.png", PNG);
		write("docs/manual.pdf", PDF);
		write("tool.exe", Buffer.from([0x4d, 0x5a, 0x00, 0x01]));
		expect(await files.read("docs/screenshot.png", false)).toEqual({
			kind: "image",
			size: PNG.length,
			mimeType: "image/png",
			data: PNG.toString("base64"),
		});
		expect(await files.read("docs/manual.pdf", false)).toEqual({
			kind: "pdf",
			size: PDF.length,
			data: PDF.toString("base64"),
		});
		expect(await files.read("tool.exe", false)).toEqual({ kind: "binary", size: 4 });
		expect(await files.read("gone.txt", false)).toEqual({ kind: "missing" });
		await expect(files.read("../outside/secret.txt", false)).rejects.toThrow("outside the session's folder");
		await expect(files.read(join(outside, "gone.txt"), false)).rejects.toThrow("outside the session's folder");
		await expect(files.read("src", false)).rejects.toThrow("is a folder");
	});

	it("decides a preview from the name, the size and the first bytes", () => {
		const text = Buffer.from("plain text");
		expect(previewKind("a.png", 10, text)).toBe("image");
		expect(previewKind("A.SVG", 10, text)).toBe("image");
		expect(previewKind("a.png", 21 * 1024 * 1024, text)).toBe("binary");
		expect(previewKind("a.pdf", 10, text)).toBe("pdf");
		expect(previewKind("a.pdf", 33 * 1024 * 1024, text)).toBe("binary");
		expect(previewKind("a.bin", 10, Buffer.from([1, 0, 2]))).toBe("binary");
		expect(previewKind("a.js", 2 * 1024 * 1024, text)).toBe("large");
		expect(previewKind("a.js", 1024, text)).toBe("text");
		expect(opensInDefaultApp("a.PNG")).toBe(true);
		expect(opensInDefaultApp("a.pdf")).toBe(true);
		expect(opensInDefaultApp("a.js")).toBe(false);
		expect(opensInDefaultApp("a.html")).toBe(false);
		expect(previewKind("a.docx", 10, text)).toBe("docx");
		expect(previewKind("a.DOC", 10, text)).toBe("doc");
		expect(previewKind("a.xlsx", 10, text)).toBe("sheet");
		expect(previewKind("a.xls", 10, text)).toBe("sheet");
		expect(previewKind("a.xlsx", 21 * 1024 * 1024, text)).toBe("binary");
		expect(opensInDefaultApp("a.docx")).toBe(true);
		expect(opensInDefaultApp("a.xlsm")).toBe(false);
		expect(opensInDefaultApp("a.docm")).toBe(false);
	});

	it("previews Word and Excel files, and shows a broken one as binary", async () => {
		const book = XLSX.utils.book_new();
		XLSX.utils.book_append_sheet(
			book,
			XLSX.utils.aoa_to_sheet([
				["name", "n"],
				["a", 1],
			]),
			"Data",
		);
		const sheet = XLSX.write(book, { type: "buffer", bookType: "xlsx" }) as Buffer;
		const zip = new JSZip();
		zip.file(
			"[Content_Types].xml",
			'<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
		);
		zip.file(
			"_rels/.rels",
			'<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="r1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
		);
		zip.file(
			"word/document.xml",
			'<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Hello docx</w:t></w:r></w:p></w:body></w:document>',
		);
		const word = await zip.generateAsync({ type: "nodebuffer" });
		const from = (data: Buffer) => ({
			start: async (count: number) => data.subarray(0, count),
			whole: async () => data,
		});
		expect(await fileView("a.xlsx", sheet.length, false, from(sheet))).toMatchObject({
			kind: "sheets",
			sheets: [
				{
					name: "Data",
					rows: [
						["name", "n"],
						["a", "1"],
					],
					truncated: false,
				},
			],
		});
		const document = await fileView("a.docx", word.length, false, from(word));
		expect(document.kind === "document" && document.html).toContain("Hello docx");
		const broken = Buffer.from("not an office file");
		expect(await fileView("b.docx", broken.length, false, from(broken))).toEqual({
			kind: "binary",
			size: broken.length,
		});
	});
});

describe("FileService saving", () => {
	const hashOf = async (files: FileService, path: string) => {
		const view = await files.read(path, false);
		if (view.kind !== "text" || view.hash === null) throw new Error("not an editable text file");
		return view.hash;
	};

	it("saves a file that is still what was read, and refuses one that changed since", async () => {
		const { files } = service();
		const base = await hashOf(files, "README.md");
		const saved = await files.write("README.md", "# Todo\n\nmore\n", base);
		expect(saved).toEqual({ kind: "saved", hash: contentHash(Buffer.from("# Todo\n\nmore\n")) });
		expect(readFileSync(join(folder, "README.md"), "utf8")).toBe("# Todo\n\nmore\n");
		// The old hash no longer fits: the file is not overwritten.
		expect(await files.write("README.md", "stale", base)).toEqual({ kind: "changed" });
		expect(readFileSync(join(folder, "README.md"), "utf8")).toBe("# Todo\n\nmore\n");
		// The new one does.
		if (saved.kind !== "saved") throw new Error("not saved");
		expect(await files.write("README.md", "next", saved.hash)).toMatchObject({ kind: "saved" });
	});

	it("keeps a byte order mark, and refuses paths outside the folder and folders", async () => {
		const { files } = service();
		write("bom.txt", "\uFEFFfirst\n");
		await files.write("bom.txt", "second\n", await hashOf(files, "bom.txt"));
		expect(readFileSync(join(folder, "bom.txt"))).toEqual(Buffer.from("\uFEFFsecond\n"));
		const hash = contentHash(Buffer.from("not for the pane"));
		await expect(files.write("../outside/secret.txt", "x", hash)).rejects.toThrow(/outside the session's folder/);
		await expect(files.write("src", "x", hash)).rejects.toThrow(/is a folder/);
		await expect(files.write("gone.txt", "x", hash)).rejects.toThrow(/not in the session's folder/);
		expect(readFileSync(join(outside, "secret.txt"), "utf8")).toBe("not for the pane");
	});
});

describe("FileService watching", () => {
	function fakeWatch() {
		const watched: string[] = [];
		let closed = 0;
		let send: (name: string | null) => void = () => {};
		const watch: WatchFolder = (watchedFolder, onEvent) => {
			watched.push(watchedFolder);
			send = onEvent;
			return {
				close: () => {
					closed += 1;
				},
			};
		};
		return { watch, watched, closed: () => closed, send: (name: string) => send(name) };
	}

	it("watches the folder while windows follow it, and reads git's status again after a change", async () => {
		vi.useFakeTimers();
		try {
			const fake = fakeWatch();
			const changes: FilesChange[] = [];
			const { files, treeStatus } = service({ watch: fake.watch, onChange: (change) => changes.push(change) });
			files.follow();
			files.follow();
			expect(fake.watched).toEqual([folder]);
			expect(files.watching).toBe(true);
			await files.list("");
			await files.list("src");
			// One status for every folder listed while nothing changed.
			expect(treeStatus).toHaveBeenCalledTimes(1);
			fake.send("src\\todo.js");
			await vi.advanceTimersByTimeAsync(200);
			expect(changes).toEqual([{ kind: "changed", paths: ["src/todo.js"] }]);
			await files.list("src");
			expect(treeStatus).toHaveBeenCalledTimes(2);
			files.unfollow();
			expect(fake.closed()).toBe(0);
			files.unfollow();
			expect(fake.closed()).toBe(1);
			expect(files.watching).toBe(false);
		} finally {
			vi.useRealTimers();
		}
	});

	it("follows the session to another folder: watches that one, and windows read again", () => {
		const fake = fakeWatch();
		const changes: FilesChange[] = [];
		const { files } = service({ watch: fake.watch, onChange: (change) => changes.push(change) });
		files.moved();
		expect(fake.watched).toEqual([]);
		files.follow();
		files.moved();
		expect(fake.watched).toEqual([folder, folder]);
		expect(changes).toEqual([{ kind: "reset" }]);
		files.dispose();
		expect(files.watching).toBe(false);
	});
});
