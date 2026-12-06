// The open todo as a dialog over the Todos view: every field, saved as it changes (text fields when they lose
// focus), Optimize under the notes (the fast model rewrites them as a prompt), the sessions it was sent to, Send (to
// the session it was last sent to, another one, or a new session), and Delete. Send only fills the target's message
// box, with the todo as a chip that links the session once the message goes: the user reads it and sends it.
import { Check, RotateCcw, Sparkles, Trash2, Undo2, X } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import type { SessionSummary, Workspace } from "../../shared/ipc.ts";
import {
	localDate,
	type Subtask,
	TAG_LIMIT,
	TODO_CONTENT_LIMIT,
	TODO_PRIORITIES,
	TODO_TITLE_LIMIT,
	type Todo,
	type TodoPatch,
	titleText,
} from "../../shared/todos.ts";
import { useActions } from "../actions.tsx";
import { useT } from "../i18n.tsx";
import { request } from "../request.ts";
import { todoAttachment } from "../session/attachments.ts";
import { updateDraft } from "../session/drafts.ts";
import { Choice } from "../settings/controls.tsx";
import { Dialog } from "../ui/Dialog.tsx";
import { PRIORITY_LABELS } from "./todo-text.ts";

// Where Send puts the todo: a session by id, or a new session in a project.
type Target = { kind: "session"; sessionId: string } | { kind: "new"; workspaceId: string | null };
// Sessions of the todo's project offered besides the ones it was sent to.
const RECENT_SESSIONS = 8;

export function TodoEditor({
	todo,
	workspaces,
	sessions,
	tags,
	currentSession,
	onClose,
	fail,
}: {
	todo: Todo;
	workspaces: Workspace[];
	sessions: SessionSummary[];
	tags: string[];
	/** The session the user came from, offered as a target. */
	currentSession: SessionSummary | null;
	onClose: () => void;
	fail: (failure: unknown) => void;
}) {
	const t = useT();
	const ids = useId();
	const [removing, setRemoving] = useState(false);
	const save = (patch: TodoPatch) => request("todos.update", { todoId: todo.id, patch }).catch(fail);
	const known = new Map(sessions.map((session) => [session.id, session]));
	const linked = todo.sessions.flatMap((id) => known.get(id) ?? []).reverse();
	return (
		<Dialog
			wide
			title={titleText(todo.title)}
			onClose={onClose}
			footer={
				removing ? (
					<>
						<span className="sm grow">{t("todos.deleteMessage", { title: titleText(todo.title) })}</span>
						<button type="button" className="btn ghost" onClick={() => setRemoving(false)}>
							{t("common.cancel")}
						</button>
						<button
							type="button"
							className="btn danger"
							onClick={() => {
								onClose();
								request("todos.remove", { todoId: todo.id }).catch(fail);
							}}
						>
							{t("todos.delete")}
						</button>
					</>
				) : (
					<>
						<button type="button" className="btn ghost" onClick={() => setRemoving(true)}>
							<Trash2 size={14} aria-hidden />
							{t("todos.delete")}
						</button>
						<span className="grow" />
						<button
							type="button"
							className="btn ghost"
							aria-pressed={todo.done}
							onClick={() => save({ done: !todo.done })}
						>
							{todo.done ? <RotateCcw size={14} aria-hidden /> : <Check size={14} aria-hidden />}
							{t(todo.done ? "todos.reopen" : "todos.complete")}
						</button>
						<button type="button" className="btn primary" onClick={onClose}>
							{t("common.close")}
						</button>
					</>
				)
			}
		>
			<div className="col g16 todo-editor">
				<div className="field">
					<label className="label" htmlFor={`${ids}title`}>
						{t("todos.title")}
					</label>
					<SavedText
						id={`${ids}title`}
						value={todo.title.kind === "ready" ? todo.title.text : ""}
						placeholder={todo.title.kind === "ready" ? "" : todo.title.draft}
						maxLength={TODO_TITLE_LIMIT}
						onSave={(title) => {
							if (title.trim() !== "") save({ title: title.trim() });
						}}
					/>
					{todo.title.kind === "pending" && <p className="help">{t("todos.titling")}</p>}
					{todo.title.kind === "failed" && (
						<p className="help row wrap g6">
							<span className="todo-title-failed">
								{t("todos.titleFailedBecause", { error: todo.title.error })}
							</span>
							<button
								type="button"
								className="btn sm ghost"
								onClick={() => request("todos.retryTitle", { todoId: todo.id }).catch(fail)}
							>
								<RotateCcw size={12} aria-hidden />
								{t("todos.retryTitle")}
							</button>
						</p>
					)}
				</div>
				<ContentField todo={todo} save={save} fail={fail} />
				<div className="row wrap g16">
					<div className="field">
						<span className="label">{t("todos.due")}</span>
						<div className="row g6">
							<input
								type="date"
								className="input todo-date"
								aria-label={t("todos.dueDate")}
								value={todo.dueDate ?? ""}
								onChange={(event) => save({ dueDate: event.target.value === "" ? null : event.target.value })}
							/>
							<input
								type="time"
								className="input todo-time"
								aria-label={t("todos.dueTime")}
								disabled={todo.dueDate === null}
								value={todo.dueTime ?? ""}
								onChange={(event) => save({ dueTime: event.target.value === "" ? null : event.target.value })}
							/>
							{todo.dueDate === null && (
								<button
									type="button"
									className="btn sm ghost"
									onClick={() => save({ dueDate: localDate(new Date()) })}
								>
									{t("todos.today")}
								</button>
							)}
						</div>
					</div>
					<div className="field">
						<span className="label">{t("todos.priority")}</span>
						<Choice
							label={t("todos.priority")}
							value={todo.priority}
							options={TODO_PRIORITIES.map((value) => ({ value, label: t(PRIORITY_LABELS[value]) }))}
							onChange={(priority) => save({ priority })}
						/>
					</div>
				</div>
				<div className="field">
					<label className="label" htmlFor={`${ids}project`}>
						{t("todos.project")}
					</label>
					<select
						id={`${ids}project`}
						className="input"
						value={todo.workspaceId ?? ""}
						onChange={(event) => save({ workspaceId: event.target.value === "" ? null : event.target.value })}
					>
						<option value="">{t("todos.noProject")}</option>
						{workspaces.map((workspace) => (
							<option key={workspace.id} value={workspace.id}>
								{workspace.name}
							</option>
						))}
					</select>
				</div>
				<Tags todo={todo} known={tags} save={save} />
				<Subtasks todo={todo} save={save} />
				{linked.length > 0 && <Linked sessions={linked} />}
				<Send
					todo={todo}
					workspaces={workspaces}
					sessions={sessions}
					linked={linked}
					currentSession={currentSession}
					fail={fail}
				/>
			</div>
		</Dialog>
	);
}

// A text field that saves when it loses focus; a single line also on Enter.
function SavedText({
	id,
	value,
	placeholder,
	maxLength,
	onSave,
}: {
	id: string;
	value: string;
	placeholder?: string;
	maxLength: number;
	onSave: (text: string) => void;
}) {
	const [text, setText] = useState(value);
	const [last, setLast] = useState(value);
	// The todo changed elsewhere (another window, the agent): the field follows it.
	if (value !== last) {
		setLast(value);
		setText(value);
	}
	const save = () => {
		if (text !== value) onSave(text);
	};
	// Closing the dialog removes the field without a blur: what was typed is saved then.
	const unsaved = useRef(save);
	unsaved.current = save;
	useEffect(() => () => unsaved.current(), []);
	return (
		<input
			id={id}
			className="input"
			placeholder={placeholder}
			maxLength={maxLength}
			value={text}
			onChange={(event) => setText(event.target.value)}
			onBlur={save}
			onKeyDown={(event) => {
				if (event.key === "Enter") save();
			}}
		/>
	);
}

// The notes, saved when the field loses focus, with Optimize under them: the fast model rewrites what the field holds
// as a prompt, which replaces it and is saved; Undo puts back what was there before.
function ContentField({
	todo,
	save,
	fail,
}: {
	todo: Todo;
	save: (patch: TodoPatch) => void;
	fail: (failure: unknown) => void;
}) {
	const t = useT();
	const id = useId();
	const [text, setText] = useState(todo.content);
	const [last, setLast] = useState(todo.content);
	const [optimizing, setOptimizing] = useState(false);
	const [before, setBefore] = useState<string | null>(null);
	// The todo changed elsewhere (another window, the agent): the field follows it.
	if (todo.content !== last) {
		setLast(todo.content);
		setText(todo.content);
	}
	const keep = (content: string) => {
		if (content.trim() !== "" && content !== todo.content) save({ content });
	};
	// Closing the dialog removes the field without a blur: what was typed is saved then.
	const unsaved = useRef(() => keep(text));
	unsaved.current = () => keep(text);
	useEffect(() => () => unsaved.current(), []);
	const optimize = () => {
		if (text.trim() === "" || optimizing) return;
		setOptimizing(true);
		const original = text;
		request("todos.optimize", { todoId: todo.id, content: original })
			.then((rewritten) => {
				setBefore(original);
				setText(rewritten);
				keep(rewritten);
			})
			.catch(fail)
			.finally(() => setOptimizing(false));
	};
	return (
		<div className="field">
			<label className="label" htmlFor={id}>
				{t("todos.content")}
			</label>
			<textarea
				id={id}
				className="input area todo-content"
				rows={6}
				maxLength={TODO_CONTENT_LIMIT}
				readOnly={optimizing}
				value={text}
				onChange={(event) => {
					setText(event.target.value);
					setBefore(null);
				}}
				onBlur={() => keep(text)}
			/>
			<div className="row g6">
				<button
					type="button"
					className="btn sm ghost"
					title={t("todos.optimizeHelp")}
					disabled={optimizing || text.trim() === ""}
					onClick={optimize}
				>
					{optimizing ? <span className="spin" aria-hidden /> : <Sparkles size={13} aria-hidden />}
					{optimizing ? t("todos.optimizing") : t("todos.optimize")}
				</button>
				{before !== null && !optimizing && (
					<button
						type="button"
						className="btn sm ghost"
						onClick={() => {
							setText(before);
							keep(before);
							setBefore(null);
						}}
					>
						<Undo2 size={13} aria-hidden />
						{t("todos.undoOptimize")}
					</button>
				)}
			</div>
		</div>
	);
}

// Tags as chips, and a field that adds one on Enter or a comma, offering the tags other todos use.
function Tags({ todo, known, save }: { todo: Todo; known: string[]; save: (patch: TodoPatch) => void }) {
	const t = useT();
	const list = useId();
	const [text, setText] = useState("");
	const add = () => {
		const tag = text
			.trim()
			.replace(/^#/, "")
			.replaceAll(/[\s,]+/g, "-")
			.slice(0, TAG_LIMIT);
		setText("");
		if (tag !== "" && !todo.tags.includes(tag)) save({ tags: [...todo.tags, tag] });
	};
	return (
		<div className="field">
			<span className="label">{t("todos.tags")}</span>
			<div className="row wrap g6">
				{todo.tags.map((tag) => (
					<span key={tag} className="chip todo-chip">
						#{tag}
						<button
							type="button"
							className="todo-chip-x"
							aria-label={t("todos.removeTag", { tag })}
							onClick={() => save({ tags: todo.tags.filter((each) => each !== tag) })}
						>
							<X size={11} aria-hidden />
						</button>
					</span>
				))}
				<input
					className="input todo-tag-input"
					aria-label={t("todos.addTag")}
					placeholder={t("todos.addTag")}
					list={list}
					value={text}
					onChange={(event) => setText(event.target.value)}
					onBlur={add}
					onKeyDown={(event) => {
						if (event.key === "Enter" || event.key === ",") {
							event.preventDefault();
							add();
						}
					}}
				/>
				<datalist id={list}>
					{known
						.filter((tag) => !todo.tags.includes(tag))
						.map((tag) => (
							<option key={tag} value={tag} />
						))}
				</datalist>
			</div>
		</div>
	);
}

// The subtasks, one level: each checks off, is renamed in place and removed; a field adds one on Enter.
function Subtasks({ todo, save }: { todo: Todo; save: (patch: TodoPatch) => void }) {
	const t = useT();
	const [text, setText] = useState("");
	const change = (subtasks: Subtask[]) => save({ subtasks });
	const add = () => {
		const title = text.trim();
		if (title === "") return;
		setText("");
		const taken = new Set(todo.subtasks.map(({ id }) => id));
		let next = todo.subtasks.length + 1;
		while (taken.has(`s${next}`)) next += 1;
		change([...todo.subtasks, { id: `s${next}`, title: title.slice(0, TODO_TITLE_LIMIT), done: false }]);
	};
	return (
		<div className="field">
			<span className="label">{t("todos.subtasks")}</span>
			<div className="col g4">
				{todo.subtasks.map((subtask) => (
					<div key={subtask.id} className="row g6 todo-subtask">
						<input
							type="checkbox"
							className="checkbox"
							aria-label={subtask.title}
							checked={subtask.done}
							onChange={(event) =>
								change(
									todo.subtasks.map((each) =>
										each.id === subtask.id ? { ...each, done: event.target.checked } : each,
									),
								)
							}
						/>
						<SubtaskTitle
							title={subtask.title}
							done={subtask.done}
							onSave={(title) =>
								change(todo.subtasks.map((each) => (each.id === subtask.id ? { ...each, title } : each)))
							}
						/>
						<button
							type="button"
							className="btn sm ghost icon"
							aria-label={t("todos.removeSubtask", { title: subtask.title })}
							onClick={() => change(todo.subtasks.filter((each) => each.id !== subtask.id))}
						>
							<X size={12} aria-hidden />
						</button>
					</div>
				))}
				<input
					className="input"
					aria-label={t("todos.addSubtask")}
					placeholder={t("todos.addSubtask")}
					maxLength={TODO_TITLE_LIMIT}
					value={text}
					onChange={(event) => setText(event.target.value)}
					onKeyDown={(event) => {
						if (event.key === "Enter") add();
					}}
				/>
			</div>
		</div>
	);
}

function SubtaskTitle({ title, done, onSave }: { title: string; done: boolean; onSave: (title: string) => void }) {
	const t = useT();
	const [text, setText] = useState(title);
	const [last, setLast] = useState(title);
	if (title !== last) {
		setLast(title);
		setText(title);
	}
	const save = () => {
		const next = text.trim();
		if (next === "") setText(title);
		else if (next !== title) onSave(next);
	};
	return (
		<input
			className={done ? "input grow todo-subtask-title done" : "input grow todo-subtask-title"}
			aria-label={t("todos.subtaskTitle")}
			maxLength={TODO_TITLE_LIMIT}
			value={text}
			onChange={(event) => setText(event.target.value)}
			onBlur={save}
			onKeyDown={(event) => {
				if (event.key === "Enter") save();
			}}
		/>
	);
}

// The sessions the todo was sent to or worked on in, the latest first; a click opens one.
function Linked({ sessions }: { sessions: SessionSummary[] }) {
	const t = useT();
	const actions = useActions();
	return (
		<div className="field">
			<span className="label">{t("todos.sessions")}</span>
			<div className="col g4">
				{sessions.map((session) => (
					<button
						key={session.id}
						type="button"
						className="btn sm ghost todo-session"
						onClick={() => actions.openSession(session.id)}
					>
						<span className="ell">{session.title ?? t("session.untitled")}</span>
					</button>
				))}
			</div>
		</div>
	);
}

// Send: the target (the session it went to last by default, else a new session in its project), and the button that
// fills the target's message box with the todo as it stands and goes there.
function Send({
	todo,
	workspaces,
	sessions,
	linked,
	currentSession,
	fail,
}: {
	todo: Todo;
	workspaces: Workspace[];
	sessions: SessionSummary[];
	linked: SessionSummary[];
	currentSession: SessionSummary | null;
	fail: (failure: unknown) => void;
}) {
	const t = useT();
	const ids = useId();
	const actions = useActions();
	const projectId = workspaces.some(({ id }) => id === todo.workspaceId) ? todo.workspaceId : null;
	const recent = sessions
		.filter((session) => session.archivedAt === null && session.workspaceId === projectId)
		.sort((a, b) => b.modified - a.modified)
		.slice(0, RECENT_SESSIONS);
	const offered = [
		...new Map([...linked, ...(currentSession ? [currentSession] : []), ...recent].map((s) => [s.id, s])).values(),
	];
	const [target, setTarget] = useState<Target>(() => {
		const last = linked[0];
		return last ? { kind: "session", sessionId: last.id } : { kind: "new", workspaceId: projectId };
	});
	const [sending, setSending] = useState(false);
	const value = target.kind === "session" ? `s:${target.sessionId}` : `n:${target.workspaceId ?? ""}`;
	const send = () => {
		if (target.kind === "new" && target.workspaceId === null) return;
		setSending(true);
		request("todos.prompt", { todoId: todo.id })
			.then((text) => {
				const key = target.kind === "session" ? target.sessionId : null;
				updateDraft(key, (draft) => ({
					text: draft.text.trim() === "" ? text : `${draft.text.trimEnd()}\n\n${text}`,
					attachments: draft.attachments.some((each) => each.kind === "todo" && each.todoId === todo.id)
						? draft.attachments
						: [...draft.attachments, todoAttachment(todo.id, titleText(todo.title))],
				}));
				if (target.kind === "session") actions.openSession(target.sessionId);
				else actions.navigate({ kind: "home", workspaceId: target.workspaceId });
			})
			.catch(fail)
			.finally(() => setSending(false));
	};
	return (
		<div className="field todo-send">
			<label className="label" htmlFor={`${ids}target`}>
				{t("todos.sendTo")}
			</label>
			<select
				id={`${ids}target`}
				className="input"
				value={value}
				onChange={(event) => {
					const [kind, id] = [event.target.value.slice(0, 1), event.target.value.slice(2)];
					setTarget(kind === "s" ? { kind: "session", sessionId: id } : { kind: "new", workspaceId: id || null });
				}}
			>
				{offered.length > 0 && (
					<optgroup label={t("todos.existingSession")}>
						{offered.map((session) => (
							<option key={session.id} value={`s:${session.id}`}>
								{session.title ?? t("session.untitled")}
								{session.id === currentSession?.id ? ` · ${t("todos.current")}` : ""}
							</option>
						))}
					</optgroup>
				)}
				<optgroup label={t("todos.newSession")}>
					{projectId === null && <option value="n:">{t("todos.pickProject")}</option>}
					{workspaces.map((workspace) => (
						<option key={workspace.id} value={`n:${workspace.id}`}>
							{t("todos.newSessionIn", { project: workspace.name })}
						</option>
					))}
				</optgroup>
			</select>
			<div className="row">
				<span className="xs faint grow">{t("todos.sendHint")}</span>
				<button
					type="button"
					className="btn sm primary"
					disabled={sending || (target.kind === "new" && target.workspaceId === null)}
					onClick={send}
				>
					{sending ? <span className="spin" aria-hidden /> : null}
					{t("todos.send")}
				</button>
			</div>
		</div>
	);
}
