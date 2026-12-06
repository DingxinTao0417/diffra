// The pages of a session's designs and the session's files they link, served under
// `diffra-visual://design/<token>/` (design §8, Designs). `<token>/<name>?viewport=…|slide=…&theme=…` is an artboard's
// page; `<token>/files/<path>` is a file of the session's folder, which a page links as `files/<path>`. The token is
// random per open session, so a page of one session cannot name another's.
//
// A design's page is a visual's page (visuals.ts): it runs as untrusted content in a frame with
// `sandbox="allow-scripts"`, and the CSP of its response keeps it from reaching the network. The CSP adds the session's
// own files prefix to the sources a page may load, so a design can use the project's stylesheets, fonts, images and
// scripts, and nothing else. The script Diffra adds measures the page, shows one slide of a deck, stops links, and
// picks elements for comments.
import {
	type Artboard,
	DESIGN_MESSAGE_TAG,
	DESIGN_PREFIX,
	type DesignTheme,
	isDesignName,
	PICK_HTML_LIMIT,
	SLIDE_HEIGHT,
	SLIDE_LIMIT,
	SLIDE_WIDTH,
	VIEWPORTS,
} from "../shared/design.ts";
import { fileType } from "./design-folder.ts";

/**
 * How a page is drawn: an artboard on the canvas (or in a screenshot), a slide shown full screen by Present, or a
 * deck printed whole, one slide a page.
 */
export type PageView =
	| Artboard
	| { kind: "present"; design: string; slide: number }
	| { kind: "print"; design: string };

/** What a design address names: a design's page, or a file of the session's folder. */
export type DesignTarget =
	| { kind: "page"; token: string; view: PageView; theme: DesignTheme }
	| { kind: "file"; token: string; path: string };

/** What a design address names, or undefined (trust boundary: any page can ask). */
export function designTarget(url: string): DesignTarget | undefined {
	if (!url.startsWith(DESIGN_PREFIX)) return undefined;
	const [pathPart = "", query = ""] = url.slice(DESIGN_PREFIX.length).split("#")[0]?.split("?") ?? [];
	let parts: string[];
	try {
		parts = pathPart.split("/").map((part) => decodeURIComponent(part));
	} catch {
		return undefined;
	}
	const [token, first, ...rest] = parts;
	if (!token || !first) return undefined;
	if (first === "files" && rest.length > 0) {
		const path = rest.join("/");
		return path === "" ? undefined : { kind: "file", token, path };
	}
	if (rest.length > 0 || !isDesignName(first)) return undefined;
	const params = new URLSearchParams(query);
	const theme = params.get("theme") === "dark" ? "dark" : "light";
	const viewport = VIEWPORTS.find((known) => known === params.get("viewport"));
	const slide = Number(params.get("slide"));
	const isSlide = Number.isInteger(slide) && slide >= 1 && slide <= SLIDE_LIMIT;
	const view: PageView | undefined =
		params.get("print") === "1"
			? { kind: "print", design: first }
			: viewport
				? { kind: "viewport", design: first, viewport }
				: isSlide && params.get("present") === "1"
					? { kind: "present", design: first, slide }
					: isSlide
						? { kind: "slide", design: first, slide }
						: undefined;
	return view && { kind: "page", token, view, theme };
}

/** The address of a deck printed whole, one slide a page. */
export function printUrl(token: string, name: string, theme: DesignTheme): string {
	return `${DESIGN_PREFIX}${encodeURIComponent(token)}/${encodeURIComponent(name)}?print=1&theme=${theme}`;
}

/** The address of a slide shown full screen by Present: centered on black. */
export function presentUrl(token: string, name: string, slide: number, theme: DesignTheme): string {
	return `${DESIGN_PREFIX}${encodeURIComponent(token)}/${encodeURIComponent(name)}?slide=${slide}&present=1&theme=${theme}`;
}

/** The policy of a design's page: a visual's, with the session's files as a source. */
export function designCsp(token: string): string {
	const files = `${DESIGN_PREFIX}${encodeURIComponent(token)}/files/`;
	return [
		"default-src 'none'",
		`script-src 'unsafe-inline' ${files}`,
		`style-src 'unsafe-inline' ${files}`,
		`img-src data: blob: ${files}`,
		`font-src data: ${files}`,
		`media-src data: blob: ${files}`,
		`connect-src ${files}`,
		"form-action 'none'",
		"base-uri 'none'",
	].join("; ");
}

/**
 * The page of an artboard: the design's HTML in the body of a document whose head sets the policy, the theme's
 * variables and the slide shown, and Diffra's script. A whole document the agent wrote works too: the parser folds
 * its html, head and body tags into these.
 */
export function designPage(html: string, token: string, view: PageView, theme: DesignTheme): string {
	const csp = designCsp(token);
	const slide = view.kind === "slide" || view.kind === "present" ? view.slide : view.kind === "print" ? -1 : 0;
	const present = view.kind === "present" ? PRESENT_STYLE : "";
	return `<!doctype html><html data-theme="${theme}"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${csp}"><meta name="color-scheme" content="${theme}"><style>${themeStyle(theme)}${slideStyle(slide)}${present}</style><script>${pageScript(slide, view.kind === "present")}</script></head><body>${html}</body></html>`;
}

/**
 * A page without Diffra's script and policy, for HTML export and Save to project: the theme's variables, a deck's
 * slides one under another, and the design's HTML (whose linked files the caller made `data:` URLs).
 */
export function standalonePage(html: string, title: string, deck: boolean, theme: DesignTheme): string {
	const escaped = title.replaceAll("&", "&amp;").replaceAll("<", "&lt;");
	return `<!doctype html><html data-theme="${theme}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escaped}</title><style>${themeStyle(theme)}${deck ? slideStyle(-1) : ""}</style></head><body>${html}</body></html>`;
}

// Present shows a slide in the middle of its window, on black; the page's script scales it to fit.
const PRESENT_STYLE = `html{width:100vw!important;height:100vh!important;background:#000!important}body{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);width:${SLIDE_WIDTH}px;height:${SLIDE_HEIGHT}px}`;

/** The response for a design's page; 404 when the session or the design is not open. */
export function designPageResponse(page: string | undefined, token: string): Response {
	if (page === undefined) return new Response("Not found", { status: 404 });
	return new Response(page, {
		headers: {
			"Content-Type": "text/html; charset=utf-8",
			"Content-Security-Policy": `${designCsp(token)}; sandbox allow-scripts`,
			"X-Content-Type-Options": "nosniff",
			"Cache-Control": "no-store",
		},
	});
}

/**
 * The response for a file a design links. The page's origin is opaque, so fonts, module scripts and fetches are
 * cross-origin requests: any origin may read the file, which only pages that know the session's token can name.
 */
export function designFileResponse(bytes: Buffer | undefined, path: string): Response {
	if (bytes === undefined) return new Response("Not found", { status: 404 });
	return new Response(new Uint8Array(bytes), {
		headers: {
			"Content-Type": fileType(path),
			// A file is never a page: one loaded as a document gets no scripts and no origin.
			"Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; img-src data:; sandbox",
			"Access-Control-Allow-Origin": "*",
			"X-Content-Type-Options": "nosniff",
			"Cache-Control": "no-store",
		},
	});
}

// The app's color tokens for the theme asked for (as visuals.ts has them), and the bare page: a design is drawn at
// its viewport's width with nothing around it.
function themeStyle(theme: DesignTheme): string {
	const colors =
		theme === "dark"
			? "--bg:#0e0f13;--surface:#1a1c23;--surface2:#22252f;--text:#ecedf1;--muted:#a3a8b5;--faint:#8c91a0;--border:#2b2f3b;--accent:#a78bfa;--accent-bg:rgba(167,139,250,0.14);--ok:#4ade80;--warn:#fbbf24;--err:#f87171;--info:#60a5fa"
			: "--bg:#ffffff;--surface:#ffffff;--surface2:#f2f2f5;--text:#16171d;--muted:#555a66;--faint:#636878;--border:#e4e4ea;--accent:#6d28d9;--accent-bg:rgba(124,58,237,0.09);--ok:#15803d;--warn:#a16207;--err:#dc2626;--info:#2563eb";
	return `:root{${colors};--font:system-ui,-apple-system,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;--mono:ui-monospace,"SF Mono",Consolas,monospace;color-scheme:${theme}}body{margin:0}`;
}

// A slide's page is one slide, at the slide's size; a printed deck has every slide, one a page. 0 is a prototype, -1
// the printed deck.
function slideStyle(slide: number): string {
	if (slide === 0) return "";
	const size = `width:${SLIDE_WIDTH}px;height:${SLIDE_HEIGHT}px`;
	if (slide === -1) {
		return `@page{size:${SLIDE_WIDTH}px ${SLIDE_HEIGHT}px;margin:0}section[data-slide]{${size};overflow:hidden;box-sizing:border-box;break-after:page}`;
	}
	return `html,body{${size};overflow:hidden}section[data-slide]:not([data-diffra-shown]){display:none!important}section[data-slide]{${size};overflow:hidden;box-sizing:border-box}`;
}

// Posts the page's height (a prototype's) and its uncaught errors, keeps links from navigating, shows only the slide asked for (the style hides every slide the script has not marked), and while the artboard asks, outlines the element under the pointer and posts the one clicked, which keeps its own outline until the artboard lets it go.
function pageScript(slide: number, present: boolean): string {
	return `(() => {
const TAG = ${JSON.stringify(DESIGN_MESSAGE_TAG)};
const SLIDE = ${slide};
const PRESENT = ${present};
const post = (message) => parent.postMessage({ tag: TAG, ...message }, "*");
let last = -1;
const measure = () => {
	if (SLIDE !== 0) return;
	const body = document.body;
	if (!body) return;
	const rect = body.getBoundingClientRect();
	const height = Math.ceil(Math.max(body.scrollHeight, rect.height) + Math.max(0, rect.top + scrollY));
	if (height !== last) { last = height; post({ kind: "height", height }); }
};
const showSlide = () => {
	if (SLIDE <= 0) return;
	const slides = [...document.querySelectorAll("section[data-slide]")];
	slides[SLIDE - 1]?.setAttribute("data-diffra-shown", "");
};
addEventListener("error", (event) => post({ kind: "error", message: String(event.message || event.error || "Error") }));
addEventListener("unhandledrejection", (event) => post({ kind: "error", message: String((event.reason && event.reason.message) || event.reason) }));
// Present fits the slide to the window: the page's own zoom would follow the address's host into other windows.
const fit = () => {
	const scale = Math.min(innerWidth / ${SLIDE_WIDTH}, innerHeight / ${SLIDE_HEIGHT});
	document.body.style.transform = "translate(-50%, -50%) scale(" + scale + ")";
};
if (PRESENT) addEventListener("resize", fit);
addEventListener("DOMContentLoaded", () => {
	showSlide();
	if (PRESENT) fit();
	const observer = new ResizeObserver(measure);
	observer.observe(document.body);
	observer.observe(document.documentElement);
	measure();
});
addEventListener("load", measure);
let picking = false;
// The box under the pointer, and the box that stays on the element picked for the comment being written.
const makeBox = (style) => {
	const element = document.createElement("div");
	element.style.cssText = "position:fixed;pointer-events:none;z-index:2147483647;border-radius:2px;box-sizing:border-box;" + style;
	return element;
};
const box = makeBox("border:2px solid #7c3aed;background:rgba(124,58,237,0.08)");
const chosenBox = makeBox("border:2px solid #7c3aed;background:rgba(124,58,237,0.16);box-shadow:0 0 0 2px rgba(255,255,255,0.85)");
let chosen = null;
const place = (frame, element) => {
	if (!element) { frame.remove(); return; }
	const rect = element.getBoundingClientRect();
	frame.style.left = rect.left + "px"; frame.style.top = rect.top + "px";
	frame.style.width = rect.width + "px"; frame.style.height = rect.height + "px";
	if (!frame.isConnected) document.documentElement.append(frame);
};
const outline = (element) => place(box, element === chosen ? null : element);
const choose = (element) => { chosen = element; place(chosenBox, element); };
addEventListener("resize", () => place(chosenBox, chosen));
addEventListener("scroll", () => place(chosenBox, chosen), true);
const selectorOf = (element) => {
	const parts = [];
	for (let node = element; node && node.nodeType === 1 && node !== document.documentElement; node = node.parentElement) {
		if (node.id && /^[A-Za-z][\\w-]*$/.test(node.id)) { parts.unshift("#" + node.id); break; }
		let part = node.localName;
		const parent = node.parentElement;
		if (parent) {
			const same = [...parent.children].filter((child) => child.localName === node.localName);
			if (same.length > 1) part += ":nth-of-type(" + (same.indexOf(node) + 1) + ")";
		}
		parts.unshift(part);
	}
	return parts.join(" > ");
};
const target = (event) => event.target instanceof Element && event.target !== box && event.target !== chosenBox ? event.target : null;
addEventListener("pointermove", (event) => { if (picking) outline(target(event)); }, true);
addEventListener("pointerleave", () => { if (picking) outline(null); }, true);
addEventListener("click", (event) => {
	const element = target(event);
	if (picking) {
		event.preventDefault();
		event.stopPropagation();
		if (!element) return;
		choose(element);
		outline(null);
		const rect = element.getBoundingClientRect();
		post({ kind: "picked", element: {
			selector: selectorOf(element),
			html: element.outerHTML.slice(0, ${PICK_HTML_LIMIT}),
			box: { x: rect.left + scrollX, y: rect.top + scrollY, width: rect.width, height: rect.height },
		} });
		return;
	}
	const link = element && element.closest("a[href]");
	if (link && !link.getAttribute("href").startsWith("#")) event.preventDefault();
}, true);
addEventListener("message", (event) => {
	if (event.source !== parent || !event.data || event.data.tag !== TAG) return;
	if (event.data.kind === "pick") {
		picking = event.data.on === true;
		document.documentElement.style.cursor = picking ? "crosshair" : "";
		if (!picking) { outline(null); choose(null); }
	}
	if (event.data.kind === "unpick") choose(null);
});
})();`;
}
