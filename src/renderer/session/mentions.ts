// Text the Files pane puts into a session's message box (Mention: `@src/todo.js:19`): straight from a panel docked
// in the same window, and from main (the `mention` command) when the panel was popped out into its own window.
import { useEffect, useRef } from "react";
import { updateDraft } from "./drafts.ts";

const listeners = new Map<string, Set<() => void>>();

/** Adds the mention once, even when the session's composer is off screen. */
export function mention(sessionId: string, text: string): void {
	updateDraft(sessionId, (draft) => {
		const before = draft.text === "" || /\s$/.test(draft.text) ? "" : " ";
		return { ...draft, text: `${draft.text}${before}${text}${text === "@" ? "" : " "}` };
	});
	for (const listener of listeners.get(sessionId) ?? []) listener();
}

/** Lets a visible composer move its caret to a newly added mention. */
export function useMentions(sessionId: string | null, onMention: () => void): void {
	const handler = useRef(onMention);
	handler.current = onMention;
	useEffect(() => {
		if (sessionId === null) return;
		const listener = () => handler.current();
		const own = listeners.get(sessionId) ?? new Set();
		own.add(listener);
		listeners.set(sessionId, own);
		return () => {
			own.delete(listener);
			if (own.size === 0) listeners.delete(sessionId);
		};
	}, [sessionId]);
}
