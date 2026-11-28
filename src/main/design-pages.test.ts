import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { designUrl, readDesignMessage } from "../shared/design.ts";
import { canvasFiles, designName, htmlExport, readCanvas } from "./design-export.ts";
import { localDesignFolder } from "./design-folder.ts";
import { designCsp, designPage, designTarget, presentUrl, printUrl } from "./design-pages.ts";
import { readDesignResource } from "./design-resources.ts";
import type { Design } from "./designs.ts";

const folders: string[] = [];
afterEach(async () => {
	for (const folder of folders.splice(0)) await rm(folder, { recursive: true, force: true });
});

async function folder(): Promise<string> {
	const made = await mkdtemp(join(tmpdir(), "diffra-design-"));
	folders.push(made);
	return made;
}

describe("design addresses", () => {
	it("reads what artboards, Present, printing and files name, and nothing else", () => {
		const board = { kind: "viewport" as const, design: "home", viewport: "phone" as const };
		expect(designTarget(designUrl("tok", board, "dark", "abc"))).toEqual({
			kind: "page",
			token: "tok",
			view: board,
			theme: "dark",
		});
		expect(designTarget(presentUrl("tok", "deck", 3, "light"))).toMatchObject({
			view: { kind: "present", design: "deck", slide: 3 },
		});
		expect(designTarget(printUrl("tok", "deck", "light"))).toMatchObject({ view: { kind: "print", design: "deck" } });
		expect(designTarget("diffra-visual://design/tok/files/src/a%20b.css")).toEqual({
			kind: "file",
			token: "tok",
			path: "src/a b.css",
		});
		expect(designTarget("diffra-visual://design/tok/Bad?viewport=phone")).toBeUndefined();
		expect(designTarget("diffra-visual://design/tok/home?viewport=watch")).toBeUndefined();
		expect(designTarget("diffra-visual://design/tok/home?slide=0")).toBeUndefined();
		expect(designTarget("diffra-visual://visual/s/i")).toBeUndefined();
	});

	it("serves a page whose policy allows only the session's own files", () => {
		const csp = designCsp("tok");
		expect(csp).toContain("default-src 'none'");
		expect(csp).toContain("img-src data: blob: diffra-visual://design/tok/files/");
		expect(csp).not.toMatch(/https?:/);
		const page = designPage("<p>x</p>", "tok", { kind: "slide", design: "deck", slide: 2 }, "dark");
		expect(page).toContain('data-theme="dark"');
		expect(page).toContain("const SLIDE = 2;");
		expect(page).toContain("<body><p>x</p></body>");
	});

	it("reads only Diffra's messages, cut to their limits", () => {
		expect(readDesignMessage({ tag: "diffra-design", kind: "height", height: 10.2 })).toEqual({
			kind: "height",
			height: 11,
		});
		expect(readDesignMessage({ tag: "other", kind: "height", height: 1 })).toBeUndefined();
		const picked = readDesignMessage({
			tag: "diffra-design",
			kind: "picked",
			element: { selector: "main > h1", html: "x".repeat(3000), box: { x: 1, y: 2, width: 3, height: "4" } },
		});
		expect(picked?.kind === "picked" && picked.element.html.length).toBe(2000);
		expect(picked?.kind === "picked" && picked.element.box.height).toBe(0);
	});
});

describe("the session's folder for designs", () => {
	it("reads and writes inside it, and refuses paths and links that leave it", async () => {
		const root = await folder();
		const outside = await folder();
		await writeFile(join(outside, "secret.txt"), "secret");
		await mkdir(join(root, "src"));
		await writeFile(join(root, "src", "a.css"), "a{}");
		await symlink(outside, join(root, "out"));
		const designs = localDesignFolder(() => root);
		expect((await designs.read("src/a.css")).toString()).toBe("a{}");
		await expect(designs.read("../secret.txt")).rejects.toThrow();
		await expect(designs.read("out/secret.txt")).rejects.toThrow("outside");
		await expect(designs.write("out/new.txt", "x")).rejects.toThrow("outside");
		await designs.write("design/home.html", "<p>x</p>");
		expect(await designs.exists("design/home.html")).toBe(true);
		expect(await designs.exists("design/none.html")).toBe(false);
	});
});

describe("exporting designs", () => {
	const home: Design = {
		name: "home",
		title: "Home <1>",
		kind: "prototype",
		html: '<link rel="stylesheet" href="files/css/site.css"><img src="files/logo.png"><img src="files/missing.png">',
		viewports: ["desktop"],
	};

	it("makes one HTML file with the linked files inside it", async () => {
		const root = await folder();
		await mkdir(join(root, "css"));
		await writeFile(join(root, "css", "site.css"), "body{background:url(bg.png)}");
		await writeFile(join(root, "css", "bg.png"), "png");
		await writeFile(join(root, "logo.png"), "logo");
		const html = await htmlExport(
			home,
			localDesignFolder(() => root),
			"light",
		);
		expect(html).toContain("<title>Home &lt;1></title>");
		expect(html).toContain(
			`<style>body{background:url("data:image/png;base64,${Buffer.from("png").toString("base64")}")}</style>`,
		);
		expect(html).toContain(`src="data:image/png;base64,${Buffer.from("logo").toString("base64")}"`);
		expect(html).toContain('src="files/missing.png"');
	});

	it("writes a canvas that reads back, and refuses a manifest that does not fit", async () => {
		const files = canvasFiles([home], { "home/desktop": { x: 1, y: 2, user: true } });
		const read = async (name: string) => {
			const text = files.get(name);
			if (text === undefined) throw new Error("missing");
			return text;
		};
		expect(await readCanvas(read)).toEqual({
			designs: [home],
			places: { "home/desktop": { x: 1, y: 2, user: true } },
		});
		await expect(readCanvas(async () => '{"version":2,"designs":[],"places":{}}')).rejects.toThrow("version 1");
	});

	it("names a visual put on the canvas from its title", () => {
		expect(designName("Data flow: v2!", new Set())).toBe("data-flow-v2");
		expect(designName("数据流", new Set(["visual"]))).toBe("visual-2");
	});
});

describe("bundled design resources", () => {
	it("lists and reads them, and nothing outside their folder", async () => {
		const resources = join(process.cwd(), "resources", "design");
		expect(await readDesignResource(resources, "")).toContain("systems/default/DESIGN.md");
		expect(await readDesignResource(resources, "systems/default/DESIGN.md")).toContain("Neutral Modern");
		await expect(readDesignResource(resources, "../../package.json")).rejects.toThrow();
	});
});
