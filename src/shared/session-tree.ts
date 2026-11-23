// The session tree as the Tree view shows it: every entry of the session file with its parent, the rows a filter,
// a search and folded branches leave (the CLI's `/tree` rules: the branch the session is on first, assistant
// messages that only called tools hidden, settings and bookkeeping entries only under All), and the lines that
// draw the tree in front of each row.

/** The Tree view's filters, as the CLI's `/tree` has them. */
export const TREE_FILTERS = ["default", "no-tools", "user", "labeled", "all"] as const;
export type TreeFilter = (typeof TREE_FILTERS)[number];

/** What an entry is, with what its row says; main reads it from the session file. */
export type TreeEntryKind =
	| { kind: "user"; text: string }
	/** `text` is null for a message without text: one that only called tools, was stopped, or failed. */
	| { kind: "assistant"; text: string | null; ending: "stopped" | "failed" | null; error: string | null }
	/** A tool's result, named by its call ("read: src/app.ts:1-20"). */
	| { kind: "tool"; call: string }
	| { kind: "command"; command: string }
	/** A message of another role, such as the system prompt the SDK keeps in the file; its row names the role. */
	| { kind: "message"; role: string }
	| { kind: "custom-message"; customType: string; text: string }
	| { kind: "compaction"; tokensBefore: number }
	| { kind: "branch-summary"; text: string }
	| { kind: "model"; model: string }
	| { kind: "thinking"; level: string }
	| { kind: "custom"; customType: string }
	| { kind: "context-edit"; omitted: boolean; target: string }
	/** A label change; `value` is the label it set, null when it removed one. */
	| { kind: "label"; value: string | null }
	| { kind: "title"; name: string | null }
	| { kind: "usage" };

/** One entry of the session file. `label` is the entry's label now, with when it was set. */
export type TreeEntry = TreeEntryKind & {
	id: string;
	parentId: string | null;
	label: string | null;
	/** When the label was set, in milliseconds since the epoch. */
	labelAt: number | null;
};

/** A session's tree: its entries in the file's order, and the entry the session is at (null before the first). */
export interface SessionTree {
	entries: TreeEntry[];
	leafId: string | null;
	/** The filter the CLI's `/tree` starts with (the `treeFilterMode` setting). */
	filter: TreeFilter;
	/** Whether moving to another point skips the branch summary question (`branchSummary.skipPrompt`). */
	skipSummaryQuestion: boolean;
}

/** What the Tree view shows of the tree: a filter, the search's words, and the branches folded away. */
export interface TreeView {
	filter: TreeFilter;
	search: string;
	folded: ReadonlySet<string>;
}

/** A row of the Tree view. */
export interface TreeRow {
	entry: TreeEntry;
	/** The lines in front of the entry ("│  ├─ "), with ⊟ on a branch that folds and ⊞ on one folded. */
	prefix: string;
	/** The nearest shown ancestor. */
	parentId: string | null;
	/** On the path from the first entry to the one the session is at. */
	onPath: boolean;
	foldable: boolean;
	folded: boolean;
}

/** The rows a view shows of a tree, in the order the CLI lists them. */
export function treeRows(tree: SessionTree, view: TreeView): TreeRow[] {
	const byId = new Map(tree.entries.map((entry) => [entry.id, entry]));
	const path = pathTo(tree.leafId, byId);
	const ordered = preOrder(tree.entries, path);
	const words = view.search.toLowerCase().split(/\s+/).filter(Boolean);
	let shown = ordered.filter(
		(entry) =>
			isListed(entry, tree.leafId) &&
			passes(entry, view.filter) &&
			words.every((word) => searchText(entry).toLowerCase().includes(word)),
	);
	if (view.folded.size > 0) {
		const hidden = new Set<string>();
		for (const entry of ordered) {
			const parent = entry.parentId;
			if (parent !== null && (view.folded.has(parent) || hidden.has(parent))) hidden.add(entry.id);
		}
		shown = shown.filter((entry) => !hidden.has(entry.id));
	}
	return layOut(shown, byId, path, view.folded);
}

/** The text a search matches: the label, the kind of entry, and what it says. */
export function searchText(entry: TreeEntry): string {
	return [entry.label ?? "", entry.kind, entryText(entry)].join(" ");
}

/** What an entry says, without its kind; for rows, search and the selected entry. */
export function entryText(entry: TreeEntryKind): string {
	switch (entry.kind) {
		case "user":
		case "branch-summary":
			return entry.text;
		case "assistant":
			return entry.text ?? entry.error ?? "";
		case "tool":
			return entry.call;
		case "command":
			return entry.command;
		case "message":
			return entry.role;
		case "custom-message":
			return `${entry.customType} ${entry.text}`;
		case "compaction":
			return String(entry.tokensBefore);
		case "model":
			return entry.model;
		case "thinking":
			return entry.level;
		case "custom":
			return entry.customType;
		case "context-edit":
			return entry.target;
		case "label":
			return entry.value ?? "";
		case "title":
			return entry.name ?? "";
		case "usage":
			return "";
	}
}

/**
 * The row a fold-or-move key goes to from `id`: up, the start of the branch segment it is in (or the segment above);
 * down, the start of the next branch below, following first children. Returns `id` when there is nowhere to go.
 */
export function branchStart(rows: readonly TreeRow[], id: string, direction: "up" | "down"): string {
	const children = new Map<string | null, string[]>();
	for (const row of rows) children.set(row.parentId, [...(children.get(row.parentId) ?? []), row.entry.id]);
	const parentOf = new Map(rows.map((row) => [row.entry.id, row.parentId]));
	const index = new Map(rows.map((row, at) => [row.entry.id, at]));
	let current = id;
	if (direction === "down") {
		for (;;) {
			const below = children.get(current) ?? [];
			const first = below[0];
			if (first === undefined) return current;
			if (below.length > 1) return first;
			current = first;
		}
	}
	const start = index.get(id) ?? 0;
	for (;;) {
		const parent = parentOf.get(current) ?? null;
		if (parent === null) return current;
		if ((children.get(parent) ?? []).length > 1 && (index.get(current) ?? 0) < start) return current;
		current = parent;
	}
}

/** When a label was set, as the Tree view's label times show it: the time today, the date before. */
export function labelTime(at: number, now: number): string {
	const date = new Date(at);
	const today = new Date(now);
	const time = `${pad(date.getHours())}:${pad(date.getMinutes())}`;
	const sameYear = date.getFullYear() === today.getFullYear();
	if (sameYear && date.getMonth() === today.getMonth() && date.getDate() === today.getDate()) return time;
	const day = `${date.getMonth() + 1}/${date.getDate()}`;
	return sameYear ? `${day} ${time}` : `${String(date.getFullYear()).slice(-2)}/${day} ${time}`;
}

// The entries from the one the session is at back to the first.
function pathTo(leafId: string | null, byId: Map<string, TreeEntry>): Set<string> {
	const path = new Set<string>();
	let id = leafId;
	while (id !== null && !path.has(id)) {
		path.add(id);
		id = byId.get(id)?.parentId ?? null;
	}
	return path;
}

// Depth first, children in the file's order, but the child whose branch holds the session's entry first.
function preOrder(entries: readonly TreeEntry[], path: Set<string>): TreeEntry[] {
	const known = new Set(entries.map((entry) => entry.id));
	const children = new Map<string | null, TreeEntry[]>();
	for (const entry of entries) {
		// An entry whose parent is not in the file is a root, as the SDK's getTree() makes it.
		const parent = entry.parentId !== null && known.has(entry.parentId) ? entry.parentId : null;
		children.set(parent, [...(children.get(parent) ?? []), entry]);
	}
	const ordered: TreeEntry[] = [];
	const stack = [...activeFirst(children.get(null) ?? [], path)].reverse();
	for (let entry = stack.pop(); entry; entry = stack.pop()) {
		ordered.push(entry);
		stack.push(...activeFirst(children.get(entry.id) ?? [], path).reverse());
	}
	return ordered;
}

function activeFirst(entries: TreeEntry[], path: Set<string>): TreeEntry[] {
	return [...entries.filter((entry) => path.has(entry.id)), ...entries.filter((entry) => !path.has(entry.id))];
}

// Usage records never show; an assistant message without text only when it failed or was stopped, or the session is
// at it.
function isListed(entry: TreeEntry, leafId: string | null): boolean {
	if (entry.kind === "usage") return false;
	if (entry.kind !== "assistant" || entry.id === leafId) return true;
	return entry.text !== null || entry.ending !== null;
}

// Entries Default leaves out: settings and bookkeeping.
const BOOKKEEPING = new Set(["label", "context-edit", "custom", "model", "thinking", "title"]);

function passes(entry: TreeEntry, filter: TreeFilter): boolean {
	switch (filter) {
		case "user":
			return entry.kind === "user";
		case "no-tools":
			return !BOOKKEEPING.has(entry.kind) && entry.kind !== "tool";
		case "labeled":
			return entry.label !== null;
		case "all":
			return true;
		case "default":
			return !BOOKKEEPING.has(entry.kind);
	}
}

// Indents, connectors and gutters of the shown rows, as the CLI's tree draws them: a branch point's children move
// one step right, a chain of single children stays where it is, and an entry whose parent is hidden hangs from its
// nearest shown ancestor.
function layOut(
	shown: TreeEntry[],
	byId: Map<string, TreeEntry>,
	path: Set<string>,
	folded: ReadonlySet<string>,
): TreeRow[] {
	const visible = new Set(shown.map((entry) => entry.id));
	const parentOf = new Map<string, string | null>();
	const children = new Map<string | null, string[]>();
	for (const entry of shown) {
		let parent = entry.parentId;
		while (parent !== null && !visible.has(parent)) parent = byId.get(parent)?.parentId ?? null;
		parentOf.set(entry.id, parent);
		children.set(parent, [...(children.get(parent) ?? []), entry.id]);
	}
	const roots = children.get(null) ?? [];
	const multipleRoots = roots.length > 1;
	type Place = { indent: number; justBranched: boolean; connector: boolean; last: boolean; gutters: Gutter[] };
	const places = new Map<string, Place>();
	const stack: Array<[string, Place, boolean]> = roots
		.map((id, index): [string, Place, boolean] => [
			id,
			{
				indent: multipleRoots ? 1 : 0,
				justBranched: multipleRoots,
				connector: multipleRoots,
				last: index === roots.length - 1,
				gutters: [],
			},
			multipleRoots,
		])
		.reverse();
	const rootChild = new Set<string>();
	for (let next = stack.pop(); next; next = stack.pop()) {
		const [id, place, virtualRootChild] = next;
		places.set(id, place);
		if (virtualRootChild) rootChild.add(id);
		const below = children.get(id) ?? [];
		const branches = below.length > 1;
		const indent = branches || (place.justBranched && place.indent > 0) ? place.indent + 1 : place.indent;
		const display = multipleRoots ? Math.max(0, place.indent - 1) : place.indent;
		const gutters =
			place.connector && !virtualRootChild
				? [...place.gutters, { position: Math.max(0, display - 1), show: !place.last }]
				: place.gutters;
		for (let index = below.length - 1; index >= 0; index -= 1) {
			const child = below[index];
			if (child === undefined) continue;
			stack.push([
				child,
				{ indent, justBranched: branches, connector: branches, last: index === below.length - 1, gutters },
				false,
			]);
		}
	}
	return shown.map((entry) => {
		const place = places.get(entry.id);
		const parentId = parentOf.get(entry.id) ?? null;
		const siblings = children.get(parentId) ?? [];
		const foldable = (children.get(entry.id) ?? []).length > 0 && (parentId === null || siblings.length > 1);
		const isFolded = folded.has(entry.id);
		return {
			entry,
			prefix: place ? prefixOf(place, multipleRoots, rootChild.has(entry.id), foldable, isFolded) : "",
			parentId,
			onPath: path.has(entry.id),
			foldable,
			folded: isFolded,
		};
	});
}

interface Gutter {
	position: number;
	show: boolean;
}

function prefixOf(
	place: { indent: number; connector: boolean; last: boolean; gutters: Gutter[] },
	multipleRoots: boolean,
	virtualRootChild: boolean,
	foldable: boolean,
	folded: boolean,
): string {
	const display = multipleRoots ? Math.max(0, place.indent - 1) : place.indent;
	const connector = place.connector && !virtualRootChild;
	const connectorAt = connector ? display - 1 : -1;
	let prefix = "";
	for (let level = 0; level < display; level += 1) {
		const gutter = place.gutters.find((candidate) => candidate.position === level);
		if (gutter) prefix += gutter.show ? "│  " : "   ";
		else if (level === connectorAt) prefix += `${place.last ? "└" : "├"}${folded ? "⊞" : foldable ? "⊟" : "─"} `;
		else prefix += "   ";
	}
	// A root has no connector to carry the fold mark.
	return !connector && folded ? `${prefix}⊞ ` : prefix;
}

function pad(value: number): string {
	return String(value).padStart(2, "0");
}
