// Unsent text and attachments belong to the target, not to the mounted composer. They stay in this
// window's memory only. The new-session page has its own draft (null), separate from all sessions.
import { useCallback, useSyncExternalStore } from "react";
import type { Attachment } from "./attachments.ts";

type DraftKey = string | null;

export interface Draft {
	text: string;
	attachments: readonly Attachment[];
}

const empty: Draft = { text: "", attachments: [] };
const drafts = new Map<DraftKey, Draft>();
const listeners = new Map<DraftKey, Set<() => void>>();

export function draftOf(key: DraftKey): Draft {
	return drafts.get(key) ?? empty;
}

export function updateDraft(key: DraftKey, change: (draft: Draft) => Draft): void {
	const previous = draftOf(key);
	const next = change(previous);
	if (previous === next) return;
	if (next.text === "" && next.attachments.length === 0) drafts.delete(key);
	else drafts.set(key, next);
	for (const listener of listeners.get(key) ?? []) listener();
}

export function clearDraft(key: DraftKey): void {
	updateDraft(key, () => empty);
}

/** Puts a message back in the box after a fork. */
export function leaveDraft(id: string, text: string): void {
	updateDraft(id, (draft) => ({ ...draft, text }));
}

/** What was added while the first message started goes with the new session. */
export function moveHomeDraft(sessionId: string): void {
	const draft = draftOf(null);
	updateDraft(sessionId, () => draft);
	clearDraft(null);
}

export function useDraft(key: DraftKey): Draft {
	const subscribe = useCallback(
		(listener: () => void) => {
			const own = listeners.get(key) ?? new Set();
			own.add(listener);
			listeners.set(key, own);
			return () => {
				own.delete(listener);
				if (own.size === 0) listeners.delete(key);
			};
		},
		[key],
	);
	return useSyncExternalStore(subscribe, () => draftOf(key));
}
