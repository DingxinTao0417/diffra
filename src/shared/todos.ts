// The user's todos: what the Todos view lists and edits, what the agent's todo tools read and change, and what
// links a todo to the sessions it was sent to. A todo is written as free text; its title comes from the model
// (or the user) afterwards. A message carries a todo by its reference, `[todo:<id>]`, which links the session
// it is sent in and tells the agent which todo it is about.
import { type Static, Type } from "typebox";

export const TODO_PRIORITIES = ["none", "low", "medium", "high"] as const;
export type TodoPriority = (typeof TODO_PRIORITIES)[number];

/** A todo's id: six lowercase letters and digits, short enough to read in a message. */
export const TODO_ID_PATTERN = "^[a-z0-9]{6}$";
export const TodoIdSchema = Type.String({ pattern: TODO_ID_PATTERN });

// Limits that keep the store and IPC bounded.
export const TODO_CONTENT_LIMIT = 20_000;
export const TODO_TITLE_LIMIT = 200;
export const TAG_LIMIT = 40;

export const SubtaskSchema = Type.Object({
	id: Type.String({ minLength: 1, maxLength: 40 }),
	title: Type.String({ minLength: 1, maxLength: TODO_TITLE_LIMIT }),
	done: Type.Boolean(),
});
export type Subtask = Static<typeof SubtaskSchema>;

/** A date as `YYYY-MM-DD`, in the user's local time. */
export const DateSchema = Type.String({ pattern: "^\\d{4}-\\d{2}-\\d{2}$" });
/** A time of day as `HH:MM`, 24-hour. */
export const TimeSchema = Type.String({ pattern: "^([01]\\d|2[0-3]):[0-5]\\d$" });
export const TagSchema = Type.String({ minLength: 1, maxLength: TAG_LIMIT, pattern: "^[^\\s,]+$" });

/** What the Todos view and the agent's tools may change on a todo; each field left out stays as it is. */
export const TodoPatchSchema = Type.Object({
	title: Type.Optional(Type.String({ minLength: 1, maxLength: TODO_TITLE_LIMIT, pattern: "\\S" })),
	content: Type.Optional(Type.String({ minLength: 1, maxLength: TODO_CONTENT_LIMIT, pattern: "\\S" })),
	done: Type.Optional(Type.Boolean()),
	priority: Type.Optional(Type.Enum([...TODO_PRIORITIES])),
	dueDate: Type.Optional(Type.Union([DateSchema, Type.Null()])),
	dueTime: Type.Optional(Type.Union([TimeSchema, Type.Null()])),
	tags: Type.Optional(Type.Array(TagSchema, { maxItems: 20 })),
	subtasks: Type.Optional(Type.Array(SubtaskSchema, { maxItems: 100 })),
	workspaceId: Type.Optional(Type.Union([Type.String({ minLength: 1 }), Type.Null()])),
});
export type TodoPatch = Static<typeof TodoPatchSchema>;

/**
 * A todo's title: the one the model or the user wrote, or, until there is one, the start of the content while
 * the model writes it (`pending`) or after it could not (`failed`).
 */
export type TodoTitle =
	| { kind: "ready"; text: string }
	| { kind: "pending"; draft: string }
	| { kind: "failed"; draft: string; error: string };

export interface Todo {
	id: string;
	title: TodoTitle;
	/** What the user wrote: the idea, notes, details. */
	content: string;
	done: boolean;
	/** Milliseconds since the epoch; null while not done. */
	doneAt: number | null;
	priority: TodoPriority;
	dueDate: string | null;
	/** Only with a date. */
	dueTime: string | null;
	tags: string[];
	subtasks: Subtask[];
	/** The project it belongs to; null for none. */
	workspaceId: string | null;
	/** The sessions it was sent to or worked on in, oldest first. */
	sessions: string[];
	createdAt: number;
	updatedAt: number;
}

export interface TodosView {
	todos: Todo[];
}

/** The text a todo's title shows. */
export function titleText(title: TodoTitle): string {
	return title.kind === "ready" ? title.text : title.draft;
}

/** The start of the content, as a title stands in until there is one. */
export function draftTitle(content: string): string {
	const line = (content.trim().split(/\r?\n/, 1)[0] ?? "").trim();
	return line.length > 60 ? `${line.slice(0, 59)}…` : line;
}

/** How a todo is named in a message. */
export function todoRef(id: string): string {
	return `[todo:${id}]`;
}

/** The ids of the todos a message names, in order, each once. */
export function todoRefs(text: string): string[] {
	return [...new Set([...text.matchAll(/\[todo:([a-z0-9]{6})\]/g)].map((match) => match[1] ?? ""))];
}

/** A message's text cut at its todo references, for showing each as a link. */
export type MessagePart = { kind: "text"; text: string } | { kind: "todo"; id: string };

export function messageParts(text: string): MessagePart[] {
	const parts: MessagePart[] = [];
	let last = 0;
	for (const match of text.matchAll(/\[todo:([a-z0-9]{6})\]/g)) {
		if (match.index > last) parts.push({ kind: "text", text: text.slice(last, match.index) });
		parts.push({ kind: "todo", id: match[1] ?? "" });
		last = match.index + match[0].length;
	}
	if (last < text.length) parts.push({ kind: "text", text: text.slice(last) });
	return parts;
}

/** A date as `YYYY-MM-DD` in local time. */
export function localDate(at: Date): string {
	const pad = (value: number) => String(value).padStart(2, "0");
	return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`;
}

/** The local date `days` after `date` (`YYYY-MM-DD`). */
export function addDays(date: string, days: number): string {
	const [year, month, day] = date.split("-").map(Number);
	return localDate(new Date(year ?? 1970, (month ?? 1) - 1, (day ?? 1) + days));
}

/** Where an open todo's due date stands on `today`; done todos and todos without a date are never due. */
export type DueState = "none" | "overdue" | "today" | "upcoming" | "later";

// "Upcoming" reaches this many days past today.
export const UPCOMING_DAYS = 7;

export function dueState(todo: Pick<Todo, "done" | "dueDate">, today: string): DueState {
	if (todo.done || todo.dueDate === null) return "none";
	if (todo.dueDate < today) return "overdue";
	if (todo.dueDate === today) return "today";
	return todo.dueDate <= addDays(today, UPCOMING_DAYS) ? "upcoming" : "later";
}

/** The open todos due today or overdue: the number the sidebar shows. */
export function dueCount(todos: readonly Todo[], today: string): number {
	return todos.filter((todo) => {
		const state = dueState(todo, today);
		return state === "overdue" || state === "today";
	}).length;
}

export const TODO_FILTERS = ["all", "today", "upcoming", "done"] as const;
export type TodoFilter = (typeof TODO_FILTERS)[number];

/** Whether a todo shows under a filter: All shows the open todos, Today the open ones due by today, Done the rest. */
export function matchesFilter(todo: Todo, filter: TodoFilter, today: string): boolean {
	const state = dueState(todo, today);
	switch (filter) {
		case "all":
			return !todo.done;
		case "today":
			return state === "overdue" || state === "today";
		case "upcoming":
			return state === "today" || state === "upcoming";
		case "done":
			return todo.done;
	}
}

const PRIORITY_RANK: Record<TodoPriority, number> = { high: 0, medium: 1, low: 2, none: 3 };

/**
 * The order of a list: open todos first (overdue ones, then by due date with undated ones last, then by
 * priority, then the newest), then the done ones, the latest done first.
 */
export function compareTodos(a: Todo, b: Todo, today: string): number {
	if (a.done !== b.done) return a.done ? 1 : -1;
	if (a.done) return (b.doneAt ?? 0) - (a.doneAt ?? 0);
	const overdue = (todo: Todo) => (dueState(todo, today) === "overdue" ? 0 : 1);
	if (overdue(a) !== overdue(b)) return overdue(a) - overdue(b);
	const due = (todo: Todo) => (todo.dueDate === null ? "9999-99-99" : `${todo.dueDate}T${todo.dueTime ?? "99:99"}`);
	if (due(a) !== due(b)) return due(a) < due(b) ? -1 : 1;
	if (a.priority !== b.priority) return PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority];
	return b.createdAt - a.createdAt;
}

/** The tags the todos use, most used first, then by name. */
export function usedTags(todos: readonly Todo[]): string[] {
	const counts = new Map<string, number>();
	for (const todo of todos) for (const tag of todo.tags) counts.set(tag, (counts.get(tag) ?? 0) + 1);
	return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([tag]) => tag);
}
