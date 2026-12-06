// The agent's questions and plans as transcript cards: an `ask_user_question` call becomes the record of the
// questions and the answers, an `exit_plan_mode` call the plan card with its approval, a `show_visual` call the
// visual's card (its page is served by main, visuals.ts). All are read from the call's arguments and its result's
// details, whether the call streams in or the session file is opened. A call that adds, changes or deletes one of the
// user's todos is the todo's card, which shows the todo as it is now (the renderer follows the todos stream).
import { ASK_USER_QUESTION_TOOL_NAME } from "@diffra-ai/cli";
import { type Static, Type } from "typebox";
import { Compile } from "typebox/compile";
import { APPROVAL_MODES, type Question } from "../shared/decisions.ts";
import type { TranscriptItem } from "../shared/session.ts";
import { TODO_ID_PATTERN } from "../shared/todos.ts";
import { VISUAL_HTML_LIMIT } from "../shared/visual.ts";
import { TODO_ADD_TOOL_NAME, TODO_DELETE_TOOL_NAME, TODO_UPDATE_TOOL_NAME } from "./todo-tools.ts";

export type CardItem = Extract<TranscriptItem, { kind: "questions" | "plan" | "visual" | "todo" }>;

const EXIT_PLAN_MODE_TOOL_NAME = "exit_plan_mode";
/** Diffra Desktop's tool that shows an HTML page the agent wrote as a card in the conversation. */
export const SHOW_VISUAL_TOOL_NAME = "show_visual";

/** The tool whose call a card shows, for the tool row that replaces a card whose call failed. */
export function cardTool(card: CardItem): string {
	switch (card.kind) {
		case "questions":
			return ASK_USER_QUESTION_TOOL_NAME;
		case "plan":
			return EXIT_PLAN_MODE_TOOL_NAME;
		case "visual":
			return SHOW_VISUAL_TOOL_NAME;
		case "todo":
			return card.action === "add"
				? TODO_ADD_TOOL_NAME
				: card.action === "update"
					? TODO_UPDATE_TOOL_NAME
					: TODO_DELETE_TOOL_NAME;
	}
}

/** The page of a `show_visual` call, or undefined for any other call or arguments that do not fit. */
export function visualOf(toolName: string, args: unknown): { title: string; html: string } | undefined {
	return toolName === SHOW_VISUAL_TOOL_NAME && visualArgs.Check(args) ? args : undefined;
}

/** The card a tool call starts as, or undefined for a tool shown as a row. */
export function startCard(id: string, toolName: string, args: unknown): CardItem | undefined {
	if (toolName === ASK_USER_QUESTION_TOOL_NAME && questionsArgs.Check(args)) {
		return { kind: "questions", id, questions: args.questions.map(toQuestion), status: { kind: "waiting" } };
	}
	if (toolName === EXIT_PLAN_MODE_TOOL_NAME && planArgs.Check(args)) {
		return { kind: "plan", id, plan: args.plan, status: { kind: "waiting" }, file: null };
	}
	if (toolName === TODO_ADD_TOOL_NAME) {
		const title = todoAddArgs.Check(args) ? args.title : "";
		return { kind: "todo", id, action: "add", todoId: null, title, status: "running" };
	}
	if ((toolName === TODO_UPDATE_TOOL_NAME || toolName === TODO_DELETE_TOOL_NAME) && todoIdArgs.Check(args)) {
		const action = toolName === TODO_UPDATE_TOOL_NAME ? "update" : "delete";
		return { kind: "todo", id, action, todoId: args.todo_id, title: "", status: "running" };
	}
	const visual = visualOf(toolName, args);
	return visual && { kind: "visual", id, title: visual.title };
}

/**
 * The card once its call returned `details`, or undefined when they do not say how it ended. `timedOut` is the
 * countdown's seconds when questions were answered with their recommended options because nobody answered.
 */
export function endCard(card: CardItem, details: unknown, timedOut: number | null): CardItem | undefined {
	if (card.kind === "visual") return visualDetails.Check(details) ? card : undefined;
	if (card.kind === "todo") {
		return todoDetails.Check(details)
			? { ...card, todoId: details.todoId, title: details.title, status: "done" }
			: undefined;
	}
	if (card.kind === "questions") {
		if (!questionsDetails.Check(details)) return undefined;
		if (!details.answered) return { ...card, status: { kind: "dismissed" } };
		return details.answers
			? { ...card, status: { kind: "answered", answers: details.answers, timedOut } }
			: undefined;
	}
	if (!planDetails.Check(details)) return undefined;
	return {
		...card,
		status: details.approved ? { kind: "approved", mode: details.mode, goal: details.goal } : { kind: "kept" },
	};
}

// Trust boundary: tool arguments come from the model, and details from the tool, typed `any` by the SDK.
const QuestionShape = Type.Object({
	question: Type.String(),
	header: Type.String(),
	options: Type.Array(Type.Object({ label: Type.String(), description: Type.Optional(Type.String()) })),
	multiSelect: Type.Optional(Type.Boolean()),
	recommended: Type.Optional(Type.Integer({ minimum: 0 })),
});
const questionsArgs = Compile(Type.Object({ questions: Type.Array(QuestionShape) }));
const questionsDetails = Compile(
	Type.Object({
		answered: Type.Boolean(),
		answers: Type.Optional(
			Type.Array(
				Type.Union([
					Type.Object({ kind: Type.Literal("options"), labels: Type.Array(Type.String()) }),
					Type.Object({ kind: Type.Literal("text"), text: Type.String() }),
					Type.Object({ kind: Type.Literal("no-preference") }),
				]),
			),
		),
	}),
);
const planArgs = Compile(Type.Object({ plan: Type.String() }));
const planDetails = Compile(
	Type.Union([
		Type.Object({ approved: Type.Literal(true), mode: Type.Enum([...APPROVAL_MODES]), goal: Type.Boolean() }),
		Type.Object({ approved: Type.Literal(false) }),
	]),
);

const visualArgs = Compile(
	Type.Object({ title: Type.String(), html: Type.String({ minLength: 1, maxLength: VISUAL_HTML_LIMIT }) }),
);
const todoAddArgs = Compile(Type.Object({ title: Type.String() }));
const todoIdArgs = Compile(Type.Object({ todo_id: Type.String({ pattern: TODO_ID_PATTERN }) }));
const todoDetails = Compile(Type.Object({ todoId: Type.String({ pattern: TODO_ID_PATTERN }), title: Type.String() }));
const visualDetails = Compile(Type.Object({ shown: Type.Literal(true) }));

// As the tool reads its arguments: a recommendation past the last option is dropped.
function toQuestion(question: Static<typeof QuestionShape>): Question {
	return {
		question: question.question,
		header: question.header,
		options: question.options.map((option) => ({ label: option.label, description: option.description ?? null })),
		multiSelect: question.multiSelect === true,
		recommended:
			question.recommended !== undefined && question.recommended < question.options.length
				? question.recommended
				: null,
	};
}
