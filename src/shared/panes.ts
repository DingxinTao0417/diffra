// The panes of a session's right panel: every kind in the order the ＋ menu lists them, which of them this
// version builds, which Diffra opens itself with its `show_pane` tool, the tabs of the panel's one strip (every
// terminal, browser page and open file is a tab of its own, next to the single Files, Changes, Design and Side task
// tabs),
// and the panel's state that main keeps per session.

export const PANES = ["changes", "terminal", "browser", "files", "design", "side-task"] as const;
export type PaneKind = (typeof PANES)[number];

/** Panes that open: all of them. */
export const BUILT_PANES = [
	"changes",
	"terminal",
	"browser",
	"files",
	"design",
	"side-task",
] as const satisfies readonly PaneKind[];
export type BuiltPane = (typeof BUILT_PANES)[number];

/** Panes Diffra can open itself. */
export const AGENT_PANES = [
	"changes",
	"terminal",
	"browser",
	"files",
	"design",
] as const satisfies readonly BuiltPane[];
export type AgentPane = (typeof AGENT_PANES)[number];

/** A panel is never narrower than this, in pixels. */
export const MIN_PANE_WIDTH = 280;
/** The widest a panel may be saved at; the window may show it narrower. */
export const MAX_PANE_WIDTH = 2000;

/**
 * A tab of the panel's strip: a terminal tab or a browser tab by its id in the session's terminals or browser, the
 * file tree, an open file by its path in the session's folder, or one of the single panes.
 */
export type PanelTab =
	| { kind: "terminal"; id: string }
	| { kind: "browser"; id: string }
	| { kind: "files" }
	| { kind: "file"; path: string }
	| { kind: "changes" }
	| { kind: "design" }
	| { kind: "side-task" };

/** What tells a tab from every other tab of a panel. */
export function tabKey(tab: PanelTab): string {
	switch (tab.kind) {
		case "terminal":
		case "browser":
			return `${tab.kind}:${tab.id}`;
		case "file":
			return `file:${tab.path}`;
		default:
			return tab.kind;
	}
}

/**
 * One session's panel: its tabs in the order they were opened, the one it shows and the tabs Diffra opened that
 * the user has not looked at yet (they get a dot), both by their key, whether it shows at all (Panel in the title
 * bar), and whether it moved into a window of its own.
 */
export interface PanelState {
	shown: boolean;
	tabs: PanelTab[];
	active: string | null;
	unseen: string[];
	poppedOut: boolean;
}

/** The tab a panel shows. */
export function activeTab(panel: PanelState): PanelTab | null {
	return panel.tabs.find((tab) => tabKey(tab) === panel.active) ?? null;
}
