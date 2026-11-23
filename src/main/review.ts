// Review comments: what the user writes on lines of the Changes pane's diffs, kept with the session until they
// are sent to Diffra together as one user message, and marked sent after that.
import { randomUUID } from "node:crypto";
import type { ReviewComment } from "../shared/changes.ts";
import type { StringKey } from "../shared/strings.ts";

/** A comment as a window adds it. */
export type NewComment = Omit<ReviewComment, "id" | "sent">;

/** The comments with a new one at the end. */
export function addComment(comments: ReviewComment[], comment: NewComment): ReviewComment[] {
	return [...comments, { ...comment, id: randomUUID(), sent: false }];
}

/** The comments without one. */
export function removeComment(comments: ReviewComment[], id: string): ReviewComment[] {
	return comments.filter((comment) => comment.id !== id);
}

/**
 * The message that sends the comments not sent yet, oldest first: a line that counts them and names their
 * files, then each comment with its file and lines, the code it is about, and what the user wrote.
 */
export function reviewMessage(
	comments: ReviewComment[],
	t: (key: StringKey, values?: Record<string, string>) => string,
): string {
	const files = [...new Set(comments.map((comment) => comment.path.split("/").at(-1) ?? comment.path))].join(", ");
	const header =
		comments.length === 1
			? t("review.messageOne", { files })
			: t("review.message", { count: String(comments.length), files });
	const parts = comments.map((comment) => {
		const lines = comment.start === comment.end ? String(comment.start) : `${comment.start}-${comment.end}`;
		const where = `${comment.path}:${lines}${comment.side === "old" ? ` ${t("review.removedLines")}` : ""}`;
		return [where, ...comment.code.map((line) => `> ${line}`), comment.text].join("\n");
	});
	return [header, ...parts].join("\n\n");
}
