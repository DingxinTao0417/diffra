// How the panel shows each pane kind: its name, what the ＋ menu says about it, the shortcut the canvas gives
// it, and the width it opens at until the user drags it wider or narrower.
import type { Platform } from "../../shared/ipc.ts";
import type { PaneKind } from "../../shared/panes.ts";
import type { StringKey } from "../../shared/strings.ts";

export interface PaneInfo {
	label: StringKey;
	/** What the ＋ menu says the pane shows; null where its name says it. */
	detail: StringKey | null;
	/** The key that opens the pane with Ctrl (⌘ on macOS), and whether Shift goes with it. */
	shortcut: { key: string; shift: boolean } | null;
	width: number;
}

export const PANE_INFO: Record<PaneKind, PaneInfo> = {
	monitor: { label: "pane.monitor", detail: "pane.monitorDetail", shortcut: null, width: 320 },
	changes: { label: "pane.changes", detail: null, shortcut: { key: "D", shift: true }, width: 640 },
	terminal: { label: "pane.terminal", detail: null, shortcut: { key: "`", shift: false }, width: 600 },
	browser: { label: "pane.browser", detail: null, shortcut: { key: "B", shift: true }, width: 600 },
	files: { label: "pane.files", detail: null, shortcut: { key: "E", shift: true }, width: 600 },
	plan: { label: "pane.plan", detail: null, shortcut: null, width: 380 },
	"side-task": { label: "pane.sideTask", detail: null, shortcut: null, width: 380 },
};

/** A pane's shortcut as the ＋ menu shows it: "Ctrl Shift D", or "⌘ Shift D" on macOS. */
export function shortcutText(shortcut: NonNullable<PaneInfo["shortcut"]>, platform: Platform): string {
	return [platform === "darwin" ? "⌘" : "Ctrl", ...(shortcut.shift ? ["Shift"] : []), shortcut.key].join(" ");
}
