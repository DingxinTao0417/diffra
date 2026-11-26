// Builds the static diffra.dev site into website/dist: one layout, page templates filled from the
// zh-CN and en string tables and the desktop app's release. Chinese is served at the root, English under /en/.
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(fileURLToPath(import.meta.url));
const src = join(root, "src");
const out = join(root, "dist");
const SITE = "https://diffra.dev";
const UPDATES = "https://update.diffra.dev";
const LANGS = [
	{ code: "zh-CN", prefix: "" },
	{ code: "en", prefix: "en/" },
];
const PAGES = ["index", "download", "changelog", "privacy", "terms", "404"];
const HOLE = /\{\{\s*([\w.-]+)\s*\}\}/g;

build();

/** Writes every page in every language, the assets, robots.txt and sitemap.xml. */
function build() {
	rmSync(out, { recursive: true, force: true });
	mkdirSync(out, { recursive: true });
	const layout = read("layout.html");
	const release = desktopRelease();
	for (const lang of LANGS) {
		const strings = JSON.parse(read(`i18n/${lang.code}.json`));
		const other = LANGS.find((l) => l !== lang);
		for (const page of PAGES) {
			const file = page === "index" ? "" : `${page}.html`;
			const vars = {
				...flatten(strings),
				lang: lang.code,
				page,
				base: `/${lang.prefix}`,
				canonical: `${SITE}/${lang.prefix}${file}`,
				altZh: `${SITE}/${file}`,
				altEn: `${SITE}/en/${file}`,
				switchHref: `/${other.prefix}${file}`,
				title: strings.pages[page].title,
				description: strings.pages[page].description,
				year: String(new Date().getFullYear()),
				...release,
			};
			const body = fill(readPage(page, lang.code), vars, page);
			const html = fill(layout, { ...vars, content: body }, "layout");
			const target = join(out, lang.prefix, page === "index" ? "index.html" : `${page}.html`);
			mkdirSync(dirname(target), { recursive: true });
			writeFileSync(target, html);
		}
	}
	cpSync(join(src, "assets"), join(out, "assets"), { recursive: true });
	writeFileSync(join(out, "robots.txt"), `User-agent: *\nAllow: /\nSitemap: ${SITE}/sitemap.xml\n`);
	writeFileSync(join(out, "sitemap.xml"), sitemap());
	console.log(`built ${PAGES.length * LANGS.length} pages into ${out}`);
}

// The site can publish a Mac release without changing the Windows download (or vice versa).
function desktopRelease() {
	const { mac, win } = JSON.parse(readFileSync(join(root, "releases.json"), "utf8"));
	for (const [platform, version] of Object.entries({ mac, win })) {
		if (typeof version !== "string" || !/^\d+\.\d+\.\d+$/.test(version)) {
			throw new Error(`website/releases.json: expected a release version for ${platform}`);
		}
	}
	return {
		macVersion: mac,
		winVersion: win,
		macArm64Installer: `${UPDATES}/mac/Diffra-${mac}-arm64.dmg`,
		macX64Installer: `${UPDATES}/mac/Diffra-${mac}-x64.dmg`,
		winInstaller: `${UPDATES}/win/Diffra-Setup-${win}.exe`,
	};
}

function read(path) {
	return readFileSync(join(src, path), "utf8");
}

// A page with prose per language (privacy, terms, changelog) has one file per language;
// the others share one template filled from the string tables.
function readPage(page, lang) {
	const own = `pages/${page}.${lang}.html`;
	return read(existsSync(join(src, own)) ? own : `pages/${page}.html`);
}

// Unknown keys fail the build, so a typo in a template never ships as "{{...}}".
function fill(template, vars, where) {
	return template.replace(HOLE, (_, key) => {
		if (!(key in vars)) throw new Error(`${where}: no value for {{${key}}}`);
		return vars[key];
	});
}

function flatten(value, prefix = "", into = {}) {
	for (const [key, item] of Object.entries(value)) {
		const path = prefix ? `${prefix}.${key}` : key;
		if (typeof item === "string") into[path] = item;
		else flatten(item, path, into);
	}
	return into;
}

function sitemap() {
	const urls = PAGES.filter((p) => p !== "404").flatMap((page) =>
		LANGS.map((lang) => `${SITE}/${lang.prefix}${page === "index" ? "" : `${page}.html`}`),
	);
	const items = urls.map((url) => `  <url><loc>${url}</loc></url>`).join("\n");
	return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${items}\n</urlset>\n`;
}
