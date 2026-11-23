// The panes of a session's right panel: every kind in the order the ＋ menu lists them, which of them this
// version builds, which Diffra opens itself with its `show_pane` tool, and the panel's state that main keeps
// per session. Later slices build the other panes and add them to BUILT_PANES and AGENT_PANES.

export const PANES = ["monitor", "changes", "terminal", "browser", "files", "plan", "side-task"] as const;
export type PaneKind = (typeof PANES)[number];

/** Panes that open; the others are listed in the ＋ menu, disabled, until their slice builds them. */
export const BUILT_PANES = [
	"monitor",
	"changes",
	"terminal",
	"browser",
	"files",
	"plan",
	"side-task",
] as const satisfies readonly PaneKind[];
export type BuiltPane = (typeof BUILT_PANES)[number];

/** Panes Diffra can open itself. */
export const AGENT_PANES = [
	"monitor",
	"changes",
	"terminal",
	"browser",
	"files",
	"plan",
] as const satisfies readonly BuiltPane[];
export type AgentPane = (typeof AGENT_PANES)[number];

/** A panel is never narrower than this, in pixels. */
export const MIN_PANE_WIDTH = 280;
/** The widest a pane may be saved at; the window may show it narrower. */
export const MAX_PANE_WIDTH = 2000;

/**
 * One session's panel: its open panes in tab order, the one it shows, the panes Diffra opened that the user
 * has not looked at yet (their tabs get a dot), whether it shows at all (Panel in the title bar), and whether it
 * moved into a window of its own.
 */
export interface PanelState {
	shown: boolean;
	panes: BuiltPane[];
	active: BuiltPane | null;
	unseen: BuiltPane[];
	poppedOut: boolean;
}
