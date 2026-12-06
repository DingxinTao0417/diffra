// One artboard of the Design canvas: its label (which drags it), and below it the design's page at its real size,
// as a live sandboxed frame or as the snapshot main draws. A live frame's messages are read only from that frame's
// window and with Diffra's tag: its height (a prototype's artboard is as tall as its page), its script errors, and
// the element a click picked while Comment is on.
import { type PointerEvent, useEffect, useRef, useState } from "react";
import {
	DESIGN_MESSAGE_TAG,
	type DesignCommand,
	type DesignTheme,
	designUrl,
	type PickedElement,
	readDesignMessage,
} from "../../shared/design.ts";
import { useT } from "../i18n.tsx";
import { request } from "../request.ts";
import type { PlacedBoard } from "./design-canvas.ts";

// The label above an artboard keeps this size on screen, whatever the zoom.
const LABEL_HEIGHT = 26;

export function Artboard({
	sessionId,
	token,
	board,
	theme,
	zoom,
	live,
	selected,
	picking,
	chosen,
	label,
	onDrag,
	onHeight,
	onSnapshotHeight,
	onPicked,
	report,
}: {
	sessionId: string;
	token: string;
	board: PlacedBoard;
	theme: DesignTheme;
	zoom: number;
	live: boolean;
	selected: boolean;
	picking: boolean;
	/** Whether the comment being written is on an element of this artboard, whose outline then stays. */
	chosen: boolean;
	label: string;
	onDrag: (event: PointerEvent<HTMLElement>) => void;
	onHeight: (height: number) => void;
	onSnapshotHeight: (height: number) => void;
	onPicked: (element: PickedElement) => void;
	report: (error: unknown) => void;
}) {
	const t = useT();
	const frame = useRef<HTMLIFrameElement>(null);
	const [error, setError] = useState<string | null>(null);
	const hash = board.design.hash;
	const url = designUrl(token, board.board, theme, hash);
	// The handlers change on every render of the canvas; the frame's listener reads the latest.
	const handlers = useRef({ onHeight, onPicked });
	handlers.current = { onHeight, onPicked };

	useEffect(() => {
		if (!live) return;
		const onMessage = (event: MessageEvent) => {
			if (!frame.current || event.source !== frame.current.contentWindow) return;
			const message = readDesignMessage(event.data);
			if (message?.kind === "height") handlers.current.onHeight(message.height);
			if (message?.kind === "error") setError(message.message);
			if (message?.kind === "picked") handlers.current.onPicked(message.element);
		};
		window.addEventListener("message", onMessage);
		return () => window.removeEventListener("message", onMessage);
	}, [live]);

	// A new page starts without the error of the one before.
	// biome-ignore lint/correctness/useExhaustiveDependencies: the address names the page
	useEffect(() => setError(null), [url]);

	const command = (message: DesignCommand) =>
		frame.current?.contentWindow?.postMessage({ tag: DESIGN_MESSAGE_TAG, ...message }, "*");
	// biome-ignore lint/correctness/useExhaustiveDependencies: posts again when the frame loads a page
	useEffect(() => {
		if (live) command({ kind: "pick", on: picking });
	}, [live, picking, url]);
	// The comment was added, cancelled or moved to another artboard: the outline it kept goes.
	// biome-ignore lint/correctness/useExhaustiveDependencies: `command` reads the frame's ref
	useEffect(() => {
		if (live && !chosen) command({ kind: "unpick" });
	}, [live, chosen]);

	const scale = 1 / zoom;
	return (
		<div
			className={selected ? "dsg-board on" : "dsg-board"}
			style={{ left: board.x, top: board.y, width: board.width, height: board.height }}
		>
			<button
				type="button"
				className="dsg-label"
				// The label is drawn in screen pixels, so it is as wide as the artboard is on screen, and never wider.
				style={{
					transform: `scale(${scale})`,
					height: LABEL_HEIGHT,
					top: -LABEL_HEIGHT * scale - 6 * scale,
					maxWidth: board.width * zoom,
				}}
				title={t("design.drag")}
				onPointerDown={onDrag}
			>
				<span className="ell">{label}</span>
				{error && (
					<span className="dsg-err" title={error}>
						{t("design.scriptError")}
					</span>
				)}
			</button>
			{live ? (
				<iframe
					ref={frame}
					className="dsg-frame"
					title={label}
					sandbox="allow-scripts"
					src={url}
					onLoad={() => command({ kind: "pick", on: picking })}
				/>
			) : (
				<Snapshot sessionId={sessionId} board={board} theme={theme} report={report} onHeight={onSnapshotHeight} />
			)}
		</div>
	);
}

// The artboard's snapshot, asked for once per page and theme; an empty box until it comes.
function Snapshot({
	sessionId,
	board,
	theme,
	report,
	onHeight,
}: {
	sessionId: string;
	board: PlacedBoard;
	theme: DesignTheme;
	report: (error: unknown) => void;
	onHeight: (height: number) => void;
}) {
	const [image, setImage] = useState<string | null>(null);
	const name = board.design.name;
	const hash = board.design.hash;
	const target = board.board;
	const view = target.kind === "viewport" ? `v:${target.viewport}` : `s:${target.slide}`;
	// biome-ignore lint/correctness/useExhaustiveDependencies: the view, the hash and the theme name the picture
	useEffect(() => {
		let current = true;
		const params =
			target.kind === "viewport"
				? { kind: "viewport" as const, viewport: target.viewport }
				: { kind: "slide" as const, slide: target.slide };
		request("design.snapshot", { sessionId, design: name, board: params, theme })
			.then((url) => {
				if (current) setImage(url);
			})
			.catch((error: unknown) => {
				// A design that went away meanwhile has no snapshot; anything else is worth saying.
				if (current && !(error instanceof Error && error.message.startsWith("There is no design"))) report(error);
			});
		return () => {
			current = false;
		};
	}, [sessionId, name, view, hash, theme]);
	return image ? (
		<img
			className="dsg-shot"
			src={image}
			alt=""
			draggable={false}
			// The snapshot's picture keeps the page's ratio, so the width the canvas gives it says how tall it is.
			onLoad={(event) => {
				const picture = event.currentTarget;
				if (picture.naturalWidth > 0)
					onHeight(Math.round((board.width * picture.naturalHeight) / picture.naturalWidth));
			}}
		/>
	) : (
		<div className={theme === "dark" ? "dsg-shot dsg-shot-empty dark" : "dsg-shot dsg-shot-empty"} />
	);
}
