// The agent's tools for the user's todos (the Todos view), an inline extension the session host adds next to the
// desktop's other tools. They have nothing to do with the CLI's `todo_write`, the agent's own task list for a run.
// `user_todo_add`, `user_todo_update` and `user_todo_list` change or read only the desktop store, so they need no
// approval; `user_todo_delete` asks the user first, whatever the approval mode. Each call that adds, changes or
// deletes a todo becomes a todo card in the transcript (transcript-cards.ts), which follows the todo as it changes.
import { defineTool, type InlineExtension } from "@diffra-ai/cli";
import { Type } from "typebox";
import {
	DateSchema,
	localDate,
	TagSchema,
	TimeSchema,
	TODO_CONTENT_LIMIT,
	TODO_PRIORITIES,
	TODO_TITLE_LIMIT,
	type Todo,
	TodoIdSchema,
	type TodoPatch,
	titleText,
	todoRef,
} from "../shared/todos.ts";
import type { NewTodo } from "./todos.ts";

export const TODO_ADD_TOOL_NAME = "user_todo_add";
export const TODO_UPDATE_TOOL_NAME = "user_todo_update";
export const TODO_LIST_TOOL_NAME = "user_todo_list";
export const TODO_DELETE_TOOL_NAME = "user_todo_delete";
/** The tools whose calls are todo cards. */
export const TODO_CARD_TOOLS: ReadonlySet<string> = new Set([
	TODO_ADD_TOOL_NAME,
	TODO_UPDATE_TOOL_NAME,
	TODO_DELETE_TOOL_NAME,
]);

/** What the tools do, for the session whose tool ran. */
export interface TodoToolsHost {
	list(): Todo[];
	get(id: string): Todo | undefined;
	add(input: NewTodo): Todo;
	update(id: string, patch: TodoPatch): Todo;
	remove(id: string): void;
	link(id: string, sessionId: string): void;
	/** The project a session belongs to, null for the default one; and the project names by id. */
	projectOf(sessionId: string): string | null;
	projects(): { id: string; name: string }[];
	/** The question before a delete, in the interface language. */
	confirmText(title: string): { title: string; message: string };
}

const Fields = {
	priority: Type.Optional(Type.Enum([...TODO_PRIORITIES], { description: "none, low, medium or high" })),
	due_date: Type.Optional(
		Type.Union([DateSchema, Type.Null()], {
			description: "Due date as YYYY-MM-DD in the user's local time; null clears it",
		}),
	),
	due_time: Type.Optional(
		Type.Union([TimeSchema, Type.Null()], {
			description: "Due time as HH:MM (24-hour), only with a due date; null clears it",
		}),
	),
	tags: Type.Optional(
		Type.Array(TagSchema, {
			maxItems: 20,
			description: "Short tags without spaces; reuse tags the user's todos already have (user_todo_list shows them)",
		}),
	),
	subtasks: Type.Optional(
		Type.Array(
			Type.Object({
				title: Type.String({ minLength: 1, maxLength: TODO_TITLE_LIMIT }),
				done: Type.Optional(Type.Boolean()),
			}),
			{ maxItems: 100, description: "Checklist items, one level; replaces the whole list" },
		),
	),
};

const ADD_GUIDELINES = [
	`When the user asks to add something to their todos ("加到待办", "add this to my todos", "remind me to …"), use ${TODO_ADD_TOOL_NAME}, never todo_write (that is your own task list for this run). Write the content from the conversation with every detail the user will need later, and a short title in the user's language.`,
	`Before adding, ask the user once with ask_user_question about what you cannot infer and that matters, usually the due date and the priority (with "none" as an option); infer tags yourself and leave the project as the session's. Skip the question when the user already gave those, or says not to ask ("不用问了", "just add it").`,
	`Change the user's todos only when the user asks. Mark a todo done (${TODO_UPDATE_TOOL_NAME} with done: true) only when the user says it is done, not when you think your work on it is finished; a message naming [todo:<id>] is about that todo.`,
];

/** The todo tools for every session. */
export function todoTools(host: TodoToolsHost): InlineExtension {
	const projectName = (id: string | null) =>
		id === null ? null : (host.projects().find((p) => p.id === id)?.name ?? null);
	const describe = (todo: Todo) => describeTodo(todo, projectName(todo.workspaceId));
	return {
		name: "desktop-todos",
		hidden: true,
		factory: (diffra) => {
			diffra.registerTool(
				defineTool({
					name: TODO_ADD_TOOL_NAME,
					label: "Add todo",
					description:
						"Add a todo to the user's own todo list in Diffra Desktop's Todos view (shown in the sidebar, kept across sessions). The todo is linked to this session and belongs to its project unless project_id says otherwise. Shows the todo as a card in the conversation.",
					promptSnippet: "Add a todo to the user's own todo list (the Todos view)",
					promptGuidelines: ADD_GUIDELINES,
					parameters: Type.Object({
						title: Type.String({
							minLength: 1,
							maxLength: TODO_TITLE_LIMIT,
							description: "A short title in the user's language, at most 60 characters",
						}),
						content: Type.String({
							minLength: 1,
							maxLength: TODO_CONTENT_LIMIT,
							description: "What is to be done, with the details, links and file names that matter",
						}),
						...Fields,
						project_id: Type.Optional(
							Type.Union([Type.String({ minLength: 1 }), Type.Null()], {
								description:
									"A project id from user_todo_list; null for no project. Leave it out for this session's project",
							}),
						),
					}),
					annotations: { readOnlyHint: true },
					async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
						const sessionId = ctx.sessionManager.getSessionId();
						const workspaceId = params.project_id === undefined ? host.projectOf(sessionId) : params.project_id;
						if (workspaceId !== null) requireProject(host, workspaceId);
						const todo = host.add({
							content: params.content,
							title: params.title,
							sessionId,
							workspaceId,
							...patchOf(params),
						});
						return {
							content: [{ type: "text", text: `Added the todo ${todoRef(todo.id)}:\n${describe(todo)}` }],
							details: { todoId: todo.id, title: titleText(todo.title) },
						};
					},
				}),
			);
			diffra.registerTool(
				defineTool({
					name: TODO_UPDATE_TOOL_NAME,
					label: "Update todo",
					description:
						"Change a todo of the user's todo list: its title, content, due date, priority, tags, subtasks or project, or mark it done or not done. Fields left out stay as they are. Shows the todo as a card in the conversation.",
					promptSnippet: "Change, complete or reopen a todo of the user's todo list",
					parameters: Type.Object({
						todo_id: TodoIdSchema,
						title: Type.Optional(Type.String({ minLength: 1, maxLength: TODO_TITLE_LIMIT })),
						content: Type.Optional(Type.String({ minLength: 1, maxLength: TODO_CONTENT_LIMIT })),
						done: Type.Optional(Type.Boolean({ description: "true marks it done, false open again" })),
						...Fields,
						project_id: Type.Optional(
							Type.Union([Type.String({ minLength: 1 }), Type.Null()], {
								description: "A project id from user_todo_list; null for no project",
							}),
						),
					}),
					annotations: { readOnlyHint: true },
					async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
						if (!host.get(params.todo_id)) throw new Error(`There is no todo ${params.todo_id}.`);
						if (typeof params.project_id === "string") requireProject(host, params.project_id);
						const todo = host.update(params.todo_id, {
							...patchOf(params),
							...(params.title !== undefined ? { title: params.title } : {}),
							...(params.content !== undefined ? { content: params.content } : {}),
							...(params.done !== undefined ? { done: params.done } : {}),
							...(params.project_id !== undefined ? { workspaceId: params.project_id } : {}),
						});
						host.link(todo.id, ctx.sessionManager.getSessionId());
						return {
							content: [{ type: "text", text: `Updated the todo ${todoRef(todo.id)}:\n${describe(todo)}` }],
							details: { todoId: todo.id, title: titleText(todo.title) },
						};
					},
				}),
			);
			diffra.registerTool(
				defineTool({
					name: TODO_LIST_TOOL_NAME,
					label: "List todos",
					description:
						"List the user's todos from Diffra Desktop's Todos view, with today's date, the projects and the tags in use. By default only open todos; filter by project, by tag or by text.",
					promptSnippet: "List the user's own todos (the Todos view)",
					parameters: Type.Object({
						include_done: Type.Optional(Type.Boolean({ description: "Also list done todos" })),
						project_id: Type.Optional(Type.String({ minLength: 1, description: "Only this project's todos" })),
						tag: Type.Optional(Type.String({ minLength: 1 })),
						query: Type.Optional(
							Type.String({ minLength: 1, description: "Text the title or content contains" }),
						),
					}),
					annotations: { readOnlyHint: true },
					async execute(_toolCallId, params) {
						const query = params.query?.toLowerCase();
						const todos = host
							.list()
							.filter((todo) => params.include_done === true || !todo.done)
							.filter((todo) => params.project_id === undefined || todo.workspaceId === params.project_id)
							.filter((todo) => params.tag === undefined || todo.tags.includes(params.tag))
							.filter(
								(todo) =>
									query === undefined ||
									`${titleText(todo.title)}\n${todo.content}`.toLowerCase().includes(query),
							);
						const tags = [...new Set(host.list().flatMap((todo) => todo.tags))];
						const projects = host.projects().map((project) => `- ${project.id}: ${project.name}`);
						const lines = [
							`Today is ${localDate(new Date())}.`,
							"",
							"Projects:",
							...(projects.length > 0 ? projects : ["(none)"]),
							"",
							`Tags in use: ${tags.length > 0 ? tags.join(", ") : "(none)"}`,
							"",
							todos.length === 0 ? "No todos match." : `Todos (${todos.length}):`,
							...todos.map((todo) => `\n${todoRef(todo.id)}\n${describe(todo)}`),
						];
						return { content: [{ type: "text", text: lines.join("\n") }], details: { count: todos.length } };
					},
				}),
			);
			diffra.registerTool(
				defineTool({
					name: TODO_DELETE_TOOL_NAME,
					label: "Delete todo",
					description:
						"Delete a todo from the user's todo list for good, after the user confirms. Only when the user asks to delete it; to finish one, mark it done with user_todo_update instead.",
					promptSnippet: "Delete a todo of the user's todo list, after the user confirms",
					parameters: Type.Object({ todo_id: TodoIdSchema }),
					// The tool asks the user itself, in every approval mode.
					annotations: { readOnlyHint: true, destructiveHint: true },
					async execute(_toolCallId, { todo_id }, signal, _onUpdate, ctx) {
						const todo = host.get(todo_id);
						if (!todo) throw new Error(`There is no todo ${todo_id}.`);
						const title = titleText(todo.title);
						const question = host.confirmText(title);
						if (!ctx.hasUI) throw new Error("Deleting a todo needs the user to confirm, and no one can here.");
						const confirmed = await ctx.ui.confirm(question.title, question.message, { signal });
						if (!confirmed) throw new Error("The user kept the todo; it was not deleted.");
						host.remove(todo_id);
						return {
							content: [{ type: "text", text: `Deleted the todo ${todoRef(todo_id)} "${title}".` }],
							details: { todoId: todo_id, title },
						};
					},
				}),
			);
		},
	};
}

function requireProject(host: TodoToolsHost, id: string): void {
	if (!host.projects().some((project) => project.id === id)) {
		throw new Error(`There is no project ${id}; user_todo_list lists the projects.`);
	}
}

type FieldParams = {
	priority?: TodoPatch["priority"];
	due_date?: string | null;
	due_time?: string | null;
	tags?: string[];
	subtasks?: { title: string; done?: boolean }[];
};

function patchOf(params: FieldParams): TodoPatch {
	return {
		...(params.priority !== undefined ? { priority: params.priority } : {}),
		...(params.due_date !== undefined ? { dueDate: params.due_date } : {}),
		...(params.due_time !== undefined ? { dueTime: params.due_time } : {}),
		...(params.tags !== undefined ? { tags: params.tags } : {}),
		...(params.subtasks !== undefined
			? {
					subtasks: params.subtasks.map((subtask, index) => ({
						id: `s${index + 1}`,
						title: subtask.title,
						done: subtask.done === true,
					})),
				}
			: {}),
	};
}

/** A todo as the model reads it. */
export function describeTodo(todo: Todo, project: string | null): string {
	const lines = [
		`Title: ${titleText(todo.title)}`,
		`Status: ${todo.done ? "done" : "open"}`,
		todo.dueDate !== null ? `Due: ${todo.dueDate}${todo.dueTime !== null ? ` ${todo.dueTime}` : ""}` : null,
		todo.priority !== "none" ? `Priority: ${todo.priority}` : null,
		todo.tags.length > 0 ? `Tags: ${todo.tags.join(", ")}` : null,
		`Project: ${project ?? "(none)"}`,
		...todo.subtasks.map((subtask) => `- [${subtask.done ? "x" : " "}] ${subtask.title}`),
		todo.content.trim() !== titleText(todo.title).trim() ? `Content:\n${todo.content.trim()}` : null,
	];
	return lines.filter((line) => line !== null).join("\n");
}
