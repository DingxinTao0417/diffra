import { describe, expect, it } from "vitest";
import {
	branchStart,
	labelTime,
	type SessionTree,
	type TreeEntry,
	type TreeEntryKind,
	type TreeView,
	treeRows,
} from "./session-tree.ts";

let counter = 0;
function entry(id: string, parentId: string | null, kind: TreeEntryKind, label: string | null = null): TreeEntry {
	counter += 1;
	return { ...kind, id, parentId, label, labelAt: label === null ? null : counter };
}

const user = (text: string): TreeEntryKind => ({ kind: "user", text });
const reply = (text: string | null): TreeEntryKind => ({ kind: "assistant", text, ending: null, error: null });

// u1 → a1 → u2 (left branch, labeled) → s1 (branch summary)
//          → u3 (the branch the session is on) → a2 (tool call only) → t1 → m1 (model change) → u4 → a3
const entries: TreeEntry[] = [
	entry("u1", null, user("Plan the desktop shell")),
	entry("a1", "u1", reply("I'll read the session factory first")),
	entry("u2", "a1", user("Use a single-pane layout instead"), "single-pane"),
	entry("s1", "u2", { kind: "branch-summary", text: "tried a single pane" }),
	entry("u3", "a1", user("Keep three panes")),
	entry("a2", "u3", reply(null)),
	entry("t1", "a2", { kind: "tool", call: "edit: shell/Layout.tsx" }),
	entry("m1", "t1", { kind: "model", model: "gpt-6.2-sol" }),
	entry("u4", "m1", user("Write the README section"), "docs"),
	entry("a3", "u4", reply("Added a Desktop section")),
	entry("x1", "a3", { kind: "usage" }),
];

const tree: SessionTree = { entries, leafId: "a3", filter: "default", skipSummaryQuestion: false };
const view = (change: Partial<TreeView> = {}): TreeView => ({
	filter: "default",
	search: "",
	folded: new Set(),
	...change,
});
const ids = (change: Partial<TreeView> = {}, from = tree) => treeRows(from, view(change)).map((row) => row.entry.id);

describe("treeRows", () => {
	it("lists the branch the session is on first, and leaves out usage, bookkeeping and tool-only replies", () => {
		expect(ids()).toEqual(["u1", "a1", "u3", "t1", "u4", "a3", "u2", "s1"]);
	});

	it("draws the branch point and marks the path to the session's entry", () => {
		const rows = treeRows(tree, view());
		// The first entries after a branch point move one step further right, as in the CLI.
		expect(rows.map((row) => row.prefix)).toEqual(["", "", "├⊟ ", "│     ", "│     ", "│     ", "└⊟ ", "      "]);
		expect(rows.filter((row) => row.onPath).map((row) => row.entry.id)).toEqual(["u1", "a1", "u3", "t1", "u4", "a3"]);
		expect(rows.find((row) => row.entry.id === "s1")?.parentId).toBe("u2");
	});

	it("filters as the CLI's tree does", () => {
		expect(ids({ filter: "no-tools" })).toEqual(["u1", "a1", "u3", "u4", "a3", "u2", "s1"]);
		expect(ids({ filter: "user" })).toEqual(["u1", "u3", "u4", "u2"]);
		expect(ids({ filter: "labeled" })).toEqual(["u4", "u2"]);
		expect(ids({ filter: "all" })).toEqual(["u1", "a1", "u3", "t1", "m1", "u4", "a3", "u2", "s1"]);
	});

	it("searches every word in labels, kinds and text", () => {
		expect(ids({ search: "single" })).toEqual(["u2", "s1"]);
		expect(ids({ search: "DOCS readme" })).toEqual(["u4"]);
		expect(ids({ search: "branch-summary" })).toEqual(["s1"]);
		expect(ids({ search: "nothing like this" })).toEqual([]);
	});

	it("shows a reply without text when the session is at it, or when it failed", () => {
		const atToolCall = { ...tree, leafId: "a2" };
		expect(ids({}, atToolCall)).toContain("a2");
		const failed = {
			...tree,
			entries: tree.entries.map((item) =>
				item.id === "a2"
					? { ...item, kind: "assistant" as const, text: null, ending: "failed" as const, error: "529" }
					: item,
			),
		};
		expect(ids({}, failed)).toContain("a2");
	});

	it("folds a branch away, and marks it folded", () => {
		const rows = treeRows(tree, view({ folded: new Set(["u2"]) }));
		expect(rows.map((row) => row.entry.id)).toEqual(["u1", "a1", "u3", "t1", "u4", "a3", "u2"]);
		expect(rows.at(-1)).toMatchObject({ folded: true, prefix: "└⊞ " });
		expect(treeRows(tree, view()).find((row) => row.entry.id === "u3")?.foldable).toBe(true);
		expect(treeRows(tree, view()).find((row) => row.entry.id === "t1")?.foldable).toBe(false);
	});

	it("treats an entry whose parent is missing as a root", () => {
		const orphan = { ...tree, entries: [...entries, entry("o1", "gone", user("orphan"))] };
		const rows = treeRows(orphan, view());
		expect(rows.at(-1)?.entry.id).toBe("o1");
		expect(rows.at(-1)?.parentId).toBeNull();
	});
});

describe("branchStart", () => {
	it("moves to the start of the branch segment above, and to the next branch below", () => {
		const rows = treeRows(tree, view());
		expect(branchStart(rows, "a3", "up")).toBe("u3");
		expect(branchStart(rows, "u3", "up")).toBe("u1");
		expect(branchStart(rows, "u1", "down")).toBe("u3");
		expect(branchStart(rows, "u3", "down")).toBe("a3");
	});
});

describe("labelTime", () => {
	const now = new Date(2026, 10, 23, 15, 0).getTime();
	it("says the time today, the day this year, and the year before", () => {
		expect(labelTime(new Date(2026, 10, 23, 10, 58).getTime(), now)).toBe("10:58");
		expect(labelTime(new Date(2026, 2, 4, 9, 5).getTime(), now)).toBe("3/4 09:05");
		expect(labelTime(new Date(2025, 11, 31, 23, 59).getTime(), now)).toBe("25/12/31 23:59");
	});
});
