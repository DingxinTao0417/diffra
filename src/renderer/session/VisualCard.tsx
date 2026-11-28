// A visual in the transcript, from the agent's `show_visual` call: a page it wrote (a diagram, an animation, an
// interactive explanation) in a sandboxed frame that main serves (main/visuals.ts). The frame has scripts but an
// opaque origin: it reaches neither this page nor the network. The card fits the page's height up to a limit, then
// the page scrolls inside it; Reload starts the page over, Open large shows it in a dialog as big as the window, and
// Put on canvas makes it a prototype on the Design tab's canvas.
import { LayoutDashboard, Maximize2, RotateCcw } from "lucide-react";
import { memo, useEffect, useRef, useState } from "react";
import type { TranscriptItem } from "../../shared/session.ts";
import { readVisualMessage, visualUrl } from "../../shared/visual.ts";
import { useActions } from "../actions.tsx";
import { useT } from "../i18n.tsx";
import { request } from "../request.ts";
import { Dialog } from "../ui/Dialog.tsx";

type VisualItem = Extract<TranscriptItem, { kind: "visual" }>;

// The frame's height before its page says, and the most the card grows to.
const START_HEIGHT = 160;
const CARD_HEIGHT = 720;

export const VisualCard = memo(function VisualCard({ sessionId, item }: { sessionId: string; item: VisualItem }) {
	const t = useT();
	const [run, setRun] = useState(0);
	const [large, setLarge] = useState(false);
	const actions = useActions();
	return (
		<section className="efc visual" aria-label={t("visual.card", { title: item.title })}>
			<div className="efc-h">
				<span className="ficon" aria-hidden="true">
					html
				</span>
				<span className="b ell grow">{item.title}</span>
				<button
					type="button"
					className="btn ghost sm icon"
					aria-label={t("visual.putOnCanvas")}
					title={t("visual.putOnCanvas")}
					onClick={() => request("design.putVisual", { sessionId, itemId: item.id }).catch(actions.report)}
				>
					<LayoutDashboard size={14} strokeWidth={1.8} aria-hidden="true" />
				</button>
				<button
					type="button"
					className="btn ghost sm icon"
					aria-label={t("visual.reload")}
					title={t("visual.reload")}
					onClick={() => setRun(run + 1)}
				>
					<RotateCcw size={14} strokeWidth={1.8} aria-hidden="true" />
				</button>
				<button
					type="button"
					className="btn ghost sm icon"
					aria-label={t("visual.open")}
					title={t("visual.open")}
					onClick={() => setLarge(true)}
				>
					<Maximize2 size={14} strokeWidth={1.8} aria-hidden="true" />
				</button>
			</div>
			<VisualFrame key={run} sessionId={sessionId} item={item} maxHeight={CARD_HEIGHT} />
			{large && (
				<Dialog
					title={item.title}
					large
					onClose={() => setLarge(false)}
					footer={
						<>
							<span className="sp" />
							<button type="button" className="btn sm primary" data-autofocus onClick={() => setLarge(false)}>
								{t("common.close")}
							</button>
						</>
					}
				>
					<div className="visual-large">
						<VisualFrame sessionId={sessionId} item={item} maxHeight={null} />
					</div>
				</Dialog>
			)}
		</section>
	);
});

/** The page in its frame, as tall as it says up to `maxHeight`; null fills the box it is in. */
function VisualFrame({
	sessionId,
	item,
	maxHeight,
}: {
	sessionId: string;
	item: VisualItem;
	maxHeight: number | null;
}) {
	const t = useT();
	const frame = useRef<HTMLIFrameElement>(null);
	const [height, setHeight] = useState(START_HEIGHT);
	const [error, setError] = useState<string | null>(null);
	useEffect(() => {
		const onMessage = (event: MessageEvent) => {
			// Every frame posts to this page; only this one's messages count.
			if (!frame.current || event.source !== frame.current.contentWindow) return;
			const message = readVisualMessage(event.data);
			if (message?.kind === "height") setHeight(message.height);
			if (message?.kind === "error") setError(message.message);
		};
		window.addEventListener("message", onMessage);
		return () => window.removeEventListener("message", onMessage);
	}, []);
	return (
		<>
			<iframe
				ref={frame}
				className="visual-frame"
				title={item.title}
				sandbox="allow-scripts"
				src={visualUrl(sessionId, item.id)}
				style={maxHeight === null ? undefined : { height: Math.min(Math.max(height, 40), maxHeight) }}
			/>
			{error && <output className="efc-i visual-error">{t("visual.error", { message: error })}</output>}
		</>
	);
}
