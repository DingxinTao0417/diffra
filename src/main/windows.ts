// Creates app windows (the main window, session windows and popped-out panels): security defaults, the
// platform's title bar, saved size and position, the `window` stream that tells the renderer about focus and
// full screen, and the `commands` stream the menu sends to.
import { BrowserWindow, nativeTheme, type Rectangle, screen } from "electron";
import type { AppCommand, Platform } from "../shared/ipc.ts";
import type { DesktopStore } from "./store.ts";
import { Stream } from "./streams.ts";

export interface WindowOptions {
	store: DesktopStore;
	platform: Platform;
	preload: string;
	/** Loads the app page; `hash` picks what a session window shows. */
	load(window: BrowserWindow, hash: string | undefined): Promise<void>;
}

/** The `window` stream of each open window, by its WebContents id. */
export const windowStreams = new Map<number, Stream<"window">>();
/** The `commands` stream of each open window, by its WebContents id. */
export const commandStreams = new Map<number, Stream<"commands">>();

/**
 * Opens a window with the sidebar where the main window was last closed, or 1440×900 when that is off every screen;
 * `hash` (`settings=about`) opens it at a settings page.
 */
export function createMainWindow(options: WindowOptions, hash?: string): BrowserWindow {
	const saved = options.store.state.window;
	const bounds =
		saved && onSomeScreen(saved)
			? { x: saved.x, y: saved.y, width: saved.width, height: saved.height }
			: { width: 1440, height: 900 };
	const window = createWindow(options, bounds, { width: 960, height: 640 }, hash);
	if (saved?.maximized) window.maximize();
	window.on("close", () => {
		options.store.update((state) => ({
			...state,
			window: { ...window.getNormalBounds(), maximized: window.isMaximized() },
		}));
	});
	return window;
}

/** Opens a window that shows one session, without the sidebar. */
export function createSessionWindow(options: WindowOptions, sessionId: string): BrowserWindow {
	return createWindow(
		options,
		{ width: 1000, height: 780 },
		{ width: 640, height: 480 },
		`session=${encodeURIComponent(sessionId)}`,
	);
}

/** Opens a window that shows one session's right panel, popped out of the session's window. */
export function createPanelWindow(options: WindowOptions, sessionId: string): BrowserWindow {
	return createWindow(
		options,
		{ width: 560, height: 760 },
		{ width: 360, height: 400 },
		`panel=${encodeURIComponent(sessionId)}`,
	);
}

/** Sends a menu command to the focused app window. */
export function sendCommand(command: AppCommand): void {
	const window = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0];
	if (window) commandStreams.get(window.webContents.id)?.publish(command);
}

// The window bar's colors: the canvas `--panel` and `--text` tokens.
const BAR_COLORS = {
	light: { color: "#F7F7F9", symbolColor: "#16171D" },
	dark: { color: "#14151B", symbolColor: "#ECEDF1" },
};
const BAR_HEIGHT = 40;

function createWindow(
	options: WindowOptions,
	bounds: Partial<Rectangle>,
	minimum: { width: number; height: number },
	hash: string | undefined,
): BrowserWindow {
	const window = new BrowserWindow({
		...bounds,
		minWidth: minimum.width,
		minHeight: minimum.height,
		show: false,
		title: "Diffra",
		backgroundColor: barColors().color,
		...titleBar(options.platform),
		webPreferences: {
			preload: options.preload,
			sandbox: true,
			contextIsolation: true,
			nodeIntegration: false,
			spellcheck: false,
		},
	});

	const contentsId = window.webContents.id;
	const read = () => ({ focused: window.isFocused(), fullscreen: window.isFullScreen() });
	const stream = new Stream("window", null, read);
	windowStreams.set(contentsId, stream);
	commandStreams.set(contentsId, new Stream("commands", null, () => null));
	const publish = () => stream.publish(read());
	window.on("focus", publish);
	window.on("blur", publish);
	window.on("enter-full-screen", publish);
	window.on("leave-full-screen", publish);

	const followTheme = () => {
		window.setBackgroundColor(barColors().color);
		if (options.platform === "win32") window.setTitleBarOverlay({ ...barColors(), height: BAR_HEIGHT });
	};
	nativeTheme.on("updated", followTheme);
	window.on("closed", () => {
		nativeTheme.off("updated", followTheme);
		windowStreams.delete(contentsId);
		commandStreams.delete(contentsId);
	});
	window.once("ready-to-show", () => window.show());
	options.load(window, hash).catch((error: unknown) => console.error("Failed to load the window", error));
	return window;
}

function barColors() {
	return nativeTheme.shouldUseDarkColors ? BAR_COLORS.dark : BAR_COLORS.light;
}

// Windows draws its own minimize, maximize and close over our bar; macOS keeps the traffic lights.
function titleBar(platform: Platform): Electron.BrowserWindowConstructorOptions {
	if (platform === "win32")
		return { titleBarStyle: "hidden", titleBarOverlay: { ...barColors(), height: BAR_HEIGHT } };
	if (platform === "darwin") return { titleBarStyle: "hiddenInset", trafficLightPosition: { x: 14, y: 13 } };
	return {};
}

function onSomeScreen(bounds: Rectangle): boolean {
	return screen.getAllDisplays().some(({ workArea: area }) => {
		const overlapX = Math.min(area.x + area.width, bounds.x + bounds.width) - Math.max(area.x, bounds.x);
		const overlapY = Math.min(area.y + area.height, bounds.y + bounds.height) - Math.max(area.y, bounds.y);
		return overlapX >= 100 && overlapY >= 100;
	});
}
