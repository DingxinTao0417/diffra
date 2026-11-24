// What the overview card shows besides the transcript that main follows per session: the statuses and widgets
// extensions set (`ctx.ui.setStatus`, `ctx.ui.setWidget`) and the session's background commands. Extensions color
// their text for the terminal with `ctx.ui.theme`; the overview card shows it plain.
import type { BackgroundCommand } from "@diffra-ai/cli";
import { plainText } from "../shared/plain-text.ts";
import type { BackgroundCommandSummary, ExtensionStatus, ExtensionWidget, SessionEvent } from "../shared/session.ts";

/** The statuses and widgets the extensions of one session set, as session events and for its snapshot. */
export class ExtensionDisplays {
	private readonly statuses = new Map<string, string>();
	private readonly widgets = new Map<string, string[]>();

	/** Sets or, with undefined, removes a status line. */
	setStatus(key: string, text: string | undefined): SessionEvent {
		const plain = text === undefined ? "" : oneLine(plainText(text));
		if (plain === "") this.statuses.delete(key);
		else this.statuses.set(key, plain);
		return { kind: "status", key, text: plain === "" ? null : plain };
	}

	/** Sets or, with undefined, removes a widget's lines. */
	setWidget(key: string, lines: readonly string[] | undefined): SessionEvent {
		if (lines === undefined) {
			this.widgets.delete(key);
			return { kind: "widget", key, lines: null };
		}
		const plain = lines.map(plainText);
		this.widgets.set(key, plain);
		return { kind: "widget", key, lines: plain };
	}

	/** Forgets everything, before a replaced session's extensions set their own. */
	clear(): void {
		this.statuses.clear();
		this.widgets.clear();
	}

	statusList(): ExtensionStatus[] {
		return [...this.statuses].map(([key, text]) => ({ key, text })).sort((a, b) => a.key.localeCompare(b.key));
	}

	widgetList(): ExtensionWidget[] {
		return [...this.widgets].map(([key, lines]) => ({ key, lines }));
	}
}

/** A background command as the overview card lists it. */
export function summarizeCommand(command: BackgroundCommand): BackgroundCommandSummary {
	return {
		id: command.id,
		command: command.command,
		shell: command.shell,
		status: command.status,
		exitCode: command.exitCode,
		startedAt: command.startedAt,
		endedAt: command.endedAt ?? null,
		error: command.error ?? null,
	};
}

// A status is one line, as the CLI's footer shows it.
function oneLine(text: string): string {
	return text
		.replace(/[\r\n\t]+/g, " ")
		.replace(/ +/g, " ")
		.trim();
}
