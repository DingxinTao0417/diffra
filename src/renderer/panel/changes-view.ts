// What a session's Changes pane shows in this window: its scope, the file picked, whether the commit dialog was
// asked for (the overview card's "Commit or push…"), what the last commit, push or pull request did or why it
// failed, and how many files the pane last listed, for its tab. The transcript, the pill over the composer and the
// overview card open the pane at a scope (and a file in it) through `openChanges`.
import { useSyncExternalStore } from "react";
import type { ChangeScope, CommitMade, GitFailure } from "../../shared/changes.ts";
import { request } from "../request.ts";

/** A step of committing that can fail. */
export type GitStep = "commit" | "push" | "pull-request" | "merge";

/** What the pane says after a commit, a push or a pull request, until the next one or Dismiss. */
export type ChangesNote =
	| { kind: "committed"; commit: CommitMade }
	| { kind: "pushed"; to: string }
	| { kind: "pull-request"; number: number }
	| { kind: "failed"; step: GitStep; failure: GitFailure };

export interface ChangesView {
	scope: ChangeScope;
	/** Explicit turn opened from its transcript card, rather than a repository scope. */
	turnId: string | null;
	/** The commit dialog opens when the pane shows next. */
	commitAsked: boolean;
	notes: ChangesNote[];
	/** Files the pane last listed; null until it listed them. */
	count: number | null;
}

const FIRST: ChangesView = {
	scope: { kind: "uncommitted" },
	turnId: null,
	commitAsked: false,
	notes: [],
	count: null,
};

interface ViewStore {
	view: ChangesView;
	listeners: Set<() => void>;
	subscribe: (listener: () => void) => () => void;
	read: () => ChangesView;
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

/** Changes a session's view and tells the components that show it. */
export function updateChangesView(sessionId: string, change: (view: ChangesView) => ChangesView): void {
	const target = store(sessionId);
	target.view = change(target.view);
	for (const listener of target.listeners) listener();
}

/** A session's Changes view in this window. */
export function useChangesView(sessionId: string): ChangesView {
	const target = store(sessionId);
	return useSyncExternalStore(target.subscribe, target.read);
}

/** Opens the Changes pane, at a scope (and a file in it), and with the commit dialog when asked. */
export function openChanges(
	sessionId: string,
	options: { scope?: ChangeScope; turnId?: string; commit?: boolean },
): Promise<null> {
	updateChangesView(sessionId, (view) => ({
		...view,
		scope: options.scope ?? view.scope,
		turnId: options.turnId ?? null,
		commitAsked: options.commit ?? false,
	}));
	return request("panel.open", { sessionId, pane: "changes" });
}
