import { describe, expect, it } from "vitest";
import {
	addDays,
	compareTodos,
	draftTitle,
	dueCount,
	dueState,
	matchesFilter,
	messageParts,
	type Todo,
	todoRef,
	todoRefs,
	usedTags,
} from "./todos.ts";

const TODAY = "2026-12-06";

function todo(fields: Partial<Todo>): Todo {
	return {
		id: "aaaaaa",
		title: { kind: "ready", text: "t" },
		content: "c",
		done: false,
		doneAt: null,
		priority: "none",
		dueDate: null,
		dueTime: null,
		tags: [],
		subtasks: [],
		workspaceId: null,
		sessions: [],
		createdAt: 0,
		updatedAt: 0,
		...fields,
	};
}

describe("todo references", () => {
	it("finds each referenced todo once and splits a message at them", () => {
		const text = `Do ${todoRef("abc123")} and ${todoRef("xyz789")}, again ${todoRef("abc123")} [todo:BAD]`;
		expect(todoRefs(text)).toEqual(["abc123", "xyz789"]);
		expect(messageParts(`a ${todoRef("abc123")} b`)).toEqual([
			{ kind: "text", text: "a " },
			{ kind: "todo", id: "abc123" },
			{ kind: "text", text: " b" },
		]);
		expect(messageParts("plain")).toEqual([{ kind: "text", text: "plain" }]);
	});

	it("drafts a title from the first line with text", () => {
		expect(draftTitle("\n  First line  \nsecond")).toBe("First line");
	});
});

describe("due dates", () => {
	it("adds days across months and years", () => {
		expect(addDays("2026-12-30", 3)).toBe("2027-01-02");
		expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
	});

	it("places a todo's date relative to today", () => {
		expect(dueState(todo({ dueDate: "2026-12-05" }), TODAY)).toBe("overdue");
		expect(dueState(todo({ dueDate: TODAY }), TODAY)).toBe("today");
		expect(dueState(todo({ dueDate: "2026-12-13" }), TODAY)).toBe("upcoming");
		expect(dueState(todo({ dueDate: "2026-12-14" }), TODAY)).toBe("later");
		expect(dueState(todo({ dueDate: "2026-12-05", done: true }), TODAY)).toBe("none");
		expect(
			dueCount([todo({ dueDate: TODAY }), todo({ dueDate: "2026-01-01" }), todo({ dueDate: "2027-01-01" })], TODAY),
		).toBe(2);
	});

	it("filters by All (open only), Today, Upcoming and Done", () => {
		const over = todo({ dueDate: "2026-12-01" });
		const soon = todo({ dueDate: "2026-12-08" });
		const done = todo({ done: true, doneAt: 1 });
		expect(matchesFilter(over, "today", TODAY)).toBe(true);
		expect(matchesFilter(soon, "today", TODAY)).toBe(false);
		expect(matchesFilter(soon, "upcoming", TODAY)).toBe(true);
		expect(matchesFilter(done, "done", TODAY)).toBe(true);
		expect(matchesFilter(over, "done", TODAY)).toBe(false);
		expect(matchesFilter(over, "all", TODAY)).toBe(true);
		expect(matchesFilter(done, "all", TODAY)).toBe(false);
	});
});

describe("order and tags", () => {
	it("sorts overdue, then by date and time, then priority, then newest, and done last", () => {
		const list = [
			todo({ id: "done01", done: true, doneAt: 5 }),
			todo({ id: "nodate", priority: "high" }),
			todo({ id: "later1", dueDate: "2026-12-20" }),
			todo({ id: "today2", dueDate: TODAY, dueTime: "15:00" }),
			todo({ id: "today1", dueDate: TODAY, dueTime: "09:00" }),
			todo({ id: "over01", dueDate: "2026-11-01" }),
			todo({ id: "nodat2", priority: "high", createdAt: 9 }),
			todo({ id: "nodat3", priority: "low" }),
		];
		expect(list.sort((a, b) => compareTodos(a, b, TODAY)).map(({ id }) => id)).toEqual([
			"over01",
			"today1",
			"today2",
			"later1",
			"nodat2",
			"nodate",
			"nodat3",
			"done01",
		]);
	});

	it("lists tags by use, then by name", () => {
		expect(usedTags([todo({ tags: ["b", "a"] }), todo({ tags: ["b", "c"] })])).toEqual(["b", "a", "c"]);
	});
});
