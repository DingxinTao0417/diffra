// The extension UI context desktop sessions bind (mode "desktop"). Requests that wait for the user (approvals,
// the agent's questions, plan approvals, selects, confirms, inputs and editors) become decisions in the
// session's decision area; this file maps each SDK request to what windows show, and each window's answer
// back to what the SDK expects, refusing answers that do not fit the request. Statuses and widgets of text
// lines go to the overview card; terminal-only UI (custom components, component widgets, header, footer, editor
// components, terminal input) is ignored, as in RPC mode, and reported for Settings › Extensions' issues. How the user
// answered an approval, and questions nobody answered in time, are reported for the conversation's record.
import {
	type ApprovalRequest,
	type ExtensionUIContext,
	type PlanApprovalAnswer,
	type PlanApprovalRequest,
	type QuestionsRequest,
	type ApprovalAnswer as SdkApprovalAnswer,
	type QuestionAnswer as SdkQuestionAnswer,
	type ToolCallApproval,
	theme,
} from "@diffra-ai/cli";
import type {
	Approval,
	ApprovalCause,
	ApprovalRemember,
	ApprovalSubject,
	Question,
	QuestionAnswer,
} from "../shared/decisions.ts";
import { parseUnifiedDiff } from "../shared/diff.ts";
import type { DesktopUnsupported } from "../shared/extensions.ts";
import type { NoticeLevel } from "../shared/session.ts";
import { approvalRecord, type DecisionData } from "./decision-records.ts";
import type { DecisionSpec, GivenAnswer } from "./decisions.ts";
import { TERMINAL_RUN_TOOL_NAME } from "./desktop-tools.ts";

/** Where the bridge sends what extensions ask for. */
export interface UIBridgeTarget {
	/** Opens a decision and waits for its answer. */
	ask<T>(spec: DecisionSpec<T>, options: { signal?: AbortSignal; timeout?: number } | undefined): Promise<T>;
	notify(message: string, level: NoticeLevel): void;
	/** Whether the session's project is trusted: approving a plan into Full access needs it. */
	trusted(): boolean;
	/** An extension set (or, with undefined, removed) its status line, for the overview card. */
	status(key: string, text: string | undefined): void;
	/** An extension set (or, with undefined, removed) its widget's lines, for the overview card. */
	widget(key: string, lines: readonly string[] | undefined): void;
	/** An extension asked for terminal-only UI; `key` names a component widget. */
	unsupported(what: DesktopUnsupported, key: string | null): void;
	/** The user answered an approval (or it closed by itself), or nobody answered questions before their countdown ended. */
	decided(record: DecisionData): void;
}

/** Returns the UI context for one hosted session. */
export function createDesktopUIContext(target: UIBridgeTarget): ExtensionUIContext {
	return {
		select: (title, options, opts) =>
			target.ask(
				{
					request: { kind: "select", title, options },
					dismissed: undefined,
					settle: (answer) => {
						if (answer.kind !== "select" || !options.includes(answer.value)) throw misfit(answer);
						return answer.value;
					},
				},
				opts,
			),
		confirm: (title, message, opts) =>
			target.ask(
				{
					request: { kind: "confirm", title, message },
					dismissed: false,
					settle: (answer) => {
						if (answer.kind !== "confirm") throw misfit(answer);
						return answer.confirmed;
					},
				},
				opts,
			),
		input: (title, placeholder, opts) =>
			target.ask(
				{ request: { kind: "input", title, placeholder: placeholder ?? null }, dismissed: undefined, settle: text },
				opts,
			),
		editor: (title, prefill) =>
			target.ask(
				{ request: { kind: "editor", title, text: prefill ?? "" }, dismissed: undefined, settle: text },
				undefined,
			),
		approve: (request, opts) => target.ask(approvalSpec(request, target), opts),
		askQuestions: (request, opts) => target.ask(questionsSpec(request, target), opts),
		approvePlan: (request, opts) => target.ask(planSpec(request, target.trusted()), opts),
		notify: (message, type) => target.notify(message, type ?? "info"),
		onTerminalInput: () => {
			target.unsupported("terminal-input", null);
			return () => {};
		},
		setStatus: (key, text) => target.status(key, text),
		setWorkingMessage: () => {},
		setWorkingVisible: () => {},
		setWorkingIndicator: () => {},
		setHiddenThinkingLabel: () => {},
		// Lines show in the overview card; component widgets are terminal-only, as in RPC mode.
		setWidget: (key: string, content: readonly string[] | ((...args: never[]) => unknown) | undefined) => {
			if (typeof content !== "function") target.widget(key, content);
			else target.unsupported("widget", key);
		},
		setFooter: (factory) => {
			if (factory) target.unsupported("footer", null);
		},
		setHeader: (factory) => {
			if (factory) target.unsupported("header", null);
		},
		setTitle: () => {},
		// Documented for desktop mode: custom() resolves to undefined, as in RPC mode.
		custom: async () => {
			target.unsupported("custom", null);
			return undefined as never;
		},
		pasteToEditor: () => {},
		setEditorText: () => {},
		getEditorText: () => "",
		addAutocompleteProvider: () => {},
		setEditorComponent: (factory) => {
			if (factory) target.unsupported("editor", null);
		},
		getEditorComponent: () => undefined,
		// Extensions color status and widget text with the terminal theme; the overview card shows it plain.
		get theme() {
			return theme;
		},
		getAllThemes: () => [],
		getTheme: () => undefined,
		setTheme: () => ({ success: false, error: "Diffra Desktop does not use terminal themes." }),
		getToolsExpanded: () => false,
		setToolsExpanded: () => {},
	};
}

function text(answer: GivenAnswer): string {
	if (answer.kind !== "text") throw misfit(answer);
	return answer.value;
}

function misfit(answer: GivenAnswer): Error {
	return new Error(`This answer (${answer.kind}) does not fit the decision.`);
}

function approvalSpec(request: ApprovalRequest, target: UIBridgeTarget): DecisionSpec<SdkApprovalAnswer | undefined> {
	const approval = toApproval(request);
	const always = approval.kind === "tool-call" && approval.remember !== null;
	return {
		request: { kind: "approval", approval },
		dismissed: undefined,
		settle: (answer) => {
			if (answer.kind !== "approval" || (answer.answer.kind === "always" && !always)) throw misfit(answer);
			if (answer.answer.kind !== "deny") return answer.answer;
			const feedback = answer.answer.feedback?.trim();
			return feedback ? { kind: "deny", feedback } : { kind: "deny" };
		},
		explain: request.kind === "tool-call" ? (options) => request.explain(options) : undefined,
		// A stopped run or a session that went away decided nothing.
		ended: (end) => {
			if (end.kind === "dropped") return;
			const record = approvalRecord(
				approval,
				end.kind === "answered" ? end.answer : null,
				end.kind === "timed-out" ? end.seconds : 0,
			);
			target.decided(
				request.kind === "tool-call"
					? { kind: "approval", callId: request.toolCallId, record }
					: { kind: "sandbox", record },
			);
		},
	};
}

function toApproval(request: ApprovalRequest): Approval {
	if (request.kind === "sandbox") return { kind: "sandbox", action: request.action };
	return {
		kind: "tool-call",
		toolName: request.toolName,
		subject: toSubject(request),
		cause: toCause(request.cause),
		// Until the approval extension knows terminal_run runs commands (C28), "always" would allow every later
		// command for the rest of the session, not the programs of this one: it is not offered.
		remember: request.toolName === TERMINAL_RUN_TOOL_NAME ? null : toRemember(request.remember),
	};
}

// A tool's arguments as an approval shows them; the start says what the call does.
const INPUT_LIMIT = 2000;

function toSubject(request: ToolCallApproval): ApprovalSubject {
	const subject = request.subject;
	switch (subject.kind) {
		case "command":
			return subject;
		case "edit":
			return { kind: "edit", path: subject.path, diff: subject.diff ? parseUnifiedDiff(subject.diff) : null };
		case "tool": {
			const input = JSON.stringify(request.input, null, 2) ?? "";
			return { kind: "tool", input: input.length > INPUT_LIMIT ? `${input.slice(0, INPUT_LIMIT)}…` : input };
		}
	}
}

function toCause(cause: ToolCallApproval["cause"]): ApprovalCause {
	switch (cause.kind) {
		case "mode":
			return { kind: "mode" };
		case "hook":
			return { kind: "hook", reason: cause.reason ?? null };
		default:
			return cause;
	}
}

// "Always" for a command whose programs could not be named would remember nothing, so it is not offered.
function toRemember(remember: ToolCallApproval["remember"]): ApprovalRemember | null {
	if (!remember || (remember.kind === "shell" && remember.roots.length === 0)) return null;
	return remember;
}

function questionsSpec(
	request: QuestionsRequest,
	target: UIBridgeTarget,
): DecisionSpec<SdkQuestionAnswer[] | undefined> {
	const questions = request.questions.map(
		(question): Question => ({
			question: question.question,
			header: question.header,
			options: question.options.map((option) => ({ label: option.label, description: option.description ?? null })),
			multiSelect: question.multiSelect,
			recommended: question.recommended ?? null,
		}),
	);
	return {
		request: { kind: "questions", questions },
		dismissed: undefined,
		settle: (answer) => {
			if (answer.kind === "recommended") {
				const recommended = recommendedAnswers(questions);
				if (!recommended) throw misfit(answer);
				return recommended;
			}
			if (answer.kind !== "questions" || answer.answers.length !== questions.length) throw misfit(answer);
			return answer.answers.map((given, index): SdkQuestionAnswer => {
				if (given.kind === "no-preference") return given;
				if (given.kind === "text") {
					const own = given.text.trim();
					if (own === "") throw misfit(answer);
					return { kind: "text", text: own };
				}
				const question = questions[index];
				const offered = new Set(question?.options.map((option) => option.label));
				const once = new Set(given.labels).size === given.labels.length;
				const count = question?.multiSelect || given.labels.length === 1;
				if (!once || !count || given.labels.some((label) => !offered.has(label))) throw misfit(answer);
				return given;
			});
		},
		ended: (end) => {
			if (end.kind === "answered" && end.answer.kind === "recommended") {
				target.decided({ kind: "questions", callId: request.toolCallId, seconds: end.answer.seconds });
			}
		},
	};
}

/** Each question answered with the option the agent recommends; undefined when one has none. */
export function recommendedAnswers(questions: Question[]): QuestionAnswer[] | undefined {
	const answers: QuestionAnswer[] = [];
	for (const question of questions) {
		const option = question.recommended === null ? undefined : question.options[question.recommended];
		if (!option) return undefined;
		answers.push({ kind: "options", labels: [option.label] });
	}
	return answers;
}

function planSpec(request: PlanApprovalRequest, trusted: boolean): DecisionSpec<PlanApprovalAnswer | undefined> {
	return {
		request: {
			kind: "plan",
			toolCallId: request.toolCallId,
			plan: request.plan,
			planFile: request.planFile ?? null,
			previousMode: request.previousMode,
			canRunAsGoal: request.canRunAsGoal,
		},
		dismissed: undefined,
		settle: (answer) => {
			if (answer.kind !== "plan") throw misfit(answer);
			const choice = answer.answer;
			if (choice.kind === "keep-planning") {
				return { kind: "keep-planning", feedback: choice.feedback?.trim() || undefined };
			}
			// The plan runs in the mode before plan mode, in Ask or Auto-approve, or in Full access when trusted.
			const allowed =
				choice.mode === request.previousMode ||
				choice.mode === "default" ||
				choice.mode === "auto" ||
				(choice.mode === "yolo" && trusted);
			if (!allowed || choice.mode === "plan" || (choice.goal && !request.canRunAsGoal)) throw misfit(answer);
			// The model and thinking level stay the session's: the panel switches the session's model itself.
			return { kind: "approve", mode: choice.mode, goal: choice.goal, model: undefined, thinkingLevel: undefined };
		},
	};
}
