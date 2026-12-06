// The Todos view, which the sidebar's Todos row opens in the main area: the filters (All, Today, Upcoming, Done, a
// tag and a project) with Add at their end, which opens a dialog that adds a todo from what the user writes (the
// model titles it), and the todos grouped by project. A click on a todo opens it in a dialog; a todo card or a link in a message opens the view with it open.
import { ListTodo, Plus } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import type { SessionSummary, Workspace } from "../../shared/ipc.ts";
import type { StringKey } from "../../shared/strings.ts";
import {
	compareTodos,
	localDate,
	matchesFilter,
	TODO_CONTENT_LIMIT,
	TODO_FILTERS,
	type Todo,
	type TodoFilter,
	usedTags,
} from "../../shared/todos.ts";
import type { View } from "../actions.tsx";
import { useT } from "../i18n.tsx";
import { request } from "../request.ts";
import { Choice, Page } from "../settings/controls.tsx";
import { useTodos } from "../streams.ts";
import { Dialog } from "../ui/Dialog.tsx";
import { TodoEditor } from "./TodoEditor.tsx";
import { TodoRow } from "./TodoRow.tsx";

const FILTER_LABELS: Record<TodoFilter, StringKey> = {
	all: "todos.filterAll",
	today: "todos.filterToday",
	upcoming: "todos.filterUpcoming",
	done: "todos.filterDone",
};
// The project select's value for every project, and for todos without one.
const ALL = "*";
const NONE = "";

export function TodosPage({
	workspaces,
	sessions,
	selected,
	origin,
}: {
	workspaces: Workspace[];
	sessions: SessionSummary[];
	/** The todo to open, when a card or a link named one. */
	selected: string | null;
	/** The view the user came from: a new todo belongs to its session's project. */
	origin: View;
}) {
	const t = useT();
	const view = useTodos();
	const [error, setError] = useState<string | null>(null);
	const [openId, setOpenId] = useState(selected);
	const [filter, setFilter] = useState<TodoFilter>("all");
	const [tag, setTag] = useState<string | null>(null);
	const [project, setProject] = useState(ALL);
	const [adding, setAdding] = useState(false);
	useEffect(() => setOpenId(selected), [selected]);
	const fail = (failure: unknown) => setError(failure instanceof Error ? failure.message : String(failure));
	const today = localDate(new Date());
	const todos = view?.todos ?? [];
	const byId = useMemo(() => new Map(workspaces.map((workspace) => [workspace.id, workspace])), [workspaces]);
	const originSession =
		origin.kind === "session" || origin.kind === "subagent" || origin.kind === "tree"
			? sessions.find(({ id }) => id === origin.sessionId)
			: undefined;
	const originProject = originSession?.workspaceId ?? (origin.kind === "home" ? origin.workspaceId : null) ?? null;
	// A todo whose project was removed or archived shows with the todos without one.
	const projectOf = (todo: Todo) =>
		todo.workspaceId !== null && byId.has(todo.workspaceId) ? todo.workspaceId : NONE;
	const shown = todos
		.filter((todo) => matchesFilter(todo, filter, today))
		.filter((todo) => tag === null || todo.tags.includes(tag))
		.filter((todo) => project === ALL || projectOf(todo) === project)
		.sort((a, b) => compareTodos(a, b, today));
	const groups = [...workspaces.map(({ id }) => id), NONE]
		.map((id) => ({ id, todos: shown.filter((todo) => projectOf(todo) === id) }))
		.filter((group) => group.todos.length > 0);
	const tags = usedTags(todos);
	const open = todos.find(({ id }) => id === openId);
	return (
		<Page wide error={error}>
			<div className="row wrap">
				<h1 className="h1 grow">{t("todos.heading")}</h1>
			</div>
			<div className="row wrap todo-filters">
				<Choice
					label={t("todos.filters")}
					value={filter}
					options={TODO_FILTERS.map((value) => ({ value, label: t(FILTER_LABELS[value]) }))}
					onChange={setFilter}
				/>
				<select
					className="input select-sm"
					aria-label={t("todos.project")}
					value={project}
					onChange={(event) => setProject(event.target.value)}
				>
					<option value={ALL}>{t("todos.allProjects")}</option>
					{workspaces.map((workspace) => (
						<option key={workspace.id} value={workspace.id}>
							{workspace.name}
						</option>
					))}
					<option value={NONE}>{t("todos.noProject")}</option>
				</select>
				{tags.length > 0 && (
					<select
						className="input select-sm"
						aria-label={t("todos.tag")}
						value={tag ?? ""}
						onChange={(event) => setTag(event.target.value === "" ? null : event.target.value)}
					>
						<option value="">{t("todos.allTags")}</option>
						{tags.map((each) => (
							<option key={each} value={each}>
								#{each}
							</option>
						))}
					</select>
				)}
				<span className="grow" />
				<button type="button" className="btn sm primary" onClick={() => setAdding(true)}>
					<Plus size={14} aria-hidden />
					{t("todos.add")}
				</button>
			</div>
			{adding && (
				<AddDialog
					workspaces={workspaces}
					initialProject={originProject !== null && byId.has(originProject) ? originProject : null}
					onClose={() => setAdding(false)}
				/>
			)}
			<div className="col g16">
				{view && groups.length === 0 && (
					<div className="srv-empty">
						<span className="srv-empty-icon" aria-hidden>
							<ListTodo size={20} />
						</span>
						<div className="b">{todos.length === 0 ? t("todos.empty") : t("todos.noneMatch")}</div>
						{todos.length === 0 && <p className="xs muted">{t("todos.emptyHelp")}</p>}
					</div>
				)}
				{groups.map((group) => (
					<section key={group.id} className="col g8" aria-label={byId.get(group.id)?.name ?? t("todos.noProject")}>
						<h2 className="h2">
							{byId.get(group.id)?.name ?? t("todos.noProject")}
							<span className="faint todo-group-count">{group.todos.length}</span>
						</h2>
						<div className="box">
							{group.todos.map((todo) => (
								<TodoRow
									key={todo.id}
									todo={todo}
									today={today}
									selected={todo.id === openId}
									onOpen={() => setOpenId(todo.id)}
									fail={fail}
								/>
							))}
						</div>
					</section>
				))}
				{open && (
					<TodoEditor
						key={open.id}
						todo={open}
						workspaces={workspaces}
						sessions={sessions}
						tags={tags}
						currentSession={originSession ?? null}
						onClose={() => setOpenId(null)}
						fail={fail}
					/>
				)}
			</div>
		</Page>
	);
}

// The dialog that adds a todo: what is to be done (Ctrl/⌘+Enter adds it) and its project. It closes once the todo
// is added; the model writes the title meanwhile.
function AddDialog({
	workspaces,
	initialProject,
	onClose,
}: {
	workspaces: Workspace[];
	initialProject: string | null;
	onClose: () => void;
}) {
	const t = useT();
	const [text, setText] = useState("");
	const [project, setProject] = useState(initialProject ?? NONE);
	const [adding, setAdding] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const add = () => {
		const content = text.trim();
		if (content === "" || adding) return;
		setAdding(true);
		setError(null);
		request("todos.add", { content, patch: { workspaceId: project === NONE ? null : project } })
			.then(onClose)
			.catch((failure: unknown) => {
				setError(failure instanceof Error ? failure.message : String(failure));
				setAdding(false);
			});
	};
	return (
		<Dialog
			wide
			title={t("todos.addLabel")}
			onClose={onClose}
			footer={
				<>
					<span className="xs faint grow">{t("todos.addHint")}</span>
					<button type="button" className="btn ghost" onClick={onClose}>
						{t("common.cancel")}
					</button>
					<button type="button" className="btn primary" disabled={text.trim() === "" || adding} onClick={add}>
						{t("todos.add")}
					</button>
				</>
			}
		>
			<textarea
				data-autofocus
				className="input area todo-add-text"
				aria-label={t("todos.addLabel")}
				placeholder={t("todos.addPlaceholder")}
				rows={5}
				maxLength={TODO_CONTENT_LIMIT}
				value={text}
				onChange={(event) => setText(event.target.value)}
				onKeyDown={(event) => {
					if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
						event.preventDefault();
						add();
					}
				}}
			/>
			<div className="field">
				<span className="label">{t("todos.project")}</span>
				<select
					className="input"
					aria-label={t("todos.project")}
					value={project}
					onChange={(event) => setProject(event.target.value)}
				>
					<option value={NONE}>{t("todos.noProject")}</option>
					{workspaces.map((workspace) => (
						<option key={workspace.id} value={workspace.id}>
							{workspace.name}
						</option>
					))}
				</select>
			</div>
			{error && <p className="dlg-error">{error}</p>}
		</Dialog>
	);
}
