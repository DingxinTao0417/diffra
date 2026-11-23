import { describe, expect, it } from "vitest";
import type { PanelState } from "../shared/panes.ts";
import { closePane, newPanel, openPane, popPanel, seePane, showPane, togglePanel } from "./panel.ts";

const hidden: PanelState = { shown: false, panes: [], active: null, unseen: [], poppedOut: false };

describe("panel", () => {
	it("starts shown with Monitor, and opens, switches and closes panes as the user does", () => {
		expect(newPanel()).toEqual({ shown: true, panes: ["monitor"], active: "monitor", unseen: [], poppedOut: false });
		let panel = openPane(newPanel(), "side-task");
		panel = openPane(panel, "plan");
		expect(panel).toMatchObject({ panes: ["monitor", "side-task", "plan"], active: "plan" });
		// Opening an open pane switches to it and keeps the tab order.
		panel = openPane(panel, "monitor");
		expect(panel).toMatchObject({ panes: ["monitor", "side-task", "plan"], active: "monitor" });
		// Closing the pane on screen shows the tab after it, or the one before at the end.
		panel = closePane(panel, "monitor");
		expect(panel).toMatchObject({ panes: ["side-task", "plan"], active: "side-task", shown: true });
		panel = closePane(openPane(panel, "plan"), "plan");
		expect(panel).toMatchObject({ panes: ["side-task"], active: "side-task" });
		// Closing another tab keeps the one on screen.
		expect(closePane(openPane(panel, "plan"), "side-task")).toMatchObject({ panes: ["plan"], active: "plan" });
		// The last pane takes the panel with it.
		expect(closePane(panel, "side-task")).toEqual(hidden);
		expect(closePane(panel, "plan")).toBe(panel);
	});

	it("shows and hides the panel, with Monitor when it has no pane", () => {
		const shown = openPane(newPanel(), "plan");
		const off = togglePanel(shown);
		expect(off).toMatchObject({ shown: false, active: "plan" });
		expect(togglePanel(off)).toMatchObject({ shown: true, active: "plan", panes: ["monitor", "plan"] });
		expect(togglePanel(hidden)).toMatchObject({ shown: true, panes: ["monitor"], active: "monitor" });
	});

	it("lets Diffra open a pane with a dot, never taking the panel from the pane on screen", () => {
		// The user reads Monitor: Plan opens behind it with a dot.
		const behind = showPane(newPanel(), "plan");
		expect(behind).toMatchObject({ panes: ["monitor", "plan"], active: "monitor", unseen: ["plan"] });
		// Showing the pane on screen again changes nothing.
		expect(showPane(newPanel(), "monitor")).toEqual(newPanel());
		// A hidden or empty panel shows the pane, still with a dot until the user looks.
		const off = togglePanel(newPanel());
		expect(showPane(off, "plan")).toMatchObject({ shown: true, active: "plan", unseen: ["plan"] });
		expect(showPane(hidden, "plan")).toMatchObject({
			shown: true,
			panes: ["plan"],
			active: "plan",
			unseen: ["plan"],
		});
		// Looking at it, or opening it, takes the dot away.
		expect(seePane(behind, "plan").unseen).toEqual([]);
		expect(openPane(behind, "plan").unseen).toEqual([]);
		expect(seePane(newPanel(), "plan")).toEqual(newPanel());
		// Closing the pane forgets its dot.
		expect(closePane(behind, "plan").unseen).toEqual([]);
	});

	it("pops out into a window and back; hiding or closing the last pane docks it", () => {
		const popped = popPanel(togglePanel(newPanel()), true);
		expect(popped).toMatchObject({ shown: true, poppedOut: true, active: "monitor" });
		expect(popPanel(hidden, true)).toMatchObject({ shown: true, poppedOut: true, panes: ["monitor"] });
		expect(popPanel(popped, false)).toMatchObject({ shown: true, poppedOut: false });
		expect(togglePanel(popped)).toMatchObject({ shown: false, poppedOut: false });
		expect(closePane(popped, "monitor")).toMatchObject({ shown: false, poppedOut: false });
	});
});
