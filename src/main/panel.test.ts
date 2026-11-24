import { describe, expect, it } from "vitest";
import type { PanelState, PanelTab } from "../shared/panes.ts";
import {
	closeTab,
	devtoolsDock,
	newPanel,
	openTab,
	panelWidth,
	popPanel,
	seeTab,
	showTab,
	syncTabs,
	togglePanel,
} from "./panel.ts";

const hidden: PanelState = { shown: false, tabs: [], active: null, unseen: [], poppedOut: false };
const changes: PanelTab = { kind: "changes" };
const side: PanelTab = { kind: "side-task" };
const tree: PanelTab = { kind: "files" };
const file = (path: string): PanelTab => ({ kind: "file", path });
const terminal = (id: string): PanelTab => ({ kind: "terminal", id });
const page = (id: string): PanelTab => ({ kind: "browser", id });
const keys = (panel: PanelState) =>
	panel.tabs.map((tab) =>
		tab.kind === "file" ? tab.path : tab.kind === "terminal" || tab.kind === "browser" ? tab.id : tab.kind,
	);

describe("panel", () => {
	it("starts hidden without tabs, and keeps the tabs in the order the user opened them", () => {
		expect(newPanel()).toEqual(hidden);
		let panel = openTab(newPanel(), terminal("t1"));
		expect(panel).toMatchObject({ shown: true, tabs: [terminal("t1")], active: "terminal:t1" });
		for (const tab of [page("b1"), tree, file("src/a.ts"), terminal("t2"), changes, page("b2"), file("b.md")]) {
			panel = openTab(panel, tab);
		}
		expect(keys(panel)).toEqual(["t1", "b1", "files", "src/a.ts", "t2", "changes", "b2", "b.md"]);
		expect(panel.active).toBe("file:b.md");
		// Opening an open tab switches to it and keeps the order.
		panel = openTab(panel, page("b1"));
		expect(keys(panel)).toEqual(["t1", "b1", "files", "src/a.ts", "t2", "changes", "b2", "b.md"]);
		expect(panel.active).toBe("browser:b1");
	});

	it("opens the same file once: opening it again shows its tab", () => {
		let panel = openTab(openTab(newPanel(), file("src/a.ts")), tree);
		panel = openTab(panel, file("src/a.ts"));
		expect(panel.tabs).toEqual([file("src/a.ts"), tree]);
		expect(panel.active).toBe("file:src/a.ts");
		// Another file is another tab; a file named like a pane is still a file.
		panel = openTab(openTab(panel, file("src/b.ts")), file("changes"));
		expect(panel.tabs).toEqual([file("src/a.ts"), tree, file("src/b.ts"), file("changes")]);
		// Diffra showing an open file adds no second tab either.
		expect(showTab(panel, file("src/a.ts")).tabs).toHaveLength(4);
	});

	it("closes tabs: the tab on screen gives way to the one after it, or the one before at the end", () => {
		let panel = [changes, side, tree].reduce(openTab, newPanel());
		panel = closeTab(openTab(panel, changes), changes);
		expect(panel).toMatchObject({ tabs: [side, tree], active: "side-task", shown: true });
		panel = closeTab(openTab(panel, tree), tree);
		expect(panel).toMatchObject({ tabs: [side], active: "side-task" });
		// Closing another tab keeps the one on screen.
		expect(closeTab(openTab(panel, tree), side)).toMatchObject({ tabs: [tree], active: "files" });
		// The last tab takes the panel with it.
		expect(closeTab(panel, side)).toEqual(hidden);
		expect(closeTab(panel, tree)).toBe(panel);
		// Tabs of several kinds: the neighbor in the strip shows, whatever its kind.
		const mixed = [terminal("t1"), page("b1"), terminal("t2"), tree].reduce(openTab, newPanel());
		expect(closeTab(openTab(mixed, terminal("t2")), terminal("t2")).active).toBe("files");
		expect(closeTab(mixed, tree).active).toBe("terminal:t2");
	});

	it("shows and hides the panel with its tabs kept; without a tab it shows empty", () => {
		const shown = openTab(openTab(newPanel(), tree), terminal("t1"));
		const off = togglePanel(shown);
		expect(off).toMatchObject({ shown: false, active: "terminal:t1", tabs: [tree, terminal("t1")] });
		expect(togglePanel(off)).toEqual(shown);
		expect(togglePanel(hidden)).toEqual({ ...hidden, shown: true });
		expect(togglePanel(togglePanel(hidden))).toEqual(hidden);
	});

	it("lets Diffra open a tab with a dot, never taking the panel from the tab on screen", () => {
		// The user reads Changes: Files opens behind it with a dot.
		const reading = openTab(newPanel(), changes);
		const behind = showTab(reading, tree);
		expect(behind).toMatchObject({ tabs: [changes, tree], active: "changes", unseen: ["files"] });
		// Showing the tab on screen again changes nothing.
		expect(showTab(reading, changes)).toBe(reading);
		// A hidden or empty panel shows the tab, still with a dot until the user looks.
		const off = togglePanel(reading);
		expect(showTab(off, file("a.ts"))).toMatchObject({ shown: true, active: "file:a.ts", unseen: ["file:a.ts"] });
		expect(showTab(hidden, page("b1"))).toMatchObject({
			shown: true,
			tabs: [page("b1")],
			active: "browser:b1",
			unseen: ["browser:b1"],
		});
		expect(showTab(togglePanel(hidden), tree)).toMatchObject({ shown: true, active: "files", unseen: ["files"] });
		// Looking at it, or picking it, takes the dot away.
		expect(seeTab(behind, tree).unseen).toEqual([]);
		expect(openTab(behind, tree).unseen).toEqual([]);
		expect(seeTab(reading, tree)).toBe(reading);
		// Closing the tab forgets its dot.
		expect(closeTab(behind, tree).unseen).toEqual([]);
	});

	it("follows the terminals' and the browser's own tabs: new ones after the last, gone ones off the strip", () => {
		const reading = openTab(newPanel(), changes);
		// A tab Diffra started while the user reads Changes waits in the strip, with the terminals' dot.
		const started = syncTabs(reading, "terminal", { ids: ["t1"], active: "t1", unseen: ["t1"] });
		expect(started).toMatchObject({ tabs: [changes, terminal("t1")], active: "changes", unseen: ["terminal:t1"] });
		// The same tabs again change nothing.
		expect(syncTabs(started, "terminal", { ids: ["t1"], active: "t1", unseen: ["t1"] })).toBe(started);
		// The terminals took the dot away: the strip does too. The browser's dots are the panel's own.
		const dotted = showTab(syncTabs(started, "browser", { ids: ["b1"], active: "b1", unseen: null }), page("b1"));
		const seen = syncTabs(dotted, "terminal", { ids: ["t1"], active: "t1", unseen: [] });
		expect(seen.unseen).toEqual(["browser:b1"]);
		expect(syncTabs(seen, "browser", { ids: ["b1"], active: "b1", unseen: null })).toBe(seen);
		// While a terminal shows, the panel follows the tab the terminals show: a tab the user opened there.
		const atTerminal = openTab(seen, terminal("t1"));
		const second = syncTabs(atTerminal, "terminal", { ids: ["t1", "t2"], active: "t2", unseen: [] });
		expect(second).toMatchObject({ active: "terminal:t2", shown: true });
		expect(keys(second)).toEqual(["changes", "t1", "b1", "t2"]);
		// A page that opens a tab while another kind shows only adds it.
		expect(syncTabs(second, "browser", { ids: ["b1", "b2"], active: "b2", unseen: null })).toMatchObject({
			active: "terminal:t2",
		});
		// The tab on screen went away with its shell: the terminals' next one shows, else the strip's neighbor.
		expect(syncTabs(second, "terminal", { ids: ["t1"], active: "t1", unseen: [] }).active).toBe("terminal:t1");
		const none = syncTabs(second, "terminal", { ids: [], active: null, unseen: [] });
		expect(none).toMatchObject({ tabs: [changes, page("b1")], active: "browser:b1" });
		// An empty, hidden panel takes the tab and stays hidden; its last tab gone, a shown panel hides.
		const background = syncTabs(hidden, "terminal", {
			ids: ["command:1"],
			active: "command:1",
			unseen: ["command:1"],
		});
		expect(background).toMatchObject({ shown: false, active: "terminal:command:1", unseen: ["terminal:command:1"] });
		expect(syncTabs(openTab(hidden, terminal("t1")), "terminal", { ids: [], active: null, unseen: [] })).toEqual(
			hidden,
		);
	});

	it("pops out into a window and back; hiding or closing the last tab docks it", () => {
		const popped = popPanel(togglePanel(openTab(newPanel(), tree)), true);
		expect(popped).toMatchObject({ shown: true, poppedOut: true, active: "files" });
		// A panel without tabs has nothing to pop out.
		expect(popPanel(hidden, true)).toBe(hidden);
		expect(popPanel(popped, false)).toMatchObject({ shown: true, poppedOut: false });
		expect(togglePanel(popped)).toMatchObject({ shown: false, poppedOut: false });
		expect(closeTab(popped, tree)).toMatchObject({ shown: false, poppedOut: false });
	});

	it("reads the panel's width from the store's layout, ignoring the widths earlier versions kept per pane", () => {
		expect(panelWidth(undefined)).toBeNull();
		expect(panelWidth({ widths: { monitor: 360, changes: 640, terminal: 600, plan: 380 } })).toBeNull();
		expect(panelWidth({ widths: { changes: 640, panel: 820 } })).toBe(820);
	});

	it("docks DevTools at the right until the store says otherwise, with the sizes it keeps per side", () => {
		expect(devtoolsDock(undefined)).toEqual({ side: "right", width: null, height: null });
		// A layout from before DevTools docked in the pane.
		expect(devtoolsDock({ widths: { panel: 820 } })).toEqual({ side: "right", width: null, height: null });
		expect(devtoolsDock({ widths: {}, devtools: { side: "bottom", width: 480 } })).toEqual({
			side: "bottom",
			width: 480,
			height: null,
		});
	});
});
