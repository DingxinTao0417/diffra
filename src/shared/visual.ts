// Where a visual of the conversation is served and what its page tells the card. A visual is an HTML page the agent's
// `show_visual` call wrote; main serves it under its own scheme (main/visuals.ts) to a sandboxed frame in the card.

/** The scheme main serves visuals under; the app page's CSP lets frames load it. */
export const VISUAL_SCHEME = "diffra-visual";
/** The start of every visual's address. */
export const VISUAL_PREFIX = `${VISUAL_SCHEME}://visual/`;
/** The most characters of HTML a visual may have. */
export const VISUAL_HTML_LIMIT = 300_000;

/** The address of a visual, by the session and the item (the tool call) that shows it. */
export function visualUrl(sessionId: string, itemId: string): string {
	return `${VISUAL_PREFIX}${encodeURIComponent(sessionId)}/${encodeURIComponent(itemId)}`;
}

/**
 * What a visual's page tells the card through `postMessage`: its height, so the card fits it, and a script error,
 * which the card shows under it.
 */
export type VisualMessage = { kind: "height"; height: number } | { kind: "error"; message: string };

/** The tag the messages of the script Diffra adds to every visual carry. */
export const VISUAL_MESSAGE_TAG = "diffra-visual";
// An error the card shows is cut to this many characters.
const ERROR_LIMIT = 300;

/**
 * A message a visual's frame posted, or undefined when it is none of Diffra's (trust boundary: the agent's own
 * scripts in the page can post anything).
 */
export function readVisualMessage(data: unknown): VisualMessage | undefined {
	if (typeof data !== "object" || data === null) return undefined;
	const fields = new Map(Object.entries(data));
	if (fields.get("tag") !== VISUAL_MESSAGE_TAG) return undefined;
	const kind = fields.get("kind");
	const height = fields.get("height");
	if (kind === "height" && typeof height === "number" && Number.isFinite(height) && height >= 0) {
		return { kind: "height", height: Math.ceil(height) };
	}
	const message = fields.get("message");
	if (kind === "error" && typeof message === "string") {
		return { kind: "error", message: message.length > ERROR_LIMIT ? `${message.slice(0, ERROR_LIMIT)}…` : message };
	}
	return undefined;
}
