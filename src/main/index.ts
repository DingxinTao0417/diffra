// Main process entry: data folder, single instance, navigation rules, IPC, menu and the first window.
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
	app,
	BrowserWindow,
	type IpcMainEvent,
	type IpcMainInvokeEvent,
	ipcMain,
	Menu,
	session,
	shell,
} from "electron";
import { CHANNEL_REQUEST, CHANNEL_SUBSCRIBE, CHANNEL_UNSUBSCRIBE } from "../shared/channels.ts";
import type { Platform } from "../shared/ipc.ts";
import { resolveLanguage } from "./language.ts";
import { buildMenu, popupMenu } from "./menu.ts";
import { createDispatcher } from "./requests.ts";
import { DesktopStore } from "./store.ts";
import { createMainWindow, windowStreams } from "./windows.ts";

const APP_ID = "dev.diffra.desktop";
// Its own data folder, so nothing an earlier Diffra app left in %APPDATA%\Diffra is ever read.
const DATA_FOLDER = "diffra-desktop";
// Windows and macOS are the targets; Linux runs with the default frame.
const platform = process.platform as Platform;
const here = fileURLToPath(new URL(".", import.meta.url));
const rendererUrl = process.env.ELECTRON_RENDERER_URL;
const rendererHtml = join(here, "../renderer/index.html");
const appUrlPrefix = rendererUrl ?? pathToFileURL(join(here, "../renderer/")).href;

app.setPath("userData", app.commandLine.getSwitchValue("user-data-dir") || join(app.getPath("appData"), DATA_FOLDER));
app.setAppUserModelId(APP_ID);

if (app.requestSingleInstanceLock()) start();
else app.quit();

function start(): void {
	let mainWindow: BrowserWindow | undefined;

	app.on("second-instance", () => {
		if (!mainWindow || mainWindow.isDestroyed()) return;
		if (mainWindow.isMinimized()) mainWindow.restore();
		mainWindow.focus();
	});

	// App windows never navigate away or open popups; web links go to the system browser.
	app.on("web-contents-created", (_event, contents) => {
		contents.setWindowOpenHandler(({ url }) => {
			openIfWeb(url);
			return { action: "deny" };
		});
		contents.on("will-navigate", (event, url) => {
			if (url.startsWith(appUrlPrefix)) return;
			event.preventDefault();
			openIfWeb(url);
		});
	});

	app.on("window-all-closed", () => {
		if (platform !== "darwin") app.quit();
	});

	app.whenReady()
		.then(() => {
			session.defaultSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
			const store = DesktopStore.open(join(app.getPath("userData"), "desktop-state.json"));
			if (store.opening.kind === "newer") {
				console.warn(
					`desktop-state.json is from a newer Diffra (version ${store.opening.version}); not saving to it.`,
				);
			} else if (store.opening.kind === "invalid") {
				console.warn(`desktop-state.json could not be read; moved it to ${store.opening.movedTo}.`);
			}
			const language = resolveLanguage(store.state.settings.language, app.getPreferredSystemLanguages());
			const menu = buildMenu(language, platform);
			Menu.setApplicationMenu(menu);

			const dispatch = createDispatcher<BrowserWindow>({
				"app.info": () => ({ version: app.getVersion(), platform, language }),
				"app.menu": ({ menu: name, x, y }, window) => {
					popupMenu(menu, name, window, x, y);
					return null;
				},
			});
			ipcMain.handle(CHANNEL_REQUEST, (event, message: unknown) => {
				const window = senderWindow(event);
				if (!window) return { kind: "error", code: "bad_request", message: "Requests come only from app windows." };
				return dispatch(message, window);
			});
			ipcMain.handle(CHANNEL_SUBSCRIBE, (event, stream: unknown) => {
				const windowStream = senderWindow(event) && stream === "window" && windowStreams.get(event.sender.id);
				if (!windowStream) throw new Error(`Unknown stream: ${String(stream)}`);
				return windowStream.subscribe(event.sender);
			});
			ipcMain.on(CHANNEL_UNSUBSCRIBE, (event, stream: unknown) => {
				if (stream === "window") windowStreams.get(event.sender.id)?.unsubscribe(event.sender.id);
			});

			const open = () =>
				createMainWindow({
					store,
					platform,
					preload: join(here, "../preload/index.cjs"),
					load: (window) => (rendererUrl ? window.loadURL(rendererUrl) : window.loadFile(rendererHtml)),
				});
			mainWindow = open();
			app.on("activate", () => {
				if (BrowserWindow.getAllWindows().length === 0) mainWindow = open();
			});
		})
		.catch((error: unknown) => {
			console.error("Diffra failed to start", error);
			app.exit(1);
		});
}

// Trust boundary: only the main frame of our own windows, showing our own page, may call main.
function senderWindow(event: IpcMainInvokeEvent | IpcMainEvent): BrowserWindow | null {
	const frame = event.senderFrame;
	if (!frame || frame !== event.sender.mainFrame || !frame.url.startsWith(appUrlPrefix)) return null;
	return BrowserWindow.fromWebContents(event.sender);
}

function openIfWeb(url: string): void {
	if (url.startsWith("https://") || url.startsWith("http://")) void shell.openExternal(url);
}
