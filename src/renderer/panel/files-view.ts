// What a session's Files pane keeps in this window while other panes show: the folders open in the tree, the name
// search, and the edits whose "Diffra just edited this file" note was dismissed, by file. Main keeps the file the
// viewer shows (the session snapshot's `files`).
import { useSyncExternalStore } from "react";

export interface FilesView {
	expanded: ReadonlySet<string>;
	query: string;
	/** The transcript item of the latest edit the user dismissed the note about, by file. */
	dismissed: ReadonlyMap<string, string>;
}

const FIRST: FilesView = { expanded: new Set(), query: "", dismissed: new Map() };

interface ViewStore {
	view: FilesView;
	listeners: Set<() => void>;
	subscribe: (listener: () => void) => () => void;
	read: () => FilesView;
}

const stores = new Map<string, ViewStore>();

function store(sessionId: string): ViewStore {
	const known = stores.get(sessionId);
	if (known) return known;
	const created: ViewStore = {
		view: FIRST,
		listeners: new Set(),
		subscribe: (listener) => {
			created.listeners.add(listener);
			return () => created.listeners.delete(listener);
		},
		read: () => created.view,
	};
	stores.set(sessionId, created);
	return created;
}

/** Changes a session's Files view and tells the components that show it. */
export function updateFilesView(sessionId: string, change: (view: FilesView) => FilesView): void {
	const target = store(sessionId);
	target.view = change(target.view);
	for (const listener of target.listeners) listener();
}

/** A session's Files view in this window. */
export function useFilesView(sessionId: string): FilesView {
	const target = store(sessionId);
	return useSyncExternalStore(target.subscribe, target.read);
}

/** The folders a path is in, outermost first: "src/core/a.ts" is in "src" and "src/core". */
export function foldersOf(path: string): string[] {
	const parts = path.split("/").slice(0, -1);
	return parts.map((_, index) => parts.slice(0, index + 1).join("/"));
}
