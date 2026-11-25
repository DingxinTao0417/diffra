// A session's conversation in its scroll box: the transcript, kept at its end while the user is there; a round
// button that jumps to the end once the view is more than a screen from it, with how many blocks arrived since the
// user left; a rail down the side with a tick for each of the user's messages, evenly spaced with the newest at the
// bottom and the one the view is at longer, which shows the message when pointed at and goes back to it when
// clicked; and the find bar (Ctrl F, Cmd F on macOS). The rail, the button and the bar keep to the conversation's
// column, so they stay clear of the overview card.
import { ArrowDown } from "lucide-react";
import {
	type KeyboardEvent as ReactKeyboardEvent,
	type Ref,
	useCallback,
	useEffect,
	useImperativeHandle,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import type { TranscriptDetail } from "../../shared/ipc.ts";
import type { SessionSnapshot } from "../../shared/session.ts";
import { useT } from "../i18n.tsx";
import { FindBar } from "./FindBar.tsx";
import { Transcript } from "./Transcript.tsx";

// How close to the end counts as "at the end" once the user scrolls down to it: new output then keeps the view there.
const FOLLOW_DISTANCE = 80;
// Scroll positions are fractions on scaled displays; this close to the end is the end.
const END_SLACK = 2;
// The rail's ticks are this far apart, closer once more messages than fit (a tick then stands for several). The group
// of them is centered in the rail's height, which keeps the room above the first tick and below the last equal.
const TICK_GAP = 12;
const TICK_MIN_GAP = 5;
// The room the group of ticks keeps at either end of the rail: its cap on how many ticks fit.
const TICK_SLACK = 40;
// The message the view is at is the last one that begins above this share of the view's height.
const AT_SHARE = 0.4;
// The room the peek card takes next to the rail, to keep it inside the conversation.
const PEEK_HEIGHT = 92;

/** What the session view asks of its conversation. */
export interface ConversationHandle {
	/** Goes to the end and stays there as output arrives, as after the user sent a message. */
	follow(): void;
}

/** One of the user's messages, for the rail: its item, its first line and its text. */
interface Mark {
	id: string;
	line: string;
	text: string;
}

/** A tick of the rail: the messages it stands for (`first` to `last`, one each until too many to fit) and its place. */
interface Tick {
	first: number;
	last: number;
	/** The tick's middle, from the top of the rail. */
	top: number;
}

// Ticks for `count` messages in a rail `height` high: evenly spaced, the newest at the bottom, the group centered
// in the rail so the room above the first tick and below the last is the same.
function ticksFor(count: number, height: number): { ticks: Tick[]; gap: number } {
	const room = Math.max(0, height - TICK_SLACK);
	const slots = Math.max(1, Math.min(count, Math.floor(room / TICK_MIN_GAP) + 1));
	const gap = slots === 1 ? 0 : Math.min(TICK_GAP, room / (slots - 1));
	// The first tick sits below the room the whole group leaves above it, the last as far above the end.
	const first = (height - (slots - 1) * gap) / 2;
	const ticks = Array.from(
		{ length: slots },
		(_, slot): Tick => ({
			first: Math.floor((slot * count) / slots),
			last: Math.floor(((slot + 1) * count) / slots) - 1,
			top: first + slot * gap,
		}),
	);
	return { ticks, gap };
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
	// The rail: the user's messages (and their elements, in order), the height it spans, the message the view is at
	// and the tick whose card shows.
	const [marks, setMarks] = useState<Mark[]>([]);
	const prompts = useRef<HTMLElement[]>([]);
	const [railHeight, setRailHeight] = useState(0);
	const [current, setCurrent] = useState(0);
	const [peek, setPeek] = useState<number | null>(null);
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
	// above it keeps showing its end. The rail is as tall as the room it scrolls in.
	useEffect(() => {
		const element = scroller.current;
		if (!element) return;
		const observer = new ResizeObserver(() => {
			if (following.current) element.scrollTop = element.scrollHeight;
			setRailHeight(element.clientHeight);
			// The conversation centers beside its scrollbar, the message box below it across the whole width; the
			// box takes the scrollbar's width (none on macOS, and another one at another zoom) to line up with it.
			element
				.closest<HTMLElement>(".session-main")
				?.style.setProperty("--gutter", `${element.offsetWidth - element.clientWidth}px`);
		});
		observer.observe(element);
		return () => observer.disconnect();
	}, []);

	// The user's messages, in order. A message is a block, and the detail level moves blocks: both are why they are
	// read again.
	const readMarks = useCallback(() => {
		const element = scroller.current;
		if (!element) return;
		const found: Mark[] = [];
		const elements: HTMLElement[] = [];
		for (const prompt of element.querySelectorAll<HTMLElement>("[data-prompt]")) {
			const id = prompt.dataset.prompt;
			const item = items.current.find((candidate) => candidate.id === id);
			if (!id || item?.kind !== "user") continue;
			const text = item.skill === null ? item.text : `/${item.skill} ${item.text}`;
			found.push({ id, line: text.trim().split("\n")[0] ?? "", text });
			elements.push(prompt);
		}
		prompts.current = elements;
		setMarks(found);
	}, []);

	// The message the view is at: the last one that begins above AT_SHARE of the view, the last of all at the end.
	// The messages are in order, so a binary search over them finds it.
	const track = useCallback(() => {
		const element = scroller.current;
		if (!element) return;
		// A transcript drawn anew (the SDK replaced the session) has other elements for the same messages.
		if (prompts.current.at(-1)?.isConnected === false) readMarks();
		const known = prompts.current;
		if (known.length === 0) return;
		let at = known.length - 1;
		if (element.scrollHeight - element.scrollTop - element.clientHeight >= FOLLOW_DISTANCE) {
			const edge = element.getBoundingClientRect().top + element.clientHeight * AT_SHARE;
			let low = 0;
			let high = known.length;
			while (low < high) {
				const middle = (low + high) >> 1;
				if ((known[middle]?.getBoundingClientRect().top ?? 0) <= edge) low = middle + 1;
				else high = middle;
			}
			at = Math.max(0, low - 1);
		}
		setCurrent(at);
	}, [readMarks]);

	// biome-ignore lint/correctness/useExhaustiveDependencies: the messages are read again when the blocks or the detail level change
	useLayoutEffect(() => {
		readMarks();
		track();
	}, [blocks, detail, readMarks, track]);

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
		track();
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
	const { ticks, gap } = useMemo(() => ticksFor(marks.length, railHeight), [marks.length, railHeight]);
	// A tick's button is as tall as the room between ticks, up to 10px, so neighbours do not overlap. Whole pixels keep
	// the tick's rounded ends from rendering square.
	const hit = Math.max(4, Math.min(Math.round(gap), 10));
	const shown = peek === null ? null : (ticks[peek] ?? null);
	// Up and down move along the ticks: only the one the view is at is a tab stop, so the rail is one stop, not many.
	const moveAlongRail = (event: ReactKeyboardEvent<HTMLElement>) => {
		if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
		const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>("button")];
		const at = event.target instanceof HTMLButtonElement ? buttons.indexOf(event.target) : -1;
		if (at === -1) return;
		event.preventDefault();
		buttons[at + (event.key === "ArrowDown" ? 1 : -1)]?.focus();
	};

	return (
		<div className="session-scroll" ref={scroller} onScroll={onScroll}>
			{/* A tick per message, from the second one: with one there is nothing to go back to. */}
			{marks.length > 1 && railHeight > 0 && (
				<div className="turn-rail">
					<nav
						className="turn-marks"
						aria-label={t("turnRail.label")}
						style={{ height: railHeight }}
						onKeyDown={moveAlongRail}
					>
						{ticks.map((tick, slot) => {
							const mark = marks[tick.first];
							if (!mark) return null;
							const on = current >= tick.first && current <= tick.last;
							// Pointing at or focusing one tick runs a staircase of lengths and depths out from it, and the message the
							// view is at gives up its own mark meanwhile: the one being pointed at is the darkest.
							const distance = peek === null ? null : Math.abs(slot - peek);
							return (
								<button
									key={mark.id}
									type="button"
									className={on && distance === null ? "turn-mark on" : "turn-mark"}
									data-distance={distance ?? undefined}
									// Placed with a whole-pixel offset, so the tick's line and its rounded ends stay crisp; the box sits at the
									// rail's top and no transition touches the transform.
									style={{ height: hit, transform: `translateY(${Math.round(tick.top - hit / 2)}px)` }}
									aria-label={t("transcript.pinned", { text: mark.line || t("transcript.image") })}
									aria-current={on ? "true" : undefined}
									tabIndex={on ? 0 : -1}
									onMouseEnter={() => setPeek(slot)}
									onMouseLeave={() => setPeek((old) => (old === slot ? null : old))}
									onFocus={() => setPeek(slot)}
									onBlur={() => setPeek((old) => (old === slot ? null : old))}
									onClick={() => toPrompt(mark.id)}
								/>
							);
						})}
					</nav>
					{shown && (
						<div
							className="turn-peek"
							// Beside the tick, kept inside the rail however close to either end the message is.
							style={{
								top: Math.min(Math.max(shown.top - PEEK_HEIGHT / 2, 0), railHeight - PEEK_HEIGHT),
							}}
						>
							{marks[shown.first]?.text}
						</div>
					)}
				</div>
			)}
			<div className="tx-rail top">
				{find.open && (
					<div className="tx-top">
						<FindBar scroller={scroller} blocks={blocks} focus={find.asked} onClose={closeFind} />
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
