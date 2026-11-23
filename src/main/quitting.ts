// Asking before the app quits while a run, a goal or a loop goes on: every way of quitting (the tray, the menu,
// Cmd Q, closing the last window when the setting says Quit, Restart to update) passes `before-quit`, which waits
// for the answer. A loop does not come back after a restart: it lives only while its session is open.
import { app, type BrowserWindow, dialog, type MessageBoxOptions } from "electron";
import type { QuitQuestion } from "../shared/app-shell.ts";
import type { StringKey } from "../shared/strings.ts";

/** Asks whether to quit anyway; resolves true to quit. */
export type ConfirmQuit = (question: QuitQuestion) => Promise<boolean>;

/** Holds every quit until the user agrees, while something goes on. */
export class QuitGuard {
	private readonly question: () => QuitQuestion | null;
	private readonly confirm: ConfirmQuit;
	private readonly onKept: () => void;
	private allowed = false;
	private asking: Promise<boolean> | undefined;

	/** `onKept` runs when the user keeps the app running. */
	constructor(question: () => QuitQuestion | null, confirm: ConfirmQuit, onKept: () => void) {
		this.question = question;
		this.confirm = confirm;
		this.onKept = onKept;
		app.on("before-quit", (event) => {
			if (this.allowed || this.question() === null) return;
			event.preventDefault();
			this.ask()
				.then((quit) => {
					if (quit) app.quit();
				})
				.catch((error: unknown) => console.error("The quit question failed", error));
		});
	}

	/**
	 * Asks when something goes on, once even when asked twice; resolves whether quitting may go ahead. Once the user
	 * agreed, quitting asks no more.
	 */
	ask(): Promise<boolean> {
		const question = this.question();
		if (this.allowed || question === null) return Promise.resolve(true);
		this.asking ??= this.confirm(question)
			.then((quit) => {
				if (quit) this.allowed = true;
				else this.onKept();
				return quit;
			})
			.finally(() => {
				this.asking = undefined;
			});
		return this.asking;
	}
}

/** The system's message box with the question, over `window` when one is open. */
export function quitDialog(
	t: (key: StringKey, values?: Record<string, string>) => string,
	window: () => BrowserWindow | undefined,
): ConfirmQuit {
	return async (question) => {
		const options: MessageBoxOptions = {
			type: "warning",
			title: "Diffra",
			message: t("quit.title"),
			detail: quitDetail(question, t),
			buttons: [t("quit.confirm"), t("common.cancel")],
			defaultId: 1,
			cancelId: 1,
			noLink: true,
		};
		const parent = window();
		const { response } = parent ? await dialog.showMessageBox(parent, options) : await dialog.showMessageBox(options);
		return response === 0;
	};
}

/** What quitting stops, one line for runs, goals and loops each. */
export function quitDetail(
	question: QuitQuestion,
	t: (key: StringKey, values?: Record<string, string>) => string,
): string {
	const names = (titles: Array<string | null>) => titles.map((title) => title ?? t("session.untitled")).join(", ");
	const lines: string[] = [];
	if (question.running.length === 1) lines.push(t("quit.runningOne", { titles: names(question.running) }));
	if (question.running.length > 1) {
		lines.push(t("quit.runningMany", { count: String(question.running.length), titles: names(question.running) }));
	}
	if (question.goals.length > 0) lines.push(t("quit.goals", { titles: names(question.goals) }));
	if (question.loops.length > 0) lines.push(t("quit.loops", { titles: names(question.loops) }));
	return lines.join("\n");
}
