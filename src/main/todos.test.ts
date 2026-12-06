import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DesktopStore } from "./store.ts";
import { Todos } from "./todos.ts";

let dir: string;
let file: string;
let store: DesktopStore;
let changes: number;

beforeEach(() => {
	dir = realpathSync(mkdtempSync(join(tmpdir(), "diffra-todos-")));
	file = join(dir, "desktop-state.json");
	store = DesktopStore.open(file);
	changes = 0;
});

afterEach(() => {
	rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

type Writer = (content: string, signal: AbortSignal) => Promise<string>;

function todos(writeTitle: Writer = async () => "Written title"): Todos {
	let at = 1000;
	return new Todos({
		store,
		writeTitle,
		onChange: () => {
			changes += 1;
		},
		now: () => {
			at += 1;
			return at;
		},
	});
}

// A writer that answers when the test says so.
function heldWriter(): {
	writer: Writer;
	calls: string[];
	answer: (title: string) => void;
	fail: (error: string) => void;
} {
	const calls: string[] = [];
	let settle: { resolve: (title: string) => void; reject: (error: Error) => void } | undefined;
	return {
		calls,
		writer: (content) => {
			calls.push(content);
			return new Promise((resolve, reject) => {
				settle = { resolve, reject };
			});
		},
		answer: (title) => settle?.resolve(title),
		fail: (error) => settle?.reject(new Error(error)),
	};
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("Todos", () => {
	it("adds a todo with defaults, stores it and titles it in the background", async () => {
		const held = heldWriter();
		const list = todos(held.writer);
		const todo = list.add({ content: "Fix the login page\nIt breaks on Safari", workspaceId: "w1" });
		expect(todo.id).toMatch(/^[a-z0-9]{6}$/);
		expect(todo).toMatchObject({
			title: { kind: "pending", draft: "Fix the login page" },
			done: false,
			priority: "none",
			dueDate: null,
			tags: [],
			subtasks: [],
			workspaceId: "w1",
			sessions: [],
		});
		expect(held.calls).toEqual(["Fix the login page\nIt breaks on Safari"]);
		held.answer("Fix Safari login");
		await tick();
		expect(list.get(todo.id)?.title).toEqual({ kind: "ready", text: "Fix Safari login" });
		expect(DesktopStore.open(file).state.todos?.[0]?.title).toBe("Fix Safari login");
		expect(changes).toBeGreaterThanOrEqual(2);
	});

	it("keeps a given title and asks no model", () => {
		const held = heldWriter();
		const todo = todos(held.writer).add({ content: "x", title: "Given", sessionId: "s1" });
		expect(todo.title).toEqual({ kind: "ready", text: "Given" });
		expect(todo.sessions).toEqual(["s1"]);
		expect(held.calls).toEqual([]);
	});

	it("marks a failed title and writes it again on retry", async () => {
		const held = heldWriter();
		const list = todos(held.writer);
		const { id } = list.add({ content: "Note" });
		held.fail("no model");
		await tick();
		expect(list.get(id)?.title).toEqual({ kind: "failed", draft: "Note", error: "no model" });
		list.retryTitle(id);
		expect(list.get(id)?.title.kind).toBe("pending");
		held.answer("Retried");
		await tick();
		expect(list.get(id)?.title).toEqual({ kind: "ready", text: "Retried" });
	});

	it("a title the user sets wins over the one the model still writes", async () => {
		const held = heldWriter();
		const list = todos(held.writer);
		const { id } = list.add({ content: "Note" });
		list.update(id, { title: "Mine" });
		held.answer("Model's");
		await tick();
		expect(list.get(id)?.title).toEqual({ kind: "ready", text: "Mine" });
	});

	it("new content of an untitled todo writes the title again", () => {
		const held = heldWriter();
		const list = todos(held.writer);
		const { id } = list.add({ content: "First" });
		list.update(id, { content: "Second" });
		expect(held.calls).toEqual(["First", "Second"]);
	});

	it("updates done, due date and time, and drops a time without a date", () => {
		const list = todos();
		const { id } = list.add({ content: "x", title: "t" });
		const done = list.update(id, { done: true, dueDate: "2026-12-10", dueTime: "09:30", tags: ["a", "a", "b"] });
		expect(done).toMatchObject({ done: true, dueDate: "2026-12-10", dueTime: "09:30", tags: ["a", "b"] });
		expect(done.doneAt).not.toBeNull();
		const open = list.update(id, { done: false, dueDate: null });
		expect(open).toMatchObject({ done: false, doneAt: null, dueDate: null, dueTime: null });
	});

	it("links sessions with the latest last, and removes todos", () => {
		const list = todos();
		const { id } = list.add({ content: "x", title: "t" });
		list.link(id, "s1");
		list.link(id, "s2");
		list.link(id, "s1");
		expect(list.get(id)?.sessions).toEqual(["s2", "s1"]);
		list.remove(id);
		expect(list.view().todos).toEqual([]);
		expect(() => list.update(id, { done: true })).toThrow(/no todo/);
		// Linking a todo that is gone is a no-op: a message may name a deleted todo.
		expect(() => list.link(id, "s3")).not.toThrow();
	});

	it("titles a todo left untitled when the app quit", async () => {
		todos(() => new Promise(() => {})).add({ content: "Left over" });
		const reopened = new Todos({
			store: DesktopStore.open(file),
			writeTitle: async () => "After restart",
			onChange: () => {},
		});
		await tick();
		expect(reopened.view().todos[0]?.title).toEqual({ kind: "ready", text: "After restart" });
	});
});
