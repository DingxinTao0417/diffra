// The application menu: the system menu bar on macOS, and the menus the window bar opens on Windows.
import { app, type BrowserWindow, Menu, type MenuItemConstructorOptions, shell } from "electron";
import type { Language, Platform, RequestParams } from "../shared/ipc.ts";
import type { SettingsPage } from "../shared/settings.ts";
import { type StringKey, translate } from "../shared/strings.ts";
import { sendCommand } from "./windows.ts";

export type TopMenu = RequestParams<"app.menu">["menu"];

/** What the menu asks the app for: a new main window, and a settings page in the main window. */
export interface MenuActions {
	newWindow(): void;
	settings(page: SettingsPage): void;
}

/**
 * Builds the menu in the interface language. Session commands go to the focused window, Settings, About and Report
 * a problem to the main window; reload and developer tools exist only in development.
 */
export function buildMenu(language: Language, platform: Platform, actions: MenuActions): Menu {
	const t = (key: StringKey) => translate(language, key);
	const mac = platform === "darwin";
	const separator: MenuItemConstructorOptions = { type: "separator" };
	// Settings sit in the app menu on macOS and in the File menu elsewhere, with the platforms' shortcut.
	const settings: MenuItemConstructorOptions = {
		label: t("menu.settings"),
		accelerator: "CmdOrCtrl+,",
		click: () => actions.settings("general"),
	};
	const about: MenuItemConstructorOptions = {
		label: t(mac ? "menu.app.about" : "menu.help.about"),
		click: () => actions.settings("about"),
	};
	const appMenu: MenuItemConstructorOptions[] = mac
		? [
				{
					label: app.name,
					submenu: [
						about,
						separator,
						settings,
						separator,
						{ role: "hide", label: t("menu.app.hide") },
						{ role: "hideOthers", label: t("menu.app.hideOthers") },
						{ role: "unhide", label: t("menu.app.unhide") },
						separator,
						{ role: "quit", label: t("menu.app.quit") },
					],
				},
			]
		: [];
	const development: MenuItemConstructorOptions[] = app.isPackaged
		? []
		: [
				{ role: "reload", label: t("menu.view.reload") },
				{ role: "toggleDevTools", label: t("menu.view.devTools") },
				separator,
			];
	return Menu.buildFromTemplate([
		...appMenu,
		{
			id: "file",
			label: t("menu.file"),
			submenu: [
				{
					label: t("menu.file.newSession"),
					accelerator: "CmdOrCtrl+N",
					click: () => sendCommand({ kind: "new-session" }),
				},
				{ label: t("menu.file.newWindow"), accelerator: "CmdOrCtrl+Shift+N", click: () => actions.newWindow() },
				separator,
				{ label: t("menu.file.search"), accelerator: "CmdOrCtrl+K", click: () => sendCommand({ kind: "search" }) },
				{ label: t("menu.file.import"), click: () => sendCommand({ kind: "import" }) },
				...(mac ? [] : [separator, settings]),
				separator,
				{ role: "close", label: t("menu.file.closeWindow") },
				...(mac ? [] : [separator, { role: "quit", label: t("menu.file.exit") } as const]),
			],
		},
		{
			id: "edit",
			label: t("menu.edit"),
			submenu: [
				{ role: "undo", label: t("menu.edit.undo") },
				{ role: "redo", label: t("menu.edit.redo") },
				separator,
				{ role: "cut", label: t("menu.edit.cut") },
				{ role: "copy", label: t("menu.edit.copy") },
				{ role: "paste", label: t("menu.edit.paste") },
				{ role: "selectAll", label: t("menu.edit.selectAll") },
			],
		},
		{
			id: "view",
			label: t("menu.view"),
			submenu: [
				...development,
				{ role: "resetZoom", label: t("menu.view.actualSize") },
				{ role: "zoomIn", label: t("menu.view.zoomIn") },
				{ role: "zoomOut", label: t("menu.view.zoomOut") },
				separator,
				{ role: "togglefullscreen", label: t("menu.view.fullScreen") },
			],
		},
		...(mac ? [{ role: "windowMenu", label: t("menu.window") } as const] : []),
		{
			id: "help",
			label: t("menu.help"),
			submenu: [
				{ label: t("menu.help.website"), click: () => void shell.openExternal("https://diffra.dev") },
				{ label: t("menu.help.report"), click: () => actions.settings("report") },
				...(mac ? [] : [separator, about]),
			],
		},
	]);
}

/** Opens one top-level menu under the window bar button that asked for it (Windows window bar). */
export function popupMenu(menu: Menu, name: TopMenu, window: BrowserWindow, x: number, y: number): void {
	const submenu = menu.getMenuItemById(name)?.submenu;
	if (!submenu) throw new Error(`The application menu has no "${name}" menu.`);
	submenu.popup({ window, x: Math.round(x), y: Math.round(y) });
}
