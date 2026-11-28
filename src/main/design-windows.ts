// The windows that load a design's page as a top-level document (design §8, Designs): the hidden window that draws
// snapshots, screenshots and exports (design-render.ts), and Present's full-screen window (design-service.ts). A page
// is served sandboxed and its policy keeps it from the network, but a document at the top has no parent frame: the
// canvas frame's `frame-src` is not in force, so a page can ask to navigate away, and the app's own navigation
// handler would open that address in the system browser. These windows therefore let in only the address main itself
// loaded, open no window at all, and the app leaves their navigation to these handlers.
import type { WebContents } from "electron";

const guarded = new WeakSet<WebContents>();

/** Whether a webContents is one of these windows, which the app's navigation handler leaves alone. */
export function isDesignWindow(contents: WebContents): boolean {
	return guarded.has(contents);
}

/**
 * Keeps a design window on the addresses main loads into it: a page's own navigation, redirect or popup is stopped
 * before anything happens to it. Returns `load`, which loads an address as main's own; earlier loads stop being one.
 */
export function guardDesignWindow(contents: WebContents): (url: string) => Promise<void> {
	let allowed: string | undefined;
	guarded.add(contents);
	contents.setWindowOpenHandler(() => ({ action: "deny" }));
	const guard = (event: { preventDefault(): void }, url: string) => {
		if (url === allowed) return;
		event.preventDefault();
	};
	contents.on("will-navigate", guard);
	contents.on("will-redirect", guard);
	return (url) => {
		allowed = url;
		return contents.loadURL(url);
	};
}
