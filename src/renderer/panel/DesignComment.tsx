// The Design tab's comments beside the canvas: the box for a comment on the element just picked (text and up to 4
// images, pasted, dropped or chosen, as the composer takes them), the session's design comments, and Send, which
// sends every comment not sent yet (the Changes pane's too) as one message with the images.
import { ImagePlus, X } from "lucide-react";
import { type ClipboardEvent, type DragEvent, useRef, useState } from "react";
import { COMMENT_IMAGE_LIMIT, type ReviewComment } from "../../shared/changes.ts";
import type { PickedElement } from "../../shared/design.ts";
import type { ImageAttachment } from "../../shared/ipc.ts";
import { useT } from "../i18n.tsx";
import { request } from "../request.ts";
import { readFiles } from "../session/attachments.ts";
import { Thumbnails } from "../session/Images.tsx";
import type { PlacedBoard } from "./design-canvas.ts";

/** The element a click picked, in its artboard. */
export interface Picked {
	board: PlacedBoard;
	element: PickedElement;
}

type DesignComment = Extract<ReviewComment, { kind: "design" }>;

export function DesignComments({
	sessionId,
	comments,
	picked,
	onDone,
	report,
}: {
	sessionId: string;
	comments: ReviewComment[];
	picked: Picked | null;
	onDone: () => void;
	report: (error: unknown) => void;
}) {
	const t = useT();
	const designs = comments.filter((comment): comment is DesignComment => comment.kind === "design");
	const unsent = comments.some((comment) => !comment.sent);
	if (!picked && designs.length === 0) return null;
	return (
		<aside className="dsg-side" aria-label={t("design.comments")}>
			{picked && (
				<CommentDraft
					key={`${picked.board.key}|${picked.element.selector}`}
					sessionId={sessionId}
					picked={picked}
					onDone={onDone}
					report={report}
				/>
			)}
			<div className="dsg-cmts">
				{designs.map((comment) => (
					<div key={comment.id} className="cmt">
						<div className="row xs">
							<span className="b ell">{comment.design}</span>
							<span className="faint mono ell" title={comment.selector}>
								{comment.selector}
							</span>
							<span className="sp" />
							{comment.sent && <span className="badge b-acc">{t("review.sent")}</span>}
							<button
								type="button"
								className="btn ghost sm icon"
								aria-label={t("review.remove")}
								onClick={() =>
									request("session.removeComment", { sessionId, commentId: comment.id }).catch(report)
								}
							>
								<X size={12} strokeWidth={1.8} aria-hidden="true" />
							</button>
						</div>
						<span className="pre-line sm">{comment.text}</span>
						<Thumbnails images={comment.images} label={t("design.commentImages")} />
					</div>
				))}
			</div>
			<div className="chg-foot">
				<span className="sp" />
				<button
					type="button"
					className="btn sm"
					disabled={!unsent}
					onClick={() => request("session.sendComments", { sessionId }).catch(report)}
				>
					{t("review.send")}
				</button>
			</div>
		</aside>
	);
}

function CommentDraft({
	sessionId,
	picked,
	onDone,
	report,
}: {
	sessionId: string;
	picked: Picked;
	onDone: () => void;
	report: (error: unknown) => void;
}) {
	const t = useT();
	const [text, setText] = useState("");
	const [images, setImages] = useState<Array<{ name: string; image: ImageAttachment }>>([]);
	const [problem, setProblem] = useState<string | null>(null);
	const chooser = useRef<HTMLInputElement>(null);

	const take = async (files: readonly File[]) => {
		const { attached, failed } = await readFiles(files);
		const added = attached.flatMap((attachment) =>
			attachment.kind === "image" ? [{ name: attachment.name, image: attachment.image }] : [],
		);
		const room = COMMENT_IMAGE_LIMIT - images.length;
		setImages([...images, ...added.slice(0, Math.max(0, room))]);
		const notImages = attached.length - added.length;
		setProblem(
			added.length > room
				? t("design.tooManyImages", { count: String(COMMENT_IMAGE_LIMIT) })
				: failed.length > 0 || notImages > 0
					? t("design.notImage")
					: null,
		);
	};
	const onPaste = (event: ClipboardEvent<HTMLTextAreaElement>) => {
		const files = [...event.clipboardData.files];
		if (files.length === 0) return;
		event.preventDefault();
		take(files).catch(report);
	};
	const onDrop = (event: DragEvent<HTMLDivElement>) => {
		event.preventDefault();
		take([...event.dataTransfer.files]).catch(report);
	};
	const add = () => {
		if (text.trim() === "") return;
		const board =
			picked.board.board.kind === "viewport"
				? { kind: "viewport" as const, viewport: picked.board.board.viewport }
				: { kind: "slide" as const, slide: picked.board.board.slide };
		request("design.comment", {
			sessionId,
			comment: {
				design: picked.board.design.name,
				board,
				selector: picked.element.selector,
				html: picked.element.html,
				text: text.trim(),
				images: images.map((each) => each.image),
			},
		})
			.then(onDone)
			.catch(report);
	};

	return (
		// biome-ignore lint/a11y/noStaticElementInteractions: images can be dropped on the box; the button chooses them too
		<div className="cmt dsg-draft" onDragOver={(event) => event.preventDefault()} onDrop={onDrop}>
			<span className="xs b">{t("design.commentOn", { design: picked.board.design.title })}</span>
			<code className="xs faint ell" title={picked.element.html}>
				{picked.element.selector}
			</code>
			<textarea
				className="input area"
				rows={3}
				// biome-ignore lint/a11y/noAutofocus: the box opens where the user just clicked, to type into
				autoFocus
				value={text}
				maxLength={10_000}
				placeholder={t("review.placeholder")}
				onChange={(event) => setText(event.target.value)}
				onPaste={onPaste}
				onKeyDown={(event) => {
					if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) add();
					if (event.key === "Escape") {
						event.stopPropagation();
						onDone();
					}
				}}
			/>
			{images.length > 0 && (
				<div className="row wrap g4">
					{images.map((each, index) => (
						<span key={`${each.name}-${index}`} className="chip xs">
							<span className="ell">{each.name || t("design.pastedImage")}</span>
							<button
								type="button"
								className="btn ghost sm icon"
								aria-label={t("design.removeImage")}
								onClick={() => setImages(images.filter((_, other) => other !== index))}
							>
								<X size={11} strokeWidth={1.8} aria-hidden="true" />
							</button>
						</span>
					))}
				</div>
			)}
			{problem && <p className="xs warn">{problem}</p>}
			<div className="row">
				<button
					type="button"
					className="btn ghost sm icon"
					aria-label={t("design.addImage")}
					title={t("design.addImage")}
					disabled={images.length >= COMMENT_IMAGE_LIMIT}
					onClick={() => chooser.current?.click()}
				>
					<ImagePlus size={14} strokeWidth={1.7} aria-hidden="true" />
				</button>
				<input
					ref={chooser}
					type="file"
					accept="image/png,image/jpeg,image/gif,image/webp"
					multiple
					hidden
					onChange={(event) => {
						take([...(event.target.files ?? [])]).catch(report);
						event.target.value = "";
					}}
				/>
				<span className="sp" />
				<button type="button" className="btn ghost sm" onClick={onDone}>
					{t("common.cancel")}
				</button>
				<button type="button" className="btn sm primary" disabled={text.trim() === ""} onClick={add}>
					{t("review.add")}
				</button>
			</div>
		</div>
	);
}
