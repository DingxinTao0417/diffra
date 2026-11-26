// The edits of files open in this window's editor that are not saved yet, by session and file: the editor's whole
// state (text, selection, undo history), the text it was opened or last saved with, and the hash of the file on disk
// that text came from, which a save names (files.write). A file's tab shows only while it is on screen, so its editor
// goes when another tab shows; its draft stays here, and the editor comes back with it, also after the tab was closed.
// A draft goes once the file is saved or the edits are thrown away. Nothing is kept past the window.
import type { EditorState, Text } from "@codemirror/state";
import { useSyncExternalStore } from "react";

export interface Draft {
	state: EditorState;
	/** The text as read or last saved; the draft has edits while the state's text differs from it. */
	saved: Text;
	/** The hash of the file's bytes `saved` came from. */
	base: string;
}

const drafts = new Map<string, Draft>();
const listeners = new Set<() => void>();
// The drafts and the hashes they were read with, as one string, so components re-render only when that changes.
let known = "";

const keyOf = (sessionId: string, path: string) => `${sessionId}\n${path}`;

/** A file's draft in this window, if it has one. */
export function draftOf(sessionId: string, path: string): Draft | undefined {
	return drafts.get(keyOf(sessionId, path));
}

/** Keeps a file's draft while it has edits, and lets it go once it has none. */
export function keepDraft(sessionId: string, path: string, draft: Draft): void {
	const key = keyOf(sessionId, path);
	if (draft.state.doc.eq(draft.saved)) drafts.delete(key);
	else drafts.set(key, draft);
	const next = [...drafts].map(([each, { base }]) => `${each}\n${base}`).join("\0");
	if (next === known) return;
	known = next;
	for (const listener of listeners) listener();
}

/** Throws a file's edits away. */
export function dropDraft(sessionId: string, path: string): void {
	const draft = draftOf(sessionId, path);
	if (draft) keepDraft(sessionId, path, { ...draft, saved: draft.state.doc });
}

/** Records a save: `text` is on disk now with the hash `base`; edits typed while it was on its way stay edits. */
export function savedDraft(sessionId: string, path: string, text: string, base: string): void {
	const draft = draftOf(sessionId, path);
	if (draft) keepDraft(sessionId, path, { state: draft.state, saved: draft.state.toText(text), base });
}

/** The hash of the file a draft with edits was read from, or null without edits: for the tab and the viewer. */
export function useDraftBase(sessionId: string, path: string): string | null {
	const key = keyOf(sessionId, path);
	return useSyncExternalStore(subscribe, () => drafts.get(key)?.base ?? null);
}

function subscribe(listener: () => void): () => void {
	listeners.add(listener);
	return () => listeners.delete(listener);
}
