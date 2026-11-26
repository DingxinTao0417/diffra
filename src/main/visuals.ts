// The pages of the conversation's visuals: the HTML the agent's `show_visual` call wrote, served under
// `diffra-visual://visual/<session>/<item>` to the sandboxed frame of its card (session/VisualCard).
//
// The agent writes the page, so it runs as untrusted content: the frame has `sandbox="allow-scripts"` (an opaque
// origin: no access to the app page, its storage or other visuals; no pop-ups, dialogs, downloads, forms or top
// navigation), and the page's CSP allows only its own inline scripts and styles and data: and blob: images, fonts and
// media: nothing loads from the network or from the app, and nothing it shows can be sent anywhere. The app page's
// own CSP (`frame-src blob: diffra-visual:`) keeps the frame from navigating to any other page; the script Diffra adds
// stops link clicks, so a link does not leave the frame on an error page. Only the app's default session serves the
// scheme; the Browser pane's profile does not have it.
import { VISUAL_MESSAGE_TAG, VISUAL_PREFIX } from "../shared/visual.ts";

/** The policy every visual's page gets, as a response header (which can also sandbox it) and in its head. */
export const VISUAL_CSP =
	"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; form-action 'none'; base-uri 'none'";

/** The session and the item a visual's address names, or undefined (trust boundary: any page can ask). */
export function visualTarget(url: string): { sessionId: string; itemId: string } | undefined {
	if (!url.startsWith(VISUAL_PREFIX)) return undefined;
	const parts = url.slice(VISUAL_PREFIX.length).split(/[?#]/)[0]?.split("/") ?? [];
	if (parts.length !== 2 || !parts[0] || !parts[1]) return undefined;
	try {
		return { sessionId: decodeURIComponent(parts[0]), itemId: decodeURIComponent(parts[1]) };
	} catch {
		return undefined;
	}
}

/**
 * The page a visual's frame loads: the agent's HTML in the body of a document whose head sets the policy, the app's
 * theme as CSS variables, and a script that tells the card the page's height and its script errors. A whole
 * document the agent wrote works too: the parser folds its html, head and body tags into these.
 */
export function visualPage(html: string): string {
	return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${VISUAL_CSP}"><meta name="color-scheme" content="light dark"><style>${THEME}</style><script>${REPORTER}</script></head><body>${html}</body></html>`;
}

/** The response for a visual's address: the page, or 404 when the session or the visual is not open. */
export function visualResponse(html: string | undefined): Response {
	if (html === undefined) return new Response("Not found", { status: 404 });
	return new Response(visualPage(html), {
		headers: {
			"Content-Type": "text/html; charset=utf-8",
			"Content-Security-Policy": `${VISUAL_CSP}; sandbox allow-scripts`,
			"X-Content-Type-Options": "nosniff",
			"Cache-Control": "no-store",
		},
	});
}

// The canvas tokens of renderer/styles/tokens.css the agent can use, for light and dark; the frame cannot read the
// app page's variables. The fonts are the system's: the app's bundled ones are not served to visuals.
const THEME = [
	":root{--bg:#ffffff;--surface:#ffffff;--surface2:#f2f2f5;--text:#16171d;--muted:#555a66;--faint:#636878;--border:#e4e4ea;--accent:#6d28d9;--accent-bg:rgba(124,58,237,0.09);--ok:#15803d;--warn:#a16207;--err:#dc2626;--info:#2563eb;",
	'--font:system-ui,-apple-system,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;--mono:ui-monospace,"SF Mono",Consolas,monospace;color-scheme:light dark}',
	"@media (prefers-color-scheme: dark){:root{--bg:#0e0f13;--surface:#1a1c23;--surface2:#22252f;--text:#ecedf1;--muted:#a3a8b5;--faint:#8c91a0;--border:#2b2f3b;--accent:#a78bfa;--accent-bg:rgba(167,139,250,0.14);--ok:#4ade80;--warn:#fbbf24;--err:#f87171;--info:#60a5fa}}",
	"html{background:var(--surface);color:var(--text);font:14px/1.55 var(--font)}body{margin:0;padding:16px}",
].join("");

// Posts the body's height whenever it changes (the body, not the document: the document is at least as tall as the
// frame, so it would never let the card shrink) and the page's uncaught errors, and keeps links from navigating.
const REPORTER = `(() => {
const post = (message) => parent.postMessage({ tag: ${JSON.stringify(VISUAL_MESSAGE_TAG)}, ...message }, "*");
let last = -1;
const measure = () => {
	const body = document.body;
	if (!body) return;
	const height = Math.ceil(Math.max(body.scrollHeight, body.getBoundingClientRect().height));
	if (height !== last) { last = height; post({ kind: "height", height }); }
};
addEventListener("error", (event) => post({ kind: "error", message: String(event.message || event.error || "Error") }));
addEventListener("unhandledrejection", (event) => post({ kind: "error", message: String((event.reason && event.reason.message) || event.reason) }));
addEventListener("DOMContentLoaded", () => {
	const observer = new ResizeObserver(measure);
	observer.observe(document.body);
	observer.observe(document.documentElement);
	measure();
});
addEventListener("load", measure);
addEventListener("click", (event) => {
	const link = event.target instanceof Element && event.target.closest("a[href]");
	if (link && !link.getAttribute("href").startsWith("#")) event.preventDefault();
}, true);
})();`;
