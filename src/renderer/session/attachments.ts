// What the composer attaches to a message: images (picked, pasted or dropped), text files, and long pasted
// text, folded into a chip as the CLI folds a long paste. Files are read in the window with the File API, so
// main never reads a path the window names. On send, pasted text and files go into the message's text the way
// the CLI writes `@file` arguments (`<file name="…">…</file>`), and images go with it as image content. A todo the
// Todos view sent is a chip too, and goes as its reference at the end, which links the todo to the session.
import type { ImageAttachment } from "../../shared/ipc.ts";
import { todoRef } from "../../shared/todos.ts";

export type Attachment =
	| { kind: "image"; id: number; name: string; image: ImageAttachment }
	| { kind: "file"; id: number; name: string; text: string }
	| { kind: "paste"; id: number; text: string; lines: number }
	| { kind: "todo"; id: number; name: string; todoId: string };

/** What the composer sends: the text with attached files and pastes written into it, and the images. */
export interface Outgoing {
	text: string;
	images: ImageAttachment[];
}

/** A file that could not be attached, and why. */
export interface AttachFailure {
	name: string;
	reason: "too-large" | "not-text";
}

// The SDK resizes images for the model; text files go into the message whole.
const MAX_IMAGE_BYTES = 20 * 1024 * 1024;
const MAX_TEXT_BYTES = 1024 * 1024;
// A paste longer than this becomes a chip, as in the CLI's editor.
const PASTE_LINES = 10;
const PASTE_CHARS = 1000;
const IMAGE_TYPES = new Set<string>(["image/png", "image/jpeg", "image/gif", "image/webp"]);

let nextId = 0;

/** Reads files the user picked, pasted or dropped: images as images, the rest as text. */
export async function readFiles(files: readonly File[]): Promise<{ attached: Attachment[]; failed: AttachFailure[] }> {
	const attached: Attachment[] = [];
	const failed: AttachFailure[] = [];
	for (const file of files) {
		nextId += 1;
		const mimeType = file.type;
		if (isImageType(mimeType)) {
			if (file.size > MAX_IMAGE_BYTES) failed.push({ name: file.name, reason: "too-large" });
			else
				attached.push({
					kind: "image",
					id: nextId,
					name: file.name,
					image: { mimeType, data: await base64(file) },
				});
			continue;
		}
		if (file.size > MAX_TEXT_BYTES) {
			failed.push({ name: file.name, reason: "too-large" });
			continue;
		}
		const text = await file.text();
		// A NUL character means the file is binary, which a message can't carry as text.
		if (text.includes("\0")) failed.push({ name: file.name, reason: "not-text" });
		else attached.push({ kind: "file", id: nextId, name: file.name, text });
	}
	return { attached, failed };
}

/** A long paste as a chip, or null for text short enough to go into the box. */
export function foldPaste(text: string): Attachment | null {
	const lines = text.split("\n").length;
	if (lines <= PASTE_LINES && text.length <= PASTE_CHARS) return null;
	nextId += 1;
	return { kind: "paste", id: nextId, text, lines };
}

/** A todo as a chip, named by its title. */
export function todoAttachment(todoId: string, title: string): Attachment {
	nextId += 1;
	return { kind: "todo", id: nextId, name: title, todoId };
}

/** The message for the typed text and the attachments, or null when there is nothing to send. */
export function outgoing(typed: string, attachments: readonly Attachment[]): Outgoing | null {
	const parts = [typed.trim()];
	const images: ImageAttachment[] = [];
	for (const attachment of attachments) {
		if (attachment.kind === "paste") parts.push(attachment.text);
		if (attachment.kind === "file")
			parts.push(`<file name="${quoted(attachment.name)}">\n${attachment.text}\n</file>`);
		if (attachment.kind === "image") {
			parts.push(`<file name="${quoted(attachment.name)}"></file>`);
			images.push(attachment.image);
		}
	}
	const text = parts.filter((part) => part !== "").join("\n\n");
	if (text === "") return null;
	const refs = attachments.flatMap((attachment) => (attachment.kind === "todo" ? [todoRef(attachment.todoId)] : []));
	return { text: refs.length > 0 ? `${text}\n\n${refs.join(" ")}` : text, images };
}

function isImageType(type: string): type is ImageAttachment["mimeType"] {
	return IMAGE_TYPES.has(type);
}

function quoted(name: string): string {
	return name.replaceAll('"', "'");
}

function base64(file: File): Promise<string> {
	return new Promise((resolve, reject) => {
		const reader = new FileReader();
		reader.onload = () => {
			const url = String(reader.result);
			resolve(url.slice(url.indexOf(",") + 1));
		};
		reader.onerror = () => reject(reader.error ?? new Error(`Couldn't read ${file.name}.`));
		reader.readAsDataURL(file);
	});
}
