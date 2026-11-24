// The images of one session's conversation: those its tools returned and those the user attached. Transcript items
// carry only an id, the type and the size; windows ask for the bytes by id when a thumbnail shows. The store keeps
// the most recently used images up to a byte limit and drops the oldest; an image it dropped is read again from the
// session's entries, which keep every message as the session file has it.
import type { SessionEntry } from "@diffra-ai/cli";
import type { ImageRef } from "../shared/session.ts";

/** An image's bytes as the SDK keeps them: base64, with its type. */
export interface ImageData {
	mimeType: string;
	data: string;
}

/** Where an image is in the conversation: the nth image of a user message (by its time) or of a tool's result. */
export type ImagePlace = { kind: "user"; at: number; index: number } | { kind: "tool"; callId: string; index: number };

/** The id of the image at `place`, which says where to read it again. */
export function imageId(place: ImagePlace): string {
	return place.kind === "user" ? `u:${place.index}:${place.at}` : `t:${place.index}:${place.callId}`;
}

/** The place an id names; undefined for an id no image of this store can have (trust boundary: ids come from windows). */
export function imagePlace(id: string): ImagePlace | undefined {
	const match = /^([ut]):(\d{1,4}):(.+)$/s.exec(id);
	if (!match?.[1] || !match[2] || !match[3]) return undefined;
	const index = Number(match[2]);
	if (match[1] === "t") return { kind: "tool", callId: match[3], index };
	const at = Number(match[3]);
	return Number.isSafeInteger(at) ? { kind: "user", at, index } : undefined;
}

/** How many bytes an image's base64 data decodes to. */
export function imageBytes(data: string): number {
	const padding = data.endsWith("==") ? 2 : data.endsWith("=") ? 1 : 0;
	return Math.max(0, Math.floor((data.length * 3) / 4) - padding);
}

/** The images of a session, up to `limit` bytes of base64 kept in memory. */
export class ImageStore {
	private readonly limit: number;
	private readonly entries: () => readonly SessionEntry[];
	// In the order they were last used, the oldest first.
	private readonly kept = new Map<string, ImageData>();
	private size = 0;

	/** `entries` are the session's entries, where an image the store dropped is read again. */
	constructor(limit: number, entries: () => readonly SessionEntry[]) {
		this.limit = limit;
		this.entries = entries;
	}

	/** Keeps an image and returns what an item says of it. */
	put(place: ImagePlace, image: ImageData): ImageRef {
		const id = imageId(place);
		this.keep(id, image);
		return { id, mimeType: image.mimeType, bytes: imageBytes(image.data) };
	}

	/** The image with `id`, kept or read again from the entries; undefined when neither has it. */
	get(id: string): ImageData | undefined {
		const kept = this.kept.get(id);
		if (kept) {
			this.keep(id, kept);
			return kept;
		}
		const place = imagePlace(id);
		const found = place && findImage(this.entries(), place);
		if (found) this.keep(id, found);
		return found;
	}

	private keep(id: string, image: ImageData): void {
		const known = this.kept.get(id);
		if (known) {
			this.kept.delete(id);
			this.size -= known.data.length;
		}
		this.kept.set(id, image);
		this.size += image.data.length;
		for (const [oldest, dropped] of this.kept) {
			if (this.size <= this.limit || oldest === id) break;
			this.kept.delete(oldest);
			this.size -= dropped.data.length;
		}
	}
}

/** The images of a message's content, in order (content is a string for text-only user messages). */
export function contentImages(content: unknown): ImageData[] {
	if (!Array.isArray(content)) return [];
	const parts: unknown[] = content;
	return parts.flatMap((part) => {
		// Trust boundary: tool results are typed loosely by the SDK, and session files hold anything.
		if (typeof part !== "object" || part === null) return [];
		const fields = new Map(Object.entries(part));
		const data = fields.get("data");
		const mimeType = fields.get("mimeType");
		return fields.get("type") === "image" && typeof data === "string" && typeof mimeType === "string"
			? [{ mimeType, data }]
			: [];
	});
}

function findImage(entries: readonly SessionEntry[], place: ImagePlace): ImageData | undefined {
	for (const entry of entries) {
		if (entry.type !== "message") continue;
		const message = entry.message;
		if (place.kind === "user" && message.role === "user" && message.timestamp === place.at) {
			return contentImages(message.content)[place.index];
		}
		if (place.kind === "tool" && message.role === "toolResult" && message.toolCallId === place.callId) {
			return contentImages(message.content)[place.index];
		}
	}
	return undefined;
}
