// How a session's panel changes: the user opens, closes and looks at panes and shows or hides the panel;
// Diffra opens panes with `show_pane`, which never takes the panel from a pane the user has on screen. Each
// function returns the new state and never changes the one it is given.
import type { AgentPane, BuiltPane, PanelState } from "../shared/panes.ts";

/** A new session's panel: shown, with Monitor. */
export function newPanel(): PanelState {
	return { shown: true, panes: ["monitor"], active: "monitor", unseen: [], poppedOut: false };
}

/** The user opens a pane: it shows, with the panel, and counts as seen. */
export function openPane(panel: PanelState, pane: BuiltPane): PanelState {
	return {
		...panel,
		shown: true,
		panes: panel.panes.includes(pane) ? panel.panes : [...panel.panes, pane],
		active: pane,
		unseen: panel.unseen.filter((other) => other !== pane),
	};
}

/**
 * Diffra opens a pane. Its tab gets a dot until the user looks; it shows only when the panel shows no other
 * pane (hidden or empty), so it never replaces what the user is reading.
 */
export function showPane(panel: PanelState, pane: AgentPane): PanelState {
	const onScreen = panel.shown && panel.active !== null;
	if (onScreen && panel.active === pane) return panel;
	return {
		...panel,
		shown: true,
		panes: panel.panes.includes(pane) ? panel.panes : [...panel.panes, pane],
		active: onScreen ? panel.active : pane,
		unseen: panel.unseen.includes(pane) ? panel.unseen : [...panel.unseen, pane],
	};
}

/** Closes a pane; the tab after it shows, or the one before. The panel hides with its last pane. */
export function closePane(panel: PanelState, pane: BuiltPane): PanelState {
	const index = panel.panes.indexOf(pane);
	if (index === -1) return panel;
	const panes = panel.panes.filter((other) => other !== pane);
	const active = panel.active === pane ? (panes[index] ?? panes[index - 1] ?? null) : panel.active;
	return {
		...panel,
		shown: panel.shown && panes.length > 0,
		panes,
		active,
		unseen: panel.unseen.filter((other) => other !== pane),
		poppedOut: panel.poppedOut && panes.length > 0,
	};
}

/** Shows or hides the panel; shown without panes, it opens Monitor. Hiding a popped-out panel docks it. */
export function togglePanel(panel: PanelState): PanelState {
	if (panel.shown) return { ...panel, shown: false, poppedOut: false };
	return panel.active === null ? openPane(panel, "monitor") : { ...panel, shown: true };
}

/** The user looked at a pane: its tab loses its dot. */
export function seePane(panel: PanelState, pane: BuiltPane): PanelState {
	return panel.unseen.includes(pane) ? { ...panel, unseen: panel.unseen.filter((other) => other !== pane) } : panel;
}

/** The panel moved into its own window, or back into the session's. */
export function popPanel(panel: PanelState, poppedOut: boolean): PanelState {
	if (!poppedOut) return { ...panel, poppedOut: false };
	return panel.active === null
		? { ...openPane(panel, "monitor"), poppedOut: true }
		: { ...panel, shown: true, poppedOut };
}
