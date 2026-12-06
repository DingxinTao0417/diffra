// A todo the agent added, changed or deleted with its user_todo_* tools, as a card in the transcript: the todo's
// title, due date, priority and project as they are now (the todos stream keeps it live), a check once it is done,
// and Deleted once it is gone. A click opens it in the Todos view. The title the call returned stands in while the
// todos are not known yet and after the todo was deleted.
import { CircleCheck, Flag, ListTodo } from "lucide-react";
import { memo } from "react";
import type { TranscriptItem } from "../../shared/session.ts";
import type { StringKey } from "../../shared/strings.ts";
import { localDate, titleText, todoRef } from "../../shared/todos.ts";
import { useActions } from "../actions.tsx";
import { useT } from "../i18n.tsx";
import { useTodos, useWorkspaces } from "../streams.ts";
import { dueClass, dueText, PRIORITY_LABELS } from "../todos/todo-text.ts";

type TodoItem = Extract<TranscriptItem, { kind: "todo" }>;

const ACTION_LABELS: Record<TodoItem["action"], StringKey> = {
	add: "todos.cardAdded",
	update: "todos.cardUpdated",
	delete: "todos.cardDeleted",
};

export const TodoCard = memo(function TodoCard({ item }: { item: TodoItem }) {
	const t = useT();
	const actions = useActions();
	const view = useTodos();
	const workspaces = useWorkspaces();
	const todo = item.todoId === null ? undefined : view?.todos.find(({ id }) => id === item.todoId);
	// Known todos but not this one: it was deleted, here or later.
	const gone = item.todoId !== null && view !== null && todo === undefined && item.status === "done";
	const title = todo ? titleText(todo.title) : item.title || (item.todoId ? todoRef(item.todoId) : "");
	const today = localDate(new Date());
	const due = todo ? dueText(todo, today, t) : null;
	const project = todo?.workspaceId ? workspaces?.workspaces.find(({ id }) => id === todo.workspaceId) : undefined;
	const body = (
		<>
			<span className="todo-card-icon" aria-hidden="true">
				{todo?.done ? <CircleCheck size={15} strokeWidth={1.8} /> : <ListTodo size={15} strokeWidth={1.8} />}
			</span>
			<span className="col grow todo-card-main">
				<span className="xs faint">
					{item.status === "running" ? t("todos.cardRunning") : t(ACTION_LABELS[item.action])}
				</span>
				<span className={todo?.done || gone ? "b ell todo-card-title done" : "b ell todo-card-title"}>{title}</span>
				{todo && (due !== null || todo.priority !== "none" || project) && (
					<span className="row wrap g8 xs muted">
						{due !== null && <span className={dueClass(todo, today)}>{due}</span>}
						{todo.priority !== "none" && (
							<span className={`todo-prio p-${todo.priority}`}>
								<Flag size={11} aria-hidden="true" />
								{t(PRIORITY_LABELS[todo.priority])}
							</span>
						)}
						{project && <span>{project.name}</span>}
					</span>
				)}
			</span>
			{gone && <span className="badge">{t("todos.deleted")}</span>}
			{item.status === "running" && <span className="spin" aria-hidden />}
		</>
	);
	return todo ? (
		<button
			type="button"
			className="boxed row sm todo-card"
			aria-label={t("todos.cardOpen", { title })}
			onClick={() => actions.navigate({ kind: "todos", todoId: todo.id })}
		>
			{body}
		</button>
	) : (
		<div className="boxed row sm todo-card">{body}</div>
	);
});
