// Text a session's composer starts with: the message a fork was made before goes back into the fork's box.
// A draft is taken once, by the first composer that shows the session.
const drafts = new Map<string, string>();

/** Leaves `text` for the composer of the session `id`. */
export function leaveDraft(id: string, text: string): void {
	drafts.set(id, text);
}

/** The text left for the session `id`, once; empty when none was left. */
export function takeDraft(id: string): string {
	const text = drafts.get(id) ?? "";
	drafts.delete(id);
	return text;
}
