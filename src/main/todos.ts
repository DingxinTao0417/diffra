// The user's todos in the desktop store (design: Todos view): the Todos view and the agent's todo tools change
// them here, and every window gets the list through the `todos` stream. A todo added without a title gets one
// from the model in the background; until it arrives, or after it failed, the start of the content stands in.
import { randomInt } from "node:crypto";
import { draftTitle, type Todo, type TodoPatch, type TodosView } from "../shared/todos.ts";
import type { DesktopStore, StoredTodo } from "./store.ts";

export interface TodosOptions {
	store: DesktopStore;
	/** Writes a title for what the user wrote; rejects when no model can. */
	writeTitle: (content: string, signal: AbortSignal) => Promise<string>;
	/** The todos changed. */
	onChange: () => void;
	now?: () => number;
}

/** A todo to add: the content, and whatever else is known. */
export type NewTodo = { content: string; title?: string; sessionId?: string } & Omit<
	TodoPatch,
	"content" | "title" | "done"
>;

const ID_ALPHABET = "abcdefghijklmnopqrstuvwxyz0123456789";

type TitleJob = { kind: "pending"; abort: AbortController } | { kind: "failed"; error: string };

/** The todos. */
export class Todos {
	private readonly options: TodosOptions;
	private readonly now: () => number;
	// Titles the model writes or could not write, by todo id; a todo with a stored title has none.
	private readonly titles = new Map<string, TitleJob>();

	constructor(options: TodosOptions) {
		this.options = options;
		this.now = options.now ?? Date.now;
		// Todos whose title the model had not written when the app quit get one now.
		for (const todo of this.stored()) if (todo.title === undefined) this.writeTitle(todo.id, todo.content);
	}

	view(): TodosView {
		return { todos: this.stored().map((todo) => this.toTodo(todo)) };
	}

	get(id: string): Todo | undefined {
		const todo = this.stored().find((candidate) => candidate.id === id);
		return todo && this.toTodo(todo);
	}

	/** Adds a todo and returns it; without a title, the model writes one. */
	add(input: NewTodo): Todo {
		const id = this.newId();
		const at = this.now();
		const { content, title, sessionId, ...fields } = input;
		const todo = this.apply(
			{
				id,
				content,
				priority: "none",
				tags: [],
				subtasks: [],
				sessions: sessionId !== undefined ? [sessionId] : [],
				createdAt: at,
				updatedAt: at,
				...(title !== undefined ? { title } : {}),
			},
			fields,
		);
		this.save((todos) => [...todos, todo]);
		if (title === undefined) this.writeTitle(id, content);
		return this.toTodo(todo);
	}

	/** Changes a todo; rejects for one that is gone. */
	update(id: string, patch: TodoPatch): Todo {
		const current = this.require(id);
		const next = this.apply({ ...current, updatedAt: this.now() }, patch);
		if (patch.title !== undefined) this.cancelTitle(id);
		this.save((todos) => todos.map((todo) => (todo.id === id ? next : todo)));
		// Changed content of a todo whose title the model still writes or could not write: write it from the new one.
		if (patch.content !== undefined && next.title === undefined) this.writeTitle(id, next.content);
		return this.toTodo(next);
	}

	remove(id: string): void {
		this.require(id);
		this.cancelTitle(id);
		this.save((todos) => todos.filter((todo) => todo.id !== id));
	}

	/** Records that the todo was sent to or worked on in a session; the last one is where it goes next. */
	link(id: string, sessionId: string): void {
		const current = this.stored().find((todo) => todo.id === id);
		if (!current || current.sessions.at(-1) === sessionId) return;
		const sessions = [...current.sessions.filter((session) => session !== sessionId), sessionId];
		this.save((todos) => todos.map((todo) => (todo.id === id ? { ...todo, sessions } : todo)));
	}

	/** Asks the model for the title again after it failed. */
	retryTitle(id: string): void {
		const todo = this.require(id);
		if (todo.title === undefined) this.writeTitle(id, todo.content);
	}

	dispose(): void {
		for (const job of this.titles.values()) if (job.kind === "pending") job.abort.abort();
		this.titles.clear();
	}

	private apply(todo: StoredTodo, patch: TodoPatch): StoredTodo {
		const next: StoredTodo = { ...todo };
		if (patch.title !== undefined) next.title = patch.title.trim();
		if (patch.content !== undefined) next.content = patch.content;
		if (patch.priority !== undefined) next.priority = patch.priority;
		if (patch.tags !== undefined) next.tags = [...new Set(patch.tags)];
		if (patch.subtasks !== undefined) next.subtasks = patch.subtasks;
		if (patch.done !== undefined) {
			if (!patch.done) delete next.doneAt;
			else if (next.doneAt === undefined) next.doneAt = this.now();
		}
		if (patch.dueDate !== undefined) {
			if (patch.dueDate === null) delete next.dueDate;
			else next.dueDate = patch.dueDate;
		}
		if (patch.dueTime !== undefined) {
			if (patch.dueTime === null) delete next.dueTime;
			else next.dueTime = patch.dueTime;
		}
		// A time belongs to a date.
		if (next.dueDate === undefined) delete next.dueTime;
		if (patch.workspaceId !== undefined) {
			if (patch.workspaceId === null) delete next.workspaceId;
			else next.workspaceId = patch.workspaceId;
		}
		return next;
	}

	private writeTitle(id: string, content: string): void {
		this.cancelTitle(id);
		const abort = new AbortController();
		this.titles.set(id, { kind: "pending", abort });
		this.options
			.writeTitle(content, abort.signal)
			.then((title) => {
				if (this.titles.get(id)?.kind !== "pending" || abort.signal.aborted) return;
				this.titles.delete(id);
				this.save((todos) =>
					todos.map((todo) => (todo.id === id && todo.title === undefined ? { ...todo, title } : todo)),
				);
			})
			.catch((error: unknown) => {
				if (abort.signal.aborted) return;
				this.titles.set(id, { kind: "failed", error: error instanceof Error ? error.message : String(error) });
				this.options.onChange();
			});
	}

	private cancelTitle(id: string): void {
		const job = this.titles.get(id);
		if (job?.kind === "pending") job.abort.abort();
		this.titles.delete(id);
	}

	private toTodo(stored: StoredTodo): Todo {
		const job = this.titles.get(stored.id);
		const draft = draftTitle(stored.content);
		return {
			id: stored.id,
			title:
				stored.title !== undefined
					? { kind: "ready", text: stored.title }
					: job?.kind === "failed"
						? { kind: "failed", draft, error: job.error }
						: { kind: "pending", draft },
			content: stored.content,
			done: stored.doneAt !== undefined,
			doneAt: stored.doneAt ?? null,
			priority: stored.priority,
			dueDate: stored.dueDate ?? null,
			dueTime: stored.dueTime ?? null,
			tags: stored.tags,
			subtasks: stored.subtasks,
			workspaceId: stored.workspaceId ?? null,
			sessions: stored.sessions,
			createdAt: stored.createdAt,
			updatedAt: stored.updatedAt,
		};
	}

	private require(id: string): StoredTodo {
		const todo = this.stored().find((candidate) => candidate.id === id);
		if (!todo) throw new Error(`There is no todo ${id}.`);
		return todo;
	}

	private newId(): string {
		const taken = new Set(this.stored().map((todo) => todo.id));
		for (;;) {
			const id = Array.from({ length: 6 }, () => ID_ALPHABET[randomInt(ID_ALPHABET.length)]).join("");
			if (!taken.has(id)) return id;
		}
	}

	private stored(): StoredTodo[] {
		return this.options.store.state.todos ?? [];
	}

	private save(change: (todos: StoredTodo[]) => StoredTodo[]): void {
		this.options.store.update((state) => ({ ...state, todos: change(state.todos ?? []) }));
		this.options.onChange();
	}
}
