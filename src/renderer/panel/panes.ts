// How the panel names each pane kind, and the shortcut the canvas gives it.
import type { Platform } from "../../shared/ipc.ts";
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
	"side-task": { label: "pane.sideTask", shortcut: null },
};

/** A pane's shortcut as the ＋ menu shows it: "Ctrl Shift D", or "⌘ Shift D" on macOS. */
export function shortcutText(shortcut: NonNullable<PaneInfo["shortcut"]>, platform: Platform): string {
	return [platform === "darwin" ? "⌘" : "Ctrl", ...(shortcut.shift ? ["Shift"] : []), shortcut.key].join(" ");
}
