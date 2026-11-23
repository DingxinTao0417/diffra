// System notifications for decisions: a session that asks for an approval or for answers while no focused
// window shows it tells the user, and clicking the notification brings a window up at that session.
import { BrowserWindow, Notification } from "electron";
import type { Decision } from "../shared/decisions.ts";
import type { StringKey } from "../shared/strings.ts";
import type { SessionHost } from "./session-host.ts";
import { commandStreams } from "./windows.ts";

/** A notification to show, and what clicking it does. */
export interface Notice {
	title: string;
	body: string;
	click(): void;
}

export interface DecisionNotifierOptions {
	host: () => SessionHost;
	t: (key: StringKey, values?: Record<string, string>) => string;
	/** Shows the notice; the system's notifications unless the end-to-end entry records them. */
	notify: (notice: Notice) => void;
	/** The window with the sidebar, when one is open. */
	mainWindow: () => BrowserWindow | undefined;
	/** Opens a window that shows only the session, when no app window is open. */
	openSessionWindow: (sessionId: string) => void;
}

/** Returns what the session host calls when a session opens a decision. */
export function decisionNotifier(options: DecisionNotifierOptions): (sessionId: string, decision: Decision) => void {
	return (sessionId, decision) => {
		const follows = (window: BrowserWindow) => options.host().stream(sessionId)?.follows(window.webContents.id);
		if (BrowserWindow.getAllWindows().some((window) => window.isFocused() && follows(window))) return;
		const title = options
			.host()
			.list()
			.find((session) => session.id === sessionId)?.title;
		options.notify({
			title: options.t(decision.kind === "questions" ? "notify.question" : "notify.approval"),
			body: title ?? options.t("session.untitled"),
			click: () => {
				const window = BrowserWindow.getAllWindows().find(follows) ?? options.mainWindow();
				if (!window) {
					options.openSessionWindow(sessionId);
					return;
				}
				if (window.isMinimized()) window.restore();
				window.show();
				window.focus();
				commandStreams.get(window.webContents.id)?.publish({ kind: "open-session", sessionId });
			},
		});
	};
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
