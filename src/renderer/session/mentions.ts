// Text the Files pane puts into a session's message box (Mention: `@src/todo.js:19`): straight from a panel docked
// in the same window, and from main (the `mention` command) when the panel was popped out into its own window.
import { useEffect, useRef } from "react";

const listeners = new Map<string, Set<(text: string) => void>>();

/** Puts `text` into the message box of the session in this window, when one shows it. */
export function mention(sessionId: string, text: string): void {
	for (const listener of listeners.get(sessionId) ?? []) listener(text);
}

/** Calls `onMention` with the text mentioned in the session's message box. */
export function useMentions(sessionId: string, onMention: (text: string) => void): void {
	const handler = useRef(onMention);
	handler.current = onMention;
	useEffect(() => {
		const listener = (text: string) => handler.current(text);
		const own = listeners.get(sessionId) ?? new Set();
		own.add(listener);
		listeners.set(sessionId, own);
		return () => {
			own.delete(listener);
		};
	}, [sessionId]);
}
