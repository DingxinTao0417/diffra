// The find bar of the conversation (Ctrl F, Cmd F on macOS): a field, "3 of 17", previous and next (Enter and Shift
// Enter), and Esc to close. Matches are marked with the CSS Custom Highlight API, the current one differently, and
// the current one is scrolled into view. It searches again when the query changes or the conversation shows another
// number of blocks, a moment after the last change; it does nothing while it is closed (it is not there).
import { ChevronDown, ChevronUp, X } from "lucide-react";
import { type RefObject, useCallback, useEffect, useRef, useState } from "react";
import { useT } from "../i18n.tsx";
import { findRanges, MATCH_LIMIT } from "./find.ts";

// The names the style sheet gives the two kinds of mark.
const ALL = "find";
const CURRENT = "find-current";
// A search starts this long after the last key or the last new block.
const SEARCH_DELAY_MS = 150;

/**
 * `scroller` is the conversation's scroll box, `blocks` how many blocks it shows, and `focus` a number that changes
 * when the field is asked for again.
 */
export function FindBar({
	scroller,
	blocks,
	focus,
	onClose,
}: {
	scroller: RefObject<HTMLDivElement | null>;
	blocks: number;
	focus: number;
	onClose: () => void;
}) {
	const t = useT();
	const field = useRef<HTMLInputElement>(null);
	const [query, setQuery] = useState("");
	// The matches of the last search and the query they are of, and which match is the current one.
	const [found, setFound] = useState<{ query: string; ranges: Range[] }>({ query: "", ranges: [] });
	const [current, setCurrent] = useState(0);
	const searched = useRef("");
	// Counts the searches asked for because the marked text is no longer the text on screen.
	const [stale, setStale] = useState(0);

	// Ctrl F again goes back to the field with its text selected, as browsers do; `focus` changing asks for it.
	// biome-ignore lint/correctness/useExhaustiveDependencies: see above
	useEffect(() => {
		field.current?.focus();
		field.current?.select();
	}, [focus]);

	const show = useCallback(
		(range: Range | undefined) => {
			const box = scroller.current;
			if (!box || !range) return;
			const at = range.getBoundingClientRect();
			const view = box.getBoundingClientRect();
			// Clear of the bar and the pinned message on top, and of the message box's shadow below.
			if (at.top < view.top + 64 || at.bottom > view.bottom - 24)
				box.scrollTop += at.top - view.top - view.height / 3;
		},
		[scroller],
	);

	// `blocks` and `stale` are not read: a new block, or marks gone stale, are why the search runs again.
	// biome-ignore lint/correctness/useExhaustiveDependencies: see above
	useEffect(() => {
		const timer = setTimeout(() => {
			const box = scroller.current;
			const root = box?.querySelector<HTMLElement>(".tx");
			const ranges = root ? findRanges(root, query) : [];
			setFound({ query, ranges });
			if (searched.current === query) {
				// The same query keeps its place among the matches.
				setCurrent((index) => Math.min(index, Math.max(0, ranges.length - 1)));
				return;
			}
			searched.current = query;
			// A new query starts at the first match in view or below it.
			const top = box?.getBoundingClientRect().top ?? 0;
			const first = Math.max(
				0,
				ranges.findIndex((range) => range.getBoundingClientRect().top >= top),
			);
			setCurrent(first);
			show(ranges[first]);
		}, SEARCH_DELAY_MS);
		return () => clearTimeout(timer);
	}, [query, blocks, stale, scroller, show]);

	useEffect(() => {
		CSS.highlights.set(ALL, new Highlight(...found.ranges));
		const range = found.ranges[current];
		if (range) CSS.highlights.set(CURRENT, new Highlight(range));
		else CSS.highlights.delete(CURRENT);
	}, [found, current]);

	useEffect(
		() => () => {
			CSS.highlights.delete(ALL);
			CSS.highlights.delete(CURRENT);
		},
		[],
	);

	const step = (by: number) => {
		const count = found.ranges.length;
		if (count === 0) return;
		const next = (current + by + count) % count;
		// A group that closed or a block that was folded took its text off the screen: search what is there now.
		if (!found.ranges[next]?.startContainer.isConnected) {
			setStale((searches) => searches + 1);
			return;
		}
		setCurrent(next);
		show(found.ranges[next]);
	};
	const count = found.ranges.length;
	const done = found.query === query && query !== "";
	return (
		// Esc closes from the field and from the bar's buttons.
		<search
			className="find"
			aria-label={t("find.label")}
			onKeyDown={(event) => {
				if (event.key !== "Escape") return;
				// The message box's own Esc is not meant.
				event.stopPropagation();
				onClose();
			}}
		>
			<div className="find-row">
				<input
					ref={field}
					className="find-in"
					type="text"
					aria-label={t("find.field")}
					placeholder={t("find.field")}
					value={query}
					onChange={(event) => setQuery(event.target.value)}
					onKeyDown={(event) => {
						if (event.key !== "Enter") return;
						event.preventDefault();
						step(event.shiftKey ? -1 : 1);
					}}
				/>
				<output className="find-n">
					{done &&
						(count === 0
							? t("find.none")
							: t(count >= MATCH_LIMIT ? "find.countCapped" : "find.count", {
									current: String(current + 1),
									total: String(count),
								}))}
				</output>
				<button
					type="button"
					className="btn ghost sm icon"
					aria-label={t("find.previous")}
					title={t("find.previous")}
					disabled={count === 0}
					onClick={() => step(-1)}
				>
					<ChevronUp size={14} strokeWidth={1.7} aria-hidden="true" />
				</button>
				<button
					type="button"
					className="btn ghost sm icon"
					aria-label={t("find.next")}
					title={t("find.next")}
					disabled={count === 0}
					onClick={() => step(1)}
				>
					<ChevronDown size={14} strokeWidth={1.7} aria-hidden="true" />
				</button>
				<button
					type="button"
					className="btn ghost sm icon"
					aria-label={t("find.close")}
					title={t("find.close")}
					onClick={onClose}
				>
					<X size={14} strokeWidth={1.7} aria-hidden="true" />
				</button>
			</div>
			{done && count === 0 && <p className="find-hint">{t("find.noneHint")}</p>}
		</search>
	);
}
