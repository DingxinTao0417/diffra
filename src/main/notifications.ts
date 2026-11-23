// System notifications about sessions: a session that asks for an approval or for answers, or whose run or goal
// ended, while no focused window shows it tells the user, and clicking the notification brings a window up at that
// session. The tray's waiting sessions open the same way.
import { BrowserWindow, Notification } from "electron";
import type { StringKey } from "../shared/strings.ts";
import type { SessionHost } from "./session-host.ts";
import { commandStreams } from "./windows.ts";

/** A notification to show, and what clicking it does. */
export interface Notice {
	title: string;
	body: string;
	click(): void;
}

export interface SessionWindows {
	host: () => SessionHost;
	/** The window with the sidebar, when one is open. */
	mainWindow: () => BrowserWindow | undefined;
	/** Opens a window that shows only the session, when no app window is open. */
	openSessionWindow: (sessionId: string) => void;
}

export interface SessionNotifierOptions extends SessionWindows {
	t: (key: StringKey, values?: Record<string, string>) => string;
	/** Shows the notice; the system's notifications unless the end-to-end entry records them. */
	notify: (notice: Notice) => void;
}

/** Returns what notifies about a session, titled `title`, unless a focused window shows the session. */
export function sessionNotifier(options: SessionNotifierOptions): (sessionId: string, title: StringKey) => void {
	return (sessionId, title) => {
		const stream = options.host().stream(sessionId);
		if (BrowserWindow.getAllWindows().some((window) => window.isFocused() && stream?.follows(window.webContents.id)))
			return;
		const session = options
			.host()
			.list()
			.find((open) => open.id === sessionId);
		options.notify({
			title: options.t(title),
			body: session?.title ?? options.t("session.untitled"),
			click: () => showSession(options, sessionId),
		});
	};
}

/** Brings a window up at the session: one that shows it, else the main window, else a window of its own. */
export function showSession(options: SessionWindows, sessionId: string): void {
	const follows = (window: BrowserWindow) => options.host().stream(sessionId)?.follows(window.webContents.id);
	const window = BrowserWindow.getAllWindows().find(follows) ?? options.mainWindow();
	if (!window) {
		options.openSessionWindow(sessionId);
		return;
	}
	if (window.isMinimized()) window.restore();
	window.show();
	window.focus();
	commandStreams.get(window.webContents.id)?.publish({ kind: "open-session", sessionId });
}

// Windows drops the click of a notification whose object was garbage collected: keep each until it closes.
const showing = new Set<Notification>();

/** Shows a system notification; nothing where the system has none. */
export function showNotice(notice: Notice): void {
	if (!Notification.isSupported()) return;
	const notification = new Notification({ title: notice.title, body: notice.body });
	showing.add(notification);
	notification.on("click", () => {
		showing.delete(notification);
		notice.click();
	});
	notification.on("close", () => showing.delete(notification));
	notification.show();
}
