// The browser's own profile: the `persist:browser` partition every session's Browser pane shares, apart from the
// app's own session, kept in the app's data folder, so sign-ins stay until the user clears them. Pages get no
// permission but copying to the clipboard; a download asks where to save it, starting in the system Downloads
// folder; and the user agent leaves out Electron and the app, as sites expect a browser's.
import { join } from "node:path";
import { app, session } from "electron";
import type { BrowsingData } from "../shared/ipc.ts";

/** The partition of the browser's profile. */
export const BROWSER_PARTITION = "persist:browser";

/** Sets the browser's profile up; called once, after the app is ready. */
export function setUpBrowserProfile(): void {
	const profile = session.fromPartition(BROWSER_PARTITION);
	const allowed = (permission: string) => permission === "clipboard-sanitized-write";
	profile.setPermissionRequestHandler((_contents, permission, callback) => callback(allowed(permission)));
	profile.setPermissionCheckHandler((_contents, permission) => allowed(permission));
	profile.on("will-download", (_event, item) => {
		item.setSaveDialogOptions({ defaultPath: join(app.getPath("downloads"), item.getFilename()) });
	});
	const name = app.getName().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
	profile.setUserAgent(profile.getUserAgent().replace(new RegExp(` (Electron|${name})/\\S+`, "g"), ""));
}

/** How many sites the profile keeps cookies of, and how large its cache is. */
export async function browsingData(): Promise<BrowsingData> {
	const profile = session.fromPartition(BROWSER_PARTITION);
	const cookies = await profile.cookies.get({});
	const sites = new Set(cookies.map((cookie) => (cookie.domain ?? "").replace(/^\./, "").replace(/^www\./, "")));
	return { sites: sites.size, cacheBytes: await profile.getCacheSize() };
}

/** Clears the profile's cookies, site data and cache: every sign-in in the browser ends. */
export async function clearBrowsingData(): Promise<void> {
	const profile = session.fromPartition(BROWSER_PARTITION);
	await profile.clearStorageData();
	await profile.clearCache();
}
