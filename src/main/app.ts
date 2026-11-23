// The main process: data folder, single instance, navigation rules, sessions, IPC, menu and the first window.
import { randomUUID } from "node:crypto";
import { basename, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
	app,
	BrowserWindow,
	dialog,
	type IpcMainEvent,
	type IpcMainInvokeEvent,
	ipcMain,
	Menu,
	session,
	shell,
} from "electron";
import { CHANNEL_REQUEST, CHANNEL_SUBSCRIBE, CHANNEL_UNSUBSCRIBE } from "../shared/channels.ts";
import type { Platform, Workspace, WorkspacesSnapshot } from "../shared/ipc.ts";
import { type StringKey, translate } from "../shared/strings.ts";
import { resolveLanguage } from "./language.ts";
import { buildMenu, popupMenu } from "./menu.ts";
import { createDispatcher } from "./requests.ts";
import { SessionHost, type SessionHostOptions } from "./session-host.ts";
import { DesktopStore, type StoredWorkspace } from "./store.ts";
import { Stream } from "./streams.ts";
import { createMainWindow, windowStreams } from "./windows.ts";

export interface AppOptions {
	/** See SessionHostOptions; the end-to-end entry registers the faux model here. */
	prepareModels?: SessionHostOptions["prepareModels"];
	/** Asks for a folder to open; the system folder dialog unless the end-to-end entry answers itself. */
	pickFolder?: (window: BrowserWindow) => Promise<string | undefined>;
}

const APP_ID = "dev.diffra.desktop";
// Its own data folder, so nothing an earlier Diffra app left in %APPDATA%\Diffra is ever read.
const DATA_FOLDER = "diffra-desktop";
// Windows and macOS are the targets; Linux runs with the default frame.
const platform = process.platform as Platform;
const here = fileURLToPath(new URL(".", import.meta.url));
const rendererUrl = process.env.ELECTRON_RENDERER_URL;
const rendererHtml = join(here, "../renderer/index.html");
const appUrlPrefix = rendererUrl ?? pathToFileURL(join(here, "../renderer/")).href;

/** Starts the app; the process quits instead when another instance already runs. */
export function startApp(options: AppOptions): void {
	app.setPath(
		"userData",
		app.commandLine.getSwitchValue("user-data-dir") || join(app.getPath("appData"), DATA_FOLDER),
	);
	app.setAppUserModelId(APP_ID);
	if (app.requestSingleInstanceLock()) start(options);
	else app.quit();
}

function start(options: AppOptions): void {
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

			const readWorkspaces = (): WorkspacesSnapshot => ({
				workspaces: store.state.workspaces.map(toWorkspace),
				sessions: host.summaries(),
			});
			const workspacesStream = new Stream("workspaces", null, readWorkspaces);
			const host = new SessionHost({
				t: (key: StringKey, values?: Record<string, string>) => translate(language, key, values),
				onChange: () => workspacesStream.publish(readWorkspaces()),
				prepareModels: options.prepareModels,
			});
			stopSessionsBeforeQuit(host);
			const pickFolder = options.pickFolder ?? pickFolderWithDialog;

			const dispatch = createDispatcher<BrowserWindow>({
				"app.info": () => ({ version: app.getVersion(), platform, language }),
				"app.menu": ({ menu: name, x, y }, window) => {
					popupMenu(menu, name, window, x, y);
					return null;
				},
				"workspace.pickFolder": async (_params, window) => {
					const folder = await pickFolder(window);
					if (folder === undefined) return null;
					const workspace = openWorkspace(store, folder);
					workspacesStream.publish(readWorkspaces());
					return toWorkspace(workspace);
				},
				"session.create": async ({ workspaceId }) => {
					const workspace = store.state.workspaces.find(({ id }) => id === workspaceId);
					if (!workspace) throw new Error(`No workspace ${workspaceId}.`);
					return { sessionId: await host.create(workspace) };
				},
				"session.prompt": ({ sessionId, text }) => {
					host.prompt(sessionId, text);
					return null;
				},
				"session.followUp": ({ sessionId, text }) => {
					host.followUp(sessionId, text);
					return null;
				},
				"session.abort": async ({ sessionId }) => {
					await host.abort(sessionId);
					return null;
				},
			});
			ipcMain.handle(CHANNEL_REQUEST, (event, message: unknown) => {
				const window = senderWindow(event);
				if (!window) return { kind: "error", code: "bad_request", message: "Requests come only from app windows." };
				return dispatch(message, window);
			});
			// Trust boundary: the stream name and key come from a renderer process.
			const findStream = (stream: unknown, key: unknown, contentsId: number) => {
				if (stream === "window") return windowStreams.get(contentsId);
				if (stream === "workspaces") return workspacesStream;
				if (stream === "session" && typeof key === "string") return host.stream(key);
				return undefined;
			};
			ipcMain.handle(CHANNEL_SUBSCRIBE, (event, stream: unknown, key: unknown) => {
				const found = senderWindow(event) && findStream(stream, key, event.sender.id);
				if (!found) throw new Error(`Unknown stream: ${String(stream)} ${String(key)}`);
				return found.subscribe(event.sender);
			});
			ipcMain.on(CHANNEL_UNSUBSCRIBE, (event, stream: unknown, key: unknown) => {
				findStream(stream, key, event.sender.id)?.unsubscribe(event.sender.id);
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

// Sessions write their files and credentials as they go; quitting waits until every runtime has stopped.
function stopSessionsBeforeQuit(host: SessionHost): void {
	let stopped = false;
	app.on("will-quit", (event) => {
		if (stopped) return;
		event.preventDefault();
		host
			.dispose()
			.catch((error: unknown) => console.error("Failed to stop the sessions", error))
			.finally(() => {
				stopped = true;
				// Electron ignores app.quit() until every will-quit handler has returned, and with no sessions
				// dispose() settles before that: quit on the next turn of the event loop.
				setImmediate(() => app.quit());
			});
	});
}

// A folder opened again moves to the front instead of becoming a second workspace.
function openWorkspace(store: DesktopStore, folder: string): StoredWorkspace {
	const path = resolve(folder);
	const workspace = store.state.workspaces.find((existing) => existing.folder === path) ?? {
		id: randomUUID(),
		folder: path,
	};
	store.update((state) => ({
		...state,
		workspaces: [workspace, ...state.workspaces.filter(({ id }) => id !== workspace.id)],
	}));
	return workspace;
}

function toWorkspace(workspace: StoredWorkspace): Workspace {
	return { ...workspace, name: basename(workspace.folder) || workspace.folder };
}

async function pickFolderWithDialog(window: BrowserWindow): Promise<string | undefined> {
	const result = await dialog.showOpenDialog(window, { properties: ["openDirectory", "createDirectory"] });
	return result.canceled ? undefined : result.filePaths[0];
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
