// Review comments: what the user writes on lines of the Changes pane's diffs and on elements of the Design tab's
// artboards, kept with the session until they are sent to Diffra together as one user message (with the design
// comments' images), and marked sent after that.
import { randomUUID } from "node:crypto";
import type { ReviewComment } from "../shared/changes.ts";
import type { ImageAttachment } from "../shared/ipc.ts";
import type { StringKey } from "../shared/strings.ts";

/** A comment as it is added, without its id; a design comment's images are already kept. */
export type NewComment =
	| Omit<Extract<ReviewComment, { kind: "diff" }>, "id" | "sent">
	| Omit<Extract<ReviewComment, { kind: "design" }>, "id" | "sent">;

/** A design comment as a window adds it: its images are the bytes, which main keeps. */
export type NewDesignComment = Omit<Extract<ReviewComment, { kind: "design" }>, "kind" | "id" | "sent" | "images"> & {
	images: ImageAttachment[];
};

/** The comments with a new one at the end. */
export function addComment(comments: ReviewComment[], comment: NewComment): ReviewComment[] {
	return [...comments, { ...comment, id: randomUUID(), sent: false }];
}

/** The comments without one. */
export function removeComment(comments: ReviewComment[], id: string): ReviewComment[] {
	return comments.filter((comment) => comment.id !== id);
}

/**
 * The message that sends the comments not sent yet, oldest first: a line that counts them and names their files
 * and designs, then each comment: a diff comment with its file and lines and the code it is about, a design comment
 * with its design, artboard, element and the images that come with the message, and what the user wrote.
 */
export function reviewMessage(
	comments: ReviewComment[],
	t: (key: StringKey, values?: Record<string, string>) => string,
): string {
	const files = [...new Set(comments.map(commentPlace))].join(", ");
	const header =
		comments.length === 1
			? t("review.messageOne", { files })
			: t("review.message", { count: String(comments.length), files });
	let image = 0;
	const parts = comments.map((comment) => {
		if (comment.kind === "design") {
			const board = comment.board.kind === "viewport" ? comment.board.viewport : `slide ${comment.board.slide}`;
			const images = comment.images.map(() => {
				image += 1;
				return t("review.designImage", { number: String(image) });
			});
			return [
				`${t("review.designPlace", { design: comment.design, board })} \`${comment.selector}\``,
				...comment.html.split("\n").map((line) => `> ${line}`),
				...images,
				comment.text,
			].join("\n");
		}
		const lines = comment.start === comment.end ? String(comment.start) : `${comment.start}-${comment.end}`;
		const where = `${comment.path}:${lines}${comment.side === "old" ? ` ${t("review.removedLines")}` : ""}`;
		return [where, ...comment.code.map((line) => `> ${line}`), comment.text].join("\n");
	});
	return [header, ...parts].join("\n\n");
}

// What the header names a comment by: a diff comment's file name, a design comment's design.
function commentPlace(comment: ReviewComment): string {
	if (comment.kind === "design") return comment.design;
	return comment.path.split("/").at(-1) ?? comment.path;
}
