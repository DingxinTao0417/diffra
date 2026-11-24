// The images of the conversation: thumbnails of a user's message or of a collapsed step group, a step's images at a
// readable size, and the dialog that shows one large (← → move between the images it came with; Copy image and Save
// as… go through main). Main keeps the bytes; an image is asked for by its id when it first shows, and the last few
// stay here so a thumbnail and its large view ask once.
import { ChevronLeft, ChevronRight, Copy, Download, ImageOff } from "lucide-react";
import { createContext, useContext, useEffect, useState } from "react";
import type { ImageRef } from "../../shared/session.ts";
import { ActionsContext } from "../actions.tsx";
import { useT } from "../i18n.tsx";
import { request } from "../request.ts";
import { Dialog } from "../ui/Dialog.tsx";

/** The session whose images the conversation shows; null where there is none to ask (no images then). */
export const ConversationImages = createContext<string | null>(null);

// A collapsed group or a message shows this many thumbnails, then "+N".
const THUMBNAILS = 4;
// Data URLs kept for images shown last, at most this many.
const KEPT = 24;
const kept = new Map<string, Promise<string>>();

// The image as a data URL (the CSP allows `data:` images): asked for once, then kept among the last few.
function imageUrl(sessionId: string, id: string): Promise<string> {
	const key = `${sessionId}\n${id}`;
	const known = kept.get(key);
	if (known) {
		kept.delete(key);
		kept.set(key, known);
		return known;
	}
	const loading = request("session.image", { sessionId, imageId: id }).then(
		(image) => `data:${image.mimeType};base64,${image.data}`,
	);
	// A failed request is not kept: the next mount asks again.
	loading.catch(() => kept.delete(key));
	kept.set(key, loading);
	for (const oldest of kept.keys()) {
		if (kept.size <= KEPT) break;
		kept.delete(oldest);
	}
	return loading;
}

type Loaded = { kind: "loading" } | { kind: "ready"; url: string } | { kind: "gone" };

function useImage(sessionId: string, id: string): Loaded {
	const [loaded, setLoaded] = useState<Loaded>({ kind: "loading" });
	useEffect(() => {
		let current = true;
		setLoaded({ kind: "loading" });
		imageUrl(sessionId, id)
			.then((url) => {
				if (current) setLoaded({ kind: "ready", url });
			})
			.catch((error: unknown) => {
				console.warn("An image could not be read", error);
				if (current) setLoaded({ kind: "gone" });
			});
		return () => {
			current = false;
		};
	}, [sessionId, id]);
	return loaded;
}

/**
 * Small thumbnails of images, at most four and then "+N"; a click opens the large view at that image. `label` names
 * where they come from, for assistive technology.
 */
export function Thumbnails({ images, label }: { images: ImageRef[]; label: string }) {
	const sessionId = useContext(ConversationImages);
	const [open, setOpen] = useState<number | null>(null);
	if (!sessionId || images.length === 0) return null;
	const shown = images.slice(0, THUMBNAILS);
	const more = images.length - shown.length;
	return (
		<fieldset className="thumbs" aria-label={label}>
			{shown.map((image, index) => (
				<ImageButton
					key={image.id}
					sessionId={sessionId}
					image={image}
					index={index}
					count={images.length}
					size="thumb"
					onOpen={() => setOpen(index)}
				/>
			))}
			{more > 0 && (
				<button type="button" className="thumb-more" onClick={() => setOpen(THUMBNAILS)}>
					+{more}
				</button>
			)}
			{open !== null && (
				<ImageViewer sessionId={sessionId} images={images} start={open} onClose={() => setOpen(null)} />
			)}
		</fieldset>
	);
}

/** A step's images at a readable size, each opening the large view. */
export function StepImages({ images }: { images: ImageRef[] }) {
	const sessionId = useContext(ConversationImages);
	const [open, setOpen] = useState<number | null>(null);
	if (!sessionId || images.length === 0) return null;
	return (
		<div className="tli-images">
			{images.map((image, index) => (
				<ImageButton
					key={image.id}
					sessionId={sessionId}
					image={image}
					index={index}
					count={images.length}
					size="body"
					onOpen={() => setOpen(index)}
				/>
			))}
			{open !== null && (
				<ImageViewer sessionId={sessionId} images={images} start={open} onClose={() => setOpen(null)} />
			)}
		</div>
	);
}

function ImageButton({
	sessionId,
	image,
	index,
	count,
	size,
	onOpen,
}: {
	sessionId: string;
	image: ImageRef;
	index: number;
	count: number;
	size: "thumb" | "body";
	onOpen: () => void;
}) {
	const t = useT();
	const loaded = useImage(sessionId, image.id);
	const name = t("image.name", { index: String(index + 1), count: String(count) });
	return (
		<button
			type="button"
			className={size === "thumb" ? "thumb" : "step-image"}
			aria-label={t("image.open", { name })}
			title={`${image.mimeType} · ${sizeText(image.bytes)}`}
			onClick={onOpen}
		>
			{loaded.kind === "ready" && <img src={loaded.url} alt="" />}
			{loaded.kind === "gone" && <ImageOff size={size === "thumb" ? 14 : 20} strokeWidth={1.6} aria-hidden="true" />}
		</button>
	);
}

/** One image large over the window: ← → move between `images`, Esc or a click outside closes it. */
function ImageViewer({
	sessionId,
	images,
	start,
	onClose,
}: {
	sessionId: string;
	images: ImageRef[];
	start: number;
	onClose: () => void;
}) {
	const t = useT();
	// A popped-out panel (the side task) has no window frame to show a failed request in.
	const report = useContext(ActionsContext)?.report ?? console.error;
	const [index, setIndex] = useState(Math.min(start, images.length - 1));
	const image = images[index];
	const loaded = useImage(sessionId, image?.id ?? "");
	const count = images.length;

	useEffect(() => {
		const onKey = (event: KeyboardEvent) => {
			if (event.key === "ArrowLeft") setIndex((current) => Math.max(0, current - 1));
			if (event.key === "ArrowRight") setIndex((current) => Math.min(count - 1, current + 1));
		};
		document.addEventListener("keydown", onKey);
		return () => document.removeEventListener("keydown", onKey);
	}, [count]);

	if (!image) return null;
	const name = t("image.name", { index: String(index + 1), count: String(count) });
	return (
		<Dialog
			title={name}
			subtitle={
				<span className="xs faint">
					{image.mimeType} · {sizeText(image.bytes)}
				</span>
			}
			large
			onClose={onClose}
			footer={
				<>
					{count > 1 && (
						<>
							<button
								type="button"
								className="btn ghost sm icon"
								aria-label={t("image.previous")}
								disabled={index === 0}
								onClick={() => setIndex(index - 1)}
							>
								<ChevronLeft size={16} strokeWidth={1.8} aria-hidden="true" />
							</button>
							<button
								type="button"
								className="btn ghost sm icon"
								aria-label={t("image.next")}
								disabled={index === count - 1}
								onClick={() => setIndex(index + 1)}
							>
								<ChevronRight size={16} strokeWidth={1.8} aria-hidden="true" />
							</button>
						</>
					)}
					<span className="sp" />
					<button
						type="button"
						className="btn sm"
						onClick={() => request("session.copyImage", { sessionId, imageId: image.id }).catch(report)}
					>
						<Copy size={14} strokeWidth={1.7} aria-hidden="true" />
						{t("image.copy")}
					</button>
					<button
						type="button"
						className="btn sm"
						onClick={() => request("session.saveImage", { sessionId, imageId: image.id }).catch(report)}
					>
						<Download size={14} strokeWidth={1.7} aria-hidden="true" />
						{t("image.save")}
					</button>
					<button type="button" className="btn sm primary" data-autofocus onClick={onClose}>
						{t("common.close")}
					</button>
				</>
			}
		>
			<div className="image-view">
				{loaded.kind === "ready" && <img src={loaded.url} alt={name} />}
				{loaded.kind === "loading" && <span className="spin" aria-hidden="true" />}
				{loaded.kind === "gone" && <p className="muted sm">{t("image.gone")}</p>}
			</div>
		</Dialog>
	);
}

/** A size in the unit that reads shortest: 512 B, 12.3 KB, 4.1 MB. */
export function sizeText(bytes: number): string {
	if (bytes < 1024) return `${bytes} B`;
	if (bytes < 1024 * 1024) return `${Number((bytes / 1024).toFixed(1))} KB`;
	return `${Number((bytes / (1024 * 1024)).toFixed(1))} MB`;
}
