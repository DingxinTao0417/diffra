// How the Todos view, the sidebar and the todo cards write a todo's due date and priority.
import type { StringKey } from "../../shared/strings.ts";
import { addDays, dueState, type Todo, type TodoPriority } from "../../shared/todos.ts";

type T = (key: StringKey, values?: Record<string, string>) => string;

export const PRIORITY_LABELS: Record<TodoPriority, StringKey> = {
	none: "todos.priorityNone",
	low: "todos.priorityLow",
	medium: "todos.priorityMedium",
	high: "todos.priorityHigh",
};

/** The due date as a row shows it: Today, Tomorrow, or the date (with the year when it is not this one), and the time. */
export function dueText(todo: Pick<Todo, "dueDate" | "dueTime">, today: string, t: T): string | null {
	if (todo.dueDate === null) return null;
	const [year, month, day] = todo.dueDate.split("-").map(Number);
	const date =
		todo.dueDate === today
			? t("todos.today")
			: todo.dueDate === addDays(today, 1)
				? t("todos.tomorrow")
				: new Date(year ?? 1970, (month ?? 1) - 1, day ?? 1).toLocaleDateString([], {
						month: "short",
						day: "numeric",
						...(todo.dueDate.slice(0, 4) !== today.slice(0, 4) ? { year: "numeric" } : {}),
					});
	return todo.dueTime === null ? date : `${date} ${todo.dueTime}`;
}

/** The class of a due date: overdue ones are red, today's stand out. */
export function dueClass(todo: Pick<Todo, "done" | "dueDate">, today: string): string {
	const state = dueState(todo, today);
	return state === "overdue" ? "todo-due over" : state === "today" ? "todo-due today" : "todo-due";
}
