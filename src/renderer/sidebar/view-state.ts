// The sidebar's view state: how the projects and the default sessions are sorted, and which sections and projects
// are collapsed. It belongs to the window's page, not to the desktop store: it is kept in localStorage, and where
// that cannot be read or written the sidebar works with what it holds in memory.
import { useState } from "react";

/** The projects' orders, as the sort menu lists them; "added" is the store's order, the latest added first. */
export const PROJECT_SORTS = ["activity", "name", "added"] as const;
export type ProjectSort = (typeof PROJECT_SORTS)[number];

/** The default sessions' orders, as the sort menu lists them. */
export const SESSION_SORTS = ["updated", "name"] as const;
export type SessionSort = (typeof SESSION_SORTS)[number];

/** What `collapsed` holds for the two sections, next to the ids of collapsed projects. */
export const PROJECTS_SECTION = "section:projects";
export const DEFAULT_SECTION = "section:default";

export interface SidebarView {
	projectSort: ProjectSort;
	defaultSort: SessionSort;
	collapsed: string[];
}

const STORAGE_KEY = "diffra.sidebar";
const INITIAL: SidebarView = { projectSort: "added", defaultSort: "updated", collapsed: [] };

/** The view state and a way to change it; a change is saved for the windows opened later. */
export function useSidebarView(): [SidebarView, (change: (view: SidebarView) => SidebarView) => void] {
	const [view, setView] = useState(readView);
	const change = (next: (view: SidebarView) => SidebarView) => {
		const changed = next(view);
		setView(changed);
		try {
			localStorage.setItem(STORAGE_KEY, JSON.stringify(changed));
		} catch {
			// Storage is full or off: the window keeps the change until it closes.
		}
	};
	return [view, change];
}

function readView(): SidebarView {
	let stored: unknown;
	try {
		stored = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null");
	} catch {
		return INITIAL;
	}
	// Trust boundary: storage holds what any version of the page wrote there.
	if (typeof stored !== "object" || stored === null) return INITIAL;
	const projectSort = "projectSort" in stored ? stored.projectSort : undefined;
	const defaultSort = "defaultSort" in stored ? stored.defaultSort : undefined;
	const collapsed: unknown = "collapsed" in stored ? stored.collapsed : undefined;
	return {
		projectSort: PROJECT_SORTS.find((sort) => sort === projectSort) ?? INITIAL.projectSort,
		defaultSort: SESSION_SORTS.find((sort) => sort === defaultSort) ?? INITIAL.defaultSort,
		collapsed: Array.isArray(collapsed) ? collapsed.filter((id) => typeof id === "string") : [],
	};
}
