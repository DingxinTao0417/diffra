// How the panel names each pane kind, and the shortcut the canvas gives it.
import type { PaneKind } from "../../shared/panes.ts";
import type { StringKey } from "../../shared/strings.ts";

export interface PaneInfo {
	label: StringKey;
	/** The key that opens the pane with Ctrl (⌘ on macOS), and whether Shift goes with it. */
	shortcut: { key: string; shift: boolean } | null;
}

export const PANE_INFO: Record<PaneKind, PaneInfo> = {
	changes: { label: "pane.changes", shortcut: { key: "D", shift: true } },
	terminal: { label: "pane.terminal", shortcut: { key: "`", shift: false } },
	browser: { label: "pane.browser", shortcut: { key: "B", shift: true } },
	files: { label: "pane.files", shortcut: { key: "E", shift: true } },
	design: { label: "pane.design", shortcut: null },
	"side-task": { label: "pane.sideTask", shortcut: null },
};

/** The shell of a terminal the user opens: PowerShell on Windows, elsewhere the session's own shell. */
export const USER_SHELL = window.diffra.platform === "win32" ? "powershell" : null;
