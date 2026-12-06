// A todo in the Todos view's list: its check, its title (with the model still writing it, or a mark when it could
// not), its due date, priority, tags and how many subtasks are done. A click opens it in a dialog. A done todo has
// Delete at its end, which asks once more in its place before the todo goes.
import { CircleAlert, Flag, Trash2 } from "lucide-react";
import { useState } from "react";
import { type Todo, titleText } from "../../shared/todos.ts";
import { useT } from "../i18n.tsx";
import { request } from "../request.ts";
import { dueClass, dueText, PRIORITY_LABELS } from "./todo-text.ts";

export function TodoRow({
	todo,
	today,
	selected,
	onOpen,
	fail,
}: {
	todo: Todo;
	today: string;
	selected: boolean;
	onOpen: () => void;
	fail: (failure: unknown) => void;
}) {
	const t = useT();
	const due = dueText(todo, today, t);
	const subtasksDone = todo.subtasks.filter((subtask) => subtask.done).length;
	const [confirming, setConfirming] = useState(false);
	return (
		<div className={["li todo-row", selected && "sel", todo.done && "done"].filter(Boolean).join(" ")}>
			<input
				type="checkbox"
				className="checkbox"
				aria-label={t(todo.done ? "todos.markOpen" : "todos.markDone", { title: titleText(todo.title) })}
				checked={todo.done}
				onChange={(event) =>
					request("todos.update", { todoId: todo.id, patch: { done: event.target.checked } }).catch(fail)
				}
			/>
			<button type="button" className="li-main grow col todo-row-main" aria-haspopup="dialog" onClick={onOpen}>
				<span className="row g6">
					<span className={todo.title.kind === "ready" ? "ell todo-title" : "ell todo-title draft"}>
						{titleText(todo.title)}
					</span>
					{todo.title.kind === "pending" && <span className="spin" role="img" aria-label={t("todos.titling")} />}
					{todo.title.kind === "failed" && (
						<CircleAlert size={13} className="todo-title-failed" role="img" aria-label={t("todos.titleFailed")} />
					)}
				</span>
				{(due !== null || todo.priority !== "none" || todo.tags.length > 0 || todo.subtasks.length > 0) && (
					<span className="row wrap g8 xs muted todo-meta">
						{due !== null && <span className={dueClass(todo, today)}>{due}</span>}
						{todo.priority !== "none" && (
							<span className={`todo-prio p-${todo.priority}`}>
								<Flag size={11} aria-hidden="true" />
								{t(PRIORITY_LABELS[todo.priority])}
							</span>
						)}
						{todo.subtasks.length > 0 && (
							<span>
								{t("todos.subtasksDone", {
									done: String(subtasksDone),
									count: String(todo.subtasks.length),
								})}
							</span>
						)}
						{todo.tags.map((tag) => (
							<span key={tag} className="todo-tag">
								#{tag}
							</span>
						))}
					</span>
				)}
			</button>
			{todo.done &&
				(confirming ? (
					<button
						type="button"
						className="btn sm danger"
						// biome-ignore lint/a11y/noAutofocus: the second press must land on the button that asks it.
						autoFocus
						onBlur={() => setConfirming(false)}
						onClick={() => request("todos.remove", { todoId: todo.id }).catch(fail)}
					>
						{t("todos.confirmDelete")}
					</button>
				) : (
					<button
						type="button"
						className="btn sm ghost icon todo-row-delete"
						aria-label={t("todos.deleteTodo", { title: titleText(todo.title) })}
						title={t("todos.delete")}
						onClick={() => setConfirming(true)}
					>
						<Trash2 size={14} aria-hidden />
					</button>
				))}
		</div>
	);
}
