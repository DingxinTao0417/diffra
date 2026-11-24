// A session's conversation in its scroll box: the transcript, kept at its end while the user is there; a round
// button that jumps to the end once the view is more than a screen from it, with how many blocks arrived since the
// user left; the user's message the view is under, pinned as one line on top once it scrolled out; and the find bar
// (Ctrl F, Cmd F on macOS). The button, the pinned line and the bar keep to the conversation's column, so they
// stay clear of the overview card.
import { ArrowDown, CornerDownRight } from "lucide-react";
import { type Ref, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from "react";
import type { TranscriptDetail } from "../../shared/ipc.ts";
import type { SessionSnapshot } from "../../shared/session.ts";
import { useT } from "../i18n.tsx";
import { FindBar } from "./FindBar.tsx";
import { Transcript } from "./Transcript.tsx";

// How close to the end counts as "at the end" once the user scrolls down to it: new output then keeps the view there.
const FOLLOW_DISTANCE = 80;
// Scroll positions are fractions on scaled displays; this close to the end is the end.
const END_SLACK = 2;
// The height the pinned line and the find bar cover at the top of the view.
const TOP_COVER = 44;

/** What the session view asks of its conversation. */
export interface ConversationHandle {
	/** Goes to the end and stays there as output arrives, as after the user sent a message. */
	follow(): void;
}

/** `snapshot` is null until main has sent the session. */
export function Conversation({
	ref,
	sessionId,
	snapshot,
	detail,
}: {
	ref: Ref<ConversationHandle>;
	sessionId: string;
	snapshot: SessionSnapshot | null;
	detail: TranscriptDetail;
}) {
	const t = useT();
	const scroller = useRef<HTMLDivElement>(null);
	const following = useRef(true);
	const lastTop = useRef(0);
	// The blocks the transcript shows, and how many it showed when the user left the end (null while there).
	const [blocks, setBlocks] = useState(0);
	const shownBlocks = useRef(0);
	const [left, setLeft] = useState<number | null>(null);
	const [away, setAway] = useState(false);
	// The user's message pinned on top: its item and its first line (empty for a message of images only).
	const [pinned, setPinned] = useState<{ id: string; line: string } | null>(null);
	// The user's messages on screen, in order; read again when the transcript shows other blocks.
	const prompts = useRef<HTMLElement[]>([]);
	// Whether the find bar is open, how often it was asked for, and what had the focus before it.
	const [find, setFind] = useState({ open: false, asked: 0 });
	const focusedBefore = useRef<Element | null>(null);
	const items = useRef(snapshot?.items ?? []);
	items.current = snapshot?.items ?? [];

	// Where the view stands relative to the end. Reading the sizes is all it costs, so it runs on every scroll and
	// every change to the conversation.
	const measure = useCallback(() => {
		const element = scroller.current;
		if (!element) return;
		setAway(element.scrollHeight - element.scrollTop - element.clientHeight > element.clientHeight);
		setLeft((old) => (following.current ? null : (old ?? shownBlocks.current)));
	}, []);

	// The user's message the top of the view is under: the last one that scrolled out above it. The messages are in
	// order, so a binary search over the ones on screen finds it without walking the conversation.
	const pin = useCallback(() => {
		const element = scroller.current;
		if (!element) return;
		const edge = element.getBoundingClientRect().top + TOP_COVER;
		const known = prompts.current;
		let low = 0;
		let high = known.length;
		while (low < high) {
			const middle = (low + high) >> 1;
			if ((known[middle]?.getBoundingClientRect().bottom ?? 0) <= edge) low = middle + 1;
			else high = middle;
		}
		const id = known[low - 1]?.dataset.prompt ?? null;
		setPinned((old) => {
			if (id === (old?.id ?? null)) return old;
			const item = items.current.find((candidate) => candidate.id === id);
			if (item?.kind !== "user") return null;
			const text = item.skill === null ? item.text : `/${item.skill} ${item.text}`;
			return { id: item.id, line: text.trim().split("\n")[0] ?? "" };
		});
	}, []);

	const toEnd = useCallback(() => {
		following.current = true;
		const element = scroller.current;
		if (element) element.scrollTop = element.scrollHeight;
		measure();
	}, [measure]);
	useImperativeHandle(ref, () => ({ follow: toEnd }), [toEnd]);

	useLayoutEffect(() => {
		const element = scroller.current;
		if (element && following.current && snapshot) element.scrollTop = element.scrollHeight;
		measure();
	}, [snapshot, measure]);

	// The decision area changes the composer's height (a question's next page, a note row): the transcript
	// above it keeps showing its end.
	useEffect(() => {
		const element = scroller.current;
		if (!element) return;
		const observer = new ResizeObserver(() => {
			if (following.current) element.scrollTop = element.scrollHeight;
			// The conversation centers beside its scrollbar, the message box below it across the whole width; the
			// box takes the scrollbar's width (none on macOS, and another one at another zoom) to line up with it.
			element
				.closest<HTMLElement>(".session-main")
				?.style.setProperty("--gutter", `${element.offsetWidth - element.clientWidth}px`);
		});
		observer.observe(element);
		return () => observer.disconnect();
	}, []);

	// A user's message is a block, and the detail level moves blocks: both are why the messages are read again.
	// biome-ignore lint/correctness/useExhaustiveDependencies: see above
	useLayoutEffect(() => {
		prompts.current = [...(scroller.current?.querySelectorAll<HTMLElement>("[data-prompt]") ?? [])];
		pin();
	}, [pin, blocks, detail]);

	// Ctrl F (Cmd F on macOS) opens the find bar, except from a terminal, where the shell has the key.
	useEffect(() => {
		const onKey = (event: KeyboardEvent) => {
			const mod = window.diffra.platform === "darwin" ? event.metaKey : event.ctrlKey;
			if (!mod || event.shiftKey || event.altKey || event.key.toLowerCase() !== "f") return;
			if (event.target instanceof Element && event.target.closest(".xterm")) return;
			event.preventDefault();
			if (!document.activeElement?.closest(".find")) focusedBefore.current = document.activeElement;
			setFind((old) => ({ open: true, asked: old.asked + 1 }));
		};
		document.addEventListener("keydown", onKey);
		return () => document.removeEventListener("keydown", onKey);
	}, []);

	const onBlocks = useCallback((count: number) => {
		shownBlocks.current = count;
		setBlocks(count);
	}, []);
	const onScroll = () => {
		const element = scroller.current;
		if (!element) return;
		const distance = element.scrollHeight - element.scrollTop - element.clientHeight;
		const up = element.scrollTop < lastTop.current;
		lastTop.current = element.scrollTop;
		// Any move up leaves the end, however small: the next output must not pull the view back. A conversation
		// that got shorter moves the view up too, but leaves it at the end.
		if (up && distance > END_SLACK) following.current = false;
		else if (!up && distance < FOLLOW_DISTANCE) following.current = true;
		measure();
		// A transcript drawn anew (the SDK replaced the session) has other elements for the same messages.
		if (prompts.current.at(-1)?.isConnected === false) {
			prompts.current = [...element.querySelectorAll<HTMLElement>("[data-prompt]")];
		}
		pin();
	};
	const toPrompt = (id: string) => {
		scroller.current?.querySelector(`[data-prompt="${CSS.escape(id)}"]`)?.scrollIntoView({ block: "start" });
	};
	const closeFind = () => {
		setFind((old) => ({ ...old, open: false }));
		// Back to where the user was typing, the message box as a rule.
		if (focusedBefore.current instanceof HTMLElement) focusedBefore.current.focus();
	};
	const fresh = left === null ? 0 : Math.max(0, blocks - left);

	return (
		<div className="session-scroll" ref={scroller} onScroll={onScroll}>
			<div className="tx-rail top">
				{(pinned || find.open) && (
					<div className="tx-top">
						{pinned && (
							<button
								type="button"
								className="pin"
								aria-label={t("transcript.pinned", { text: pinned.line || t("transcript.image") })}
								title={t("transcript.pinnedHint")}
								onClick={() => toPrompt(pinned.id)}
							>
								<CornerDownRight size={13} strokeWidth={1.7} aria-hidden="true" />
								<span className="ell">{pinned.line || t("transcript.image")}</span>
							</button>
						)}
						{find.open && <FindBar scroller={scroller} blocks={blocks} focus={find.asked} onClose={closeFind} />}
					</div>
				)}
			</div>
			{snapshot && <Transcript sessionId={sessionId} snapshot={snapshot} detail={detail} onBlocks={onBlocks} />}
			<div className="tx-rail bottom">
				{away && (
					<button
						type="button"
						className="jump"
						aria-label={fresh > 0 ? t("transcript.jumpNew", { count: String(fresh) }) : t("transcript.jump")}
						title={t("transcript.jump")}
						onClick={toEnd}
					>
						<ArrowDown size={16} strokeWidth={1.8} aria-hidden="true" />
						{fresh > 0 && <span className="jump-n">{fresh}</span>}
					</button>
				)}
			</div>
		</div>
	);
}
