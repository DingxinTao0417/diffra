// How a session's panel changes: the user opens, picks, closes and looks at tabs and shows or hides the panel;
// Diffra opens tabs (`show_pane`, its terminal and browser tools), which never takes the panel from a tab the user
// has on screen; and the terminals and the browser, which own their tabs, add and remove them. Each function
// returns the new state and never changes the one it is given. Also here: the panel's width in the desktop store, and
// where the Browser pane docks DevTools.
import type { DevtoolsDock, DockSide } from "../shared/browser.ts";
import { type PanelState, type PanelTab, tabKey } from "../shared/panes.ts";

/** The tabs a session's terminals or browser have now: their ids in order, the one that kind shows, and the dots. */
export interface OwnedTabs {
	ids: string[];
	active: string | null;
	/** The tabs with a dot, where the owner keeps the dots itself; null where the panel does. */
	unseen: string[] | null;
}

/** A new session's panel: hidden, without tabs, until the user or Diffra opens one. */
export function newPanel(): PanelState {
	return { shown: false, tabs: [], active: null, unseen: [], poppedOut: false };
}

/** The user opens or picks a tab: it shows, with the panel, and counts as seen; a new one goes after the last. */
export function openTab(panel: PanelState, tab: PanelTab): PanelState {
	const key = tabKey(tab);
	return {
		...panel,
		shown: true,
		tabs: has(panel, key) ? panel.tabs : [...panel.tabs, tab],
		active: key,
		unseen: panel.unseen.filter((other) => other !== key),
	};
}

/**
 * Diffra opens a tab. It gets a dot until the user looks; it shows only when the panel shows no other tab (hidden
 * or empty), so it never replaces what the user is reading.
 */
export function showTab(panel: PanelState, tab: PanelTab): PanelState {
	const key = tabKey(tab);
	const onScreen = panel.shown && panel.active !== null;
	if (onScreen && panel.active === key) return panel;
	return {
		...panel,
		shown: true,
		tabs: has(panel, key) ? panel.tabs : [...panel.tabs, tab],
		active: onScreen ? panel.active : key,
		unseen: panel.unseen.includes(key) ? panel.unseen : [...panel.unseen, key],
	};
}

/** Closes a tab; the tab after it shows, or the one before. The panel hides with its last tab. */
export function closeTab(panel: PanelState, tab: PanelTab): PanelState {
	const key = tabKey(tab);
	const index = panel.tabs.findIndex((other) => tabKey(other) === key);
	if (index === -1) return panel;
	const tabs = panel.tabs.filter((other) => tabKey(other) !== key);
	const next = tabs[index] ?? tabs[index - 1];
	return {
		...panel,
		shown: panel.shown && tabs.length > 0,
		tabs,
		active: panel.active === key ? (next ? tabKey(next) : null) : panel.active,
		unseen: panel.unseen.filter((other) => other !== key),
		poppedOut: panel.poppedOut && tabs.length > 0,
	};
}

/**
 * The terminals or the browser changed their tabs: tabs that are gone leave the strip and new ones go after the
 * last. While the panel shows a tab of that kind it follows the one the owner shows (a tab the user opened there,
 * a page that opened a tab); a tab of another kind stays. An empty panel takes the owner's tab without showing.
 */
export function syncTabs(panel: PanelState, kind: "terminal" | "browser", owned: OwnedTabs): PanelState {
	const kept = panel.tabs.filter((tab) => tab.kind !== kind || owned.ids.includes(tab.id));
	const known = new Set(kept.map(tabKey));
	const tabs = [...kept, ...owned.ids.map((id) => ({ kind, id })).filter((tab) => !known.has(tabKey(tab)))];
	const index = panel.tabs.findIndex((tab) => tabKey(tab) === panel.active);
	const shown = panel.tabs[index];
	// Where the tab on screen was among the tabs that stay: its neighbor shows when it is gone.
	const at = panel.tabs.slice(0, Math.max(index, 0)).filter((tab) => known.has(tabKey(tab))).length;
	const next = kept[at] ?? kept[at - 1];
	const active =
		(shown === undefined || shown.kind === kind) && owned.active !== null
			? tabKey({ kind, id: owned.active })
			: shown && known.has(tabKey(shown))
				? panel.active
				: next
					? tabKey(next)
					: null;
	const unseen = tabs
		.filter((tab) =>
			tab.kind === kind && owned.unseen ? owned.unseen.includes(tab.id) : panel.unseen.includes(tabKey(tab)),
		)
		.map(tabKey);
	if (
		active === panel.active &&
		tabs.length === panel.tabs.length &&
		tabs.every((tab, place) => tab === panel.tabs[place]) &&
		unseen.join("\n") === panel.unseen.join("\n")
	) {
		return panel;
	}
	return {
		shown: panel.shown && tabs.length > 0,
		tabs,
		active,
		unseen,
		poppedOut: panel.poppedOut && tabs.length > 0,
	};
}

/** Shows or hides the panel; without tabs it shows a hint. Hiding a popped-out panel docks it. */
export function togglePanel(panel: PanelState): PanelState {
	return panel.shown ? { ...panel, shown: false, poppedOut: false } : { ...panel, shown: true };
}

/** The user looked at a tab: it loses its dot. */
export function seeTab(panel: PanelState, tab: PanelTab): PanelState {
	const key = tabKey(tab);
	return panel.unseen.includes(key) ? { ...panel, unseen: panel.unseen.filter((other) => other !== key) } : panel;
}

/** The panel moved into its own window, or back into the session's; a panel without tabs stays where it is. */
export function popPanel(panel: PanelState, poppedOut: boolean): PanelState {
	if (!poppedOut) return { ...panel, poppedOut: false };
	return panel.active === null ? panel : { ...panel, shown: true, poppedOut };
}

/**
 * The width the user gave the panel, from the desktop store's layout; null opens it at half of the session's area.
 * Widths earlier versions kept per pane kind (`changes`, `monitor`) are ignored: the panel is one strip now.
 */
export function panelWidth(layout: { widths: Record<string, number> } | undefined): number | null {
	return layout?.widths.panel ?? null;
}

/** Where the Browser pane docks DevTools, from the stored layout: at the right until the user picks the bottom. */
export function devtoolsDock(
	layout:
		| { widths: Record<string, number>; devtools?: { side: DockSide; width?: number; height?: number } }
		| undefined,
): DevtoolsDock {
	const saved = layout?.devtools;
	return { side: saved?.side ?? "right", width: saved?.width ?? null, height: saved?.height ?? null };
}

function has(panel: PanelState, key: string): boolean {
	return panel.tabs.some((tab) => tabKey(tab) === key);
}
