// Creates app windows: security defaults, the platform's title bar, saved size and position, and the
// `window` stream that tells the renderer about focus and full screen.
import { BrowserWindow, nativeTheme, type Rectangle, screen } from "electron";
import type { Platform } from "../shared/ipc.ts";
import type { DesktopStore } from "./store.ts";
import { Stream } from "./streams.ts";

export interface WindowOptions {
	store: DesktopStore;
	platform: Platform;
	preload: string;
	load(window: BrowserWindow): Promise<void>;
}

/** The `window` stream of each open window, by its WebContents id. */
export const windowStreams = new Map<number, Stream<"window">>();

// The window bar's colors: the canvas `--panel` and `--text` tokens.
const BAR_COLORS = {
	light: { color: "#F7F7F9", symbolColor: "#16171D" },
	dark: { color: "#14151B", symbolColor: "#ECEDF1" },
};
const BAR_HEIGHT = 40;

/** Opens the main window where it was last closed, or 1440×900 when that place is off every screen. */
export function createMainWindow(options: WindowOptions): BrowserWindow {
	const { store, platform } = options;
	const saved = store.state.window;
	const bounds =
		saved && onSomeScreen(saved)
			? { x: saved.x, y: saved.y, width: saved.width, height: saved.height }
			: { width: 1440, height: 900 };
	const window = new BrowserWindow({
		...bounds,
		minWidth: 960,
		minHeight: 640,
		show: false,
		title: "Diffra",
		backgroundColor: barColors().color,
		...titleBar(platform),
		webPreferences: {
			preload: options.preload,
			sandbox: true,
			contextIsolation: true,
			nodeIntegration: false,
			spellcheck: false,
		},
	});
	if (saved?.maximized) window.maximize();

	const contentsId = window.webContents.id;
	const read = () => ({ focused: window.isFocused(), fullscreen: window.isFullScreen() });
	const stream = new Stream("window", null, read);
	windowStreams.set(contentsId, stream);
	const publish = () => stream.publish(read());
	window.on("focus", publish);
	window.on("blur", publish);
	window.on("enter-full-screen", publish);
	window.on("leave-full-screen", publish);

	const followTheme = () => {
		window.setBackgroundColor(barColors().color);
		if (platform === "win32") window.setTitleBarOverlay({ ...barColors(), height: BAR_HEIGHT });
	};
	nativeTheme.on("updated", followTheme);

	window.on("close", () => {
		store.update((state) => ({ ...state, window: { ...window.getNormalBounds(), maximized: window.isMaximized() } }));
	});
	window.on("closed", () => {
		nativeTheme.off("updated", followTheme);
		windowStreams.delete(contentsId);
	});
	window.once("ready-to-show", () => window.show());
	options.load(window).catch((error: unknown) => console.error("Failed to load the window", error));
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
