// The tray icon (the menu bar extra on macOS) and its menu: what waits for the user, how many sessions run, New
// session, Open Diffra, Pause goals, and Quit with what it stops. The icon is drawn in code (logo-png.ts: the logo's
// small colour version on Windows, its one-colour template image the menu bar tints on macOS), so it needs no image
// file. The end-to-end entry replaces the system tray with a recorder of the menu, so no test leaves an icon behind.
import { Menu, type MenuItemConstructorOptions, type NativeImage, nativeImage, Tray } from "electron";
import type { TrayEntry } from "../shared/app-shell.ts";
import type { StringKey } from "../shared/strings.ts";
import { type LogoImage, logoPng } from "./logo-png.ts";

/** The tray as the app uses it: a menu to show, and the icon to remove when the app quits. */
export interface SystemTray {
	show(template: MenuItemConstructorOptions[]): void;
	destroy(): void;
}

/** Makes the tray; `onClick` runs when the icon itself is clicked on Windows (macOS shows the menu instead). */
export type CreateTray = (onClick: () => void) => SystemTray;

/** What the tray's items do. */
export interface TrayActions {
	openSession(sessionId: string): void;
	newSession(): void;
	open(): void;
	pauseGoals(): void;
	quit(): void;
}

/** The system's tray icon with the app's menu. */
export function createSystemTray(platform: NodeJS.Platform): CreateTray {
	return (onClick) => {
		const tray = new Tray(trayIcon(platform));
		tray.setToolTip("Diffra");
		if (platform !== "darwin") tray.on("click", onClick);
		return {
			show: (template) => tray.setContextMenu(Menu.buildFromTemplate(template)),
			destroy: () => tray.destroy(),
		};
	};
}

/**
 * The menu's items for the entries, labelled in the interface language; a line sets off what waits from the rest,
 * and Quit from the app's actions.
 */
export function trayTemplate(
	entries: readonly TrayEntry[],
	t: (key: StringKey, values?: Record<string, string>) => string,
	actions: TrayActions,
): MenuItemConstructorOptions[] {
	return entries.flatMap((entry, index) => {
		const afterWaiting = entries[index - 1]?.kind === "waiting" && entry.kind !== "waiting";
		const item = entryItem(entry, t, actions);
		return afterWaiting || entry.kind === "quit" ? [{ type: "separator" }, item] : [item];
	});
}

function entryItem(
	entry: TrayEntry,
	t: (key: StringKey, values?: Record<string, string>) => string,
	actions: TrayActions,
): MenuItemConstructorOptions {
	switch (entry.kind) {
		case "waiting-header":
			return { label: t("tray.waiting"), enabled: false };
		case "waiting":
			return {
				label: t(entry.what === "question" ? "tray.question" : "tray.approval", {
					title: entry.title ?? t("session.untitled"),
				}),
				click: () => actions.openSession(entry.sessionId),
			};
		case "running":
			return {
				label: entry.count === 1 ? t("tray.runningOne") : t("tray.runningMany", { count: String(entry.count) }),
				enabled: false,
			};
		case "new-session":
			return {
				label: t("tray.newSession"),
				accelerator: "CmdOrCtrl+N",
				registerAccelerator: false,
				click: actions.newSession,
			};
		case "open":
			return { label: t("tray.open"), click: actions.open };
		case "pause-goals":
			return { label: t("tray.pauseGoals"), enabled: entry.goals > 0, click: actions.pauseGoals };
		case "loops-note":
			return { label: t("tray.loopsNote"), enabled: false };
		case "quit":
			return {
				label:
					entry.stops === 0
						? t("tray.quit")
						: entry.stops === 1
							? t("tray.quitStopsOne")
							: t("tray.quitStopsMany", { count: String(entry.stops) }),
				click: actions.quit,
			};
	}
}

/** The tray's icon at 1x and 2x: the logo's small version on Windows, a black template image on macOS. */
export function trayIcon(platform: NodeJS.Platform): NativeImage {
	const logo: LogoImage = platform === "darwin" ? "template" : "small";
	const image = nativeImage.createFromBuffer(logoPng(16, logo), { scaleFactor: 1 });
	image.addRepresentation({ scaleFactor: 2, buffer: logoPng(32, logo) });
	if (logo === "template") image.setTemplateImage(true);
	return image;
}
