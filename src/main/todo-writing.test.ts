import { type Context, fauxAssistantMessage, fauxProvider } from "@diffra-ai/ai";
import { describe, expect, it } from "vitest";
import type { Todo } from "../shared/todos.ts";
import type { ModelCompletion } from "./commit-message.ts";
import { draftTodoPrompt, draftTodoTitle, TODO_PROMPT_PROMPT, TODO_TITLE_PROMPT, todoMessage } from "./todo-writing.ts";

const model = fauxProvider().getModel();

function runtime(reply: ReturnType<typeof fauxAssistantMessage>): { models: ModelCompletion; asked: Context[] } {
	const asked: Context[] = [];
	return {
		asked,
		models: {
			complete: async (_model, context) => {
				asked.push(context);
				return reply;
			},
		},
	};
}

const todo: Todo = {
	id: "abc123",
	title: { kind: "ready", text: "Fix the login page" },
	content: "It breaks on Safari 17.",
	done: false,
	doneAt: null,
	priority: "high",
	dueDate: "2026-12-10",
	dueTime: "09:30",
	tags: ["web"],
	subtasks: [
		{ id: "s1", title: "Reproduce", done: true },
		{ id: "s2", title: "Write a test", done: false },
	],
	workspaceId: "w1",
	sessions: [],
	createdAt: 0,
	updatedAt: 0,
};

describe("draftTodoTitle", () => {
	it("asks with the note and keeps the first line without quotes or a final period", async () => {
		const { models, asked } = runtime(fauxAssistantMessage("“Fix Safari login”。\nmore"));
		expect(await draftTodoTitle(models, model, "Safari login is broken")).toBe("Fix Safari login");
		expect(asked[0]?.systemPrompt).toBe(TODO_TITLE_PROMPT);
		expect(JSON.stringify(asked[0]?.messages)).toContain("Safari login is broken");
	});

	it("rejects when the model writes nothing or fails", async () => {
		await expect(draftTodoTitle(runtime(fauxAssistantMessage(" ")).models, model, "x")).rejects.toThrow();
		const failing = fauxAssistantMessage("", { stopReason: "error", errorMessage: "529 overloaded" });
		await expect(draftTodoTitle(runtime(failing).models, model, "x")).rejects.toThrow("529 overloaded");
	});
});

describe("todo messages", () => {
	it("writes the todo with its open subtasks, facts and reference", () => {
		expect(todoMessage(todo, { project: "web-app" })).toBe(
			[
				"Fix the login page",
				"",
				"It breaks on Safari 17.",
				"",
				"- [ ] Write a test",
				"",
				"Due: 2026-12-10 09:30",
				"Tags: web",
				"Project: web-app",
			].join("\n"),
		);
	});

	it("has the model rewrite the notes with the title and project", async () => {
		const { models, asked } = runtime(fauxAssistantMessage("Please fix Safari login."));
		const context = { title: "Fix the login page", project: "web-app" };
		expect(await draftTodoPrompt(models, model, "safari broken", context)).toBe("Please fix Safari login.");
		expect(asked[0]?.systemPrompt).toBe(TODO_PROMPT_PROMPT);
		const sent = JSON.stringify(asked[0]?.messages);
		for (const part of ["safari broken", "Fix the login page", "web-app"]) expect(sent).toContain(part);
	});
});
