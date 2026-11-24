// Find in the conversation: where a query occurs in the text the conversation shows, as ranges over its text nodes
// for the CSS Custom Highlight API. Nothing in the DOM changes. What is not rendered (a collapsed group, the rest of
// a folded code block) is not in the DOM and so is not searched; the lines a clamped thought hides are skipped.

/** No more matches than this are marked: a letter or two can occur tens of thousands of times. */
export const MATCH_LIMIT = 1000;

// Tags that sit inside a line of text: a match may run across them (highlighted code is one span per token).
const INLINE = new Set(["SPAN", "CODE", "STRONG", "EM", "A", "B", "I", "DEL", "S", "MARK", "SUB", "SUP", "KBD", "U"]);
// Where text runs on across its elements. Elsewhere (a step row's label, tag and arguments) every piece of text
// stands for itself, so nothing matches across two of them.
const PROSE = ".md, .umsg, .think-b, pre";
// Not part of the conversation's text: marks and icons, and the line that says what the run does.
const SKIPPED = '[aria-hidden="true"], .activity';

/** The places `query` occurs in the text under `root`, case-insensitively, in reading order, at most MATCH_LIMIT. */
export function findRanges(root: HTMLElement, query: string): Range[] {
	const ranges: Range[] = [];
	if (query === "") return ranges;
	const pattern = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi");
	const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, (node) =>
		node instanceof Element && node.matches(SKIPPED) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT,
	);
	// The text nodes of the line being read, with where each starts in the line's text.
	let line: Array<{ node: Text; start: number }> = [];
	let text = "";
	let owner: Node | null = null;
	const flush = () => {
		for (const match of text.matchAll(pattern)) {
			if (ranges.length >= MATCH_LIMIT) break;
			const range = rangeOf(line, match.index, match.index + match[0].length);
			if (range && shown(range)) ranges.push(range);
		}
		line = [];
		text = "";
	};
	for (let node = walker.nextNode(); node && ranges.length < MATCH_LIMIT; node = walker.nextNode()) {
		if (!(node instanceof Text) || node.data === "") continue;
		const next = lineOf(node);
		if (next !== owner) flush();
		owner = next;
		line.push({ node, start: text.length });
		text += node.data;
	}
	flush();
	return ranges;
}

// What a text node's line is: inside prose, the closest element that is not inline; elsewhere the node itself.
function lineOf(node: Text): Node {
	let element = node.parentElement;
	if (!element?.closest(PROSE)) return node;
	while (element && INLINE.has(element.tagName)) element = element.parentElement;
	return element ?? node;
}

// The range from `start` to `end` in a line's text, over the text nodes that hold them.
function rangeOf(line: Array<{ node: Text; start: number }>, start: number, end: number): Range | null {
	const first = line.findLast((piece) => piece.start <= start);
	const last = line.findLast((piece) => piece.start < end);
	if (!first || !last) return null;
	const range = document.createRange();
	range.setStart(first.node, start - first.start);
	range.setEnd(last.node, end - last.start);
	return range;
}

// A thought at the Thinking level shows its first lines only; a match in the rest is in the DOM but not on screen.
function shown(range: Range): boolean {
	const clamp = range.startContainer.parentElement?.closest(".clamp");
	return !clamp || range.getBoundingClientRect().bottom <= clamp.getBoundingClientRect().bottom + 1;
}
