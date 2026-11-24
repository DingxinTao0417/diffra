import type { ToolCallApproval } from "@diffra-ai/cli";
import { describe, expect, it, vi } from "vitest";
import type { Decision } from "../shared/decisions.ts";
import type { DecisionAnswer } from "../shared/ipc.ts";
import type { DecisionData } from "./decision-records.ts";
import { DecisionQueue } from "./decisions.ts";
import { createDesktopUIContext } from "./ui-bridge.ts";

function bridge(trusted = true) {
	const decisions = new DecisionQueue(() => {});
	const notices: string[] = [];
	const shown: string[] = [];
	const decided: DecisionData[] = [];
	const ui = createDesktopUIContext({
		ask: (spec, options) => decisions.ask(spec, options),
		notify: (message, level) => notices.push(`${level}: ${message}`),
		trusted: () => trusted,
		status: (key, text) => shown.push(`status ${key}: ${text ?? "-"}`),
		widget: (key, lines) => shown.push(`widget ${key}: ${lines?.join("|") ?? "-"}`),
		unsupported: (what, key) => shown.push(`unsupported ${what}${key ? ` ${key}` : ""}`),
		decided: (record) => decided.push(record),
	});
	const open = (): Decision => {
		const decision = decisions.list()[0];
		if (!decision) throw new Error("No open decision.");
		return decision;
	};
	const answer = (given: DecisionAnswer) => decisions.answer(open().id, given);
	return { ui, decisions, notices, shown, decided, open, answer };
}

function toolCall(fields: Partial<ToolCallApproval>): ToolCallApproval {
	return {
		kind: "tool-call",
		title: "Allow bash?",
		toolName: "bash",
		toolCallId: "call-1",
		input: { command: "npm test && git status" },
		subject: { kind: "command", command: "npm test && git status" },
		cause: { kind: "mode", mode: "default" },
		remember: { kind: "shell", roots: ["npm", "git"] },
		explain: async () => "Runs the tests.",
		...fields,
	};
}

describe("approvals", () => {
	it("shows a command with what always allows, and answers once, always or deny with a note", async () => {
		const { ui, open, answer } = bridge();
		const once = ui.approve?.(toolCall({}));
		expect(open()).toMatchObject({
			kind: "approval",
			approval: {
				kind: "tool-call",
				toolName: "bash",
				subject: { kind: "command", command: "npm test && git status" },
				cause: { kind: "mode" },
				remember: { kind: "shell", roots: ["npm", "git"] },
			},
			closesAt: null,
		});
		answer({ kind: "approval", answer: { kind: "once" } });
		await expect(once).resolves.toEqual({ kind: "once" });

		const always = ui.approve?.(toolCall({}));
		answer({ kind: "approval", answer: { kind: "always" } });
		await expect(always).resolves.toEqual({ kind: "always" });

		const denied = ui.approve?.(toolCall({}));
		answer({ kind: "approval", answer: { kind: "deny", feedback: "  use pnpm  " } });
		await expect(denied).resolves.toEqual({ kind: "deny", feedback: "use pnpm" });

		const silent = ui.approve?.(toolCall({}));
		answer({ kind: "approval", answer: { kind: "deny", feedback: " " } });
		await expect(silent).resolves.toEqual({ kind: "deny" });

		const dismissed = ui.approve?.(toolCall({}));
		answer({ kind: "dismiss" });
		await expect(dismissed).resolves.toBeUndefined();
	});

	it("offers no always when the request remembers nothing, or a command whose programs it can't name", async () => {
		const { ui, open, answer } = bridge();
		ui.approve?.(toolCall({ remember: { kind: "shell", roots: [] } }));
		expect(open()).toMatchObject({ approval: { remember: null } });
		expect(() => answer({ kind: "approval", answer: { kind: "always" } })).toThrow("does not fit");
		answer({ kind: "dismiss" });

		ui.approve?.(toolCall({ cause: { kind: "auto-blocked", reason: "pushes to main" }, remember: undefined }));
		expect(open()).toMatchObject({
			approval: { cause: { kind: "auto-blocked", reason: "pushes to main" }, remember: null },
		});
		expect(() => answer({ kind: "approval", answer: { kind: "always" } })).toThrow("does not fit");
	});

	it("offers no always for terminal_run, which would allow every later command (C28), but does for other tools", () => {
		const { ui, open, answer } = bridge();
		const tool = (toolName: string) =>
			toolCall({
				toolName,
				input: { command: "git push" },
				subject: { kind: "tool" },
				remember: { kind: "tool", name: toolName },
			});
		ui.approve?.(tool("terminal_run"));
		expect(open()).toMatchObject({ approval: { toolName: "terminal_run", remember: null } });
		expect(() => answer({ kind: "approval", answer: { kind: "always" } })).toThrow("does not fit");
		answer({ kind: "dismiss" });
		ui.approve?.(tool("browser_click"));
		expect(open()).toMatchObject({ approval: { remember: { kind: "tool", name: "browser_click" } } });
	});

	it("shows an edit's diff as numbered lines, a hook's reason, and another tool's arguments", () => {
		const { ui, open, answer } = bridge();
		const diff = "--- a.ts\n+++ a.ts\n@@ -19,1 +19,1 @@\n-<div>\n+<div class>\n";
		ui.approve?.(
			toolCall({
				toolName: "edit",
				input: { path: "a.ts" },
				subject: { kind: "edit", path: "a.ts", diff },
				remember: { kind: "edits" },
			}),
		);
		expect(open()).toMatchObject({
			approval: {
				subject: {
					kind: "edit",
					path: "a.ts",
					diff: {
						lines: [
							{ kind: "del", number: 19, text: "<div>" },
							{ kind: "add", number: 19, text: "<div class>" },
						],
						hidden: 0,
					},
				},
				remember: { kind: "edits" },
			},
		});
		answer({ kind: "dismiss" });

		ui.approve?.(
			toolCall({
				toolName: "write",
				subject: { kind: "edit", path: ".env.local", diff: undefined },
				cause: { kind: "hook", reason: undefined },
				remember: undefined,
			}),
		);
		expect(open()).toMatchObject({
			approval: { subject: { kind: "edit", diff: null }, cause: { kind: "hook", reason: null } },
		});
		answer({ kind: "dismiss" });

		ui.approve?.(
			toolCall({ toolName: "mcp_db", input: { query: "drop" }, subject: { kind: "tool" }, remember: undefined }),
		);
		expect(open()).toMatchObject({ approval: { subject: { kind: "tool", input: '{\n  "query": "drop"\n}' } } });
	});

	it("runs a sandbox-denied action once without the sandbox, never always", async () => {
		const { ui, open, answer } = bridge();
		const pending = ui.approve?.({
			kind: "sandbox",
			title: "The sandbox blocked writing",
			action: { kind: "write", path: "/x/.git/config", reason: "protected" },
		});
		expect(open()).toMatchObject({
			approval: { kind: "sandbox", action: { kind: "write", path: "/x/.git/config", reason: "protected" } },
		});
		expect(() => answer({ kind: "approval", answer: { kind: "always" } })).toThrow("does not fit");
		answer({ kind: "approval", answer: { kind: "once" } });
		await expect(pending).resolves.toEqual({ kind: "once" });
	});
});

describe("questions", () => {
	const questions = [
		{
			question: "Where does --priority go?",
			header: "Flag",
			options: [
				{ label: "After the text", description: "todo add milk --priority high" },
				{ label: "Before the text", description: undefined },
			],
			multiSelect: false,
			recommended: 0,
		},
		{
			question: "Which outputs?",
			header: "Outputs",
			options: [
				{ label: "JSON", description: undefined },
				{ label: "Table", description: undefined },
			],
			multiSelect: true,
			recommended: undefined,
		},
		{
			question: "Anything else?",
			header: "Other",
			options: [
				{ label: "No", description: undefined },
				{ label: "Yes", description: undefined },
			],
			multiSelect: false,
			recommended: undefined,
		},
	];

	it("shows the questions and returns one answer per question", async () => {
		const { ui, open, answer } = bridge();
		const pending = ui.askQuestions?.({ toolCallId: "q-1", questions });
		expect(open()).toMatchObject({
			kind: "questions",
			questions: [
				{
					options: [
						{ label: "After the text", description: "todo add milk --priority high" },
						{ description: null },
					],
					recommended: 0,
				},
				{ multiSelect: true, recommended: null },
				{ header: "Other" },
			],
		});
		answer({
			kind: "questions",
			answers: [
				{ kind: "options", labels: ["Before the text"] },
				{ kind: "options", labels: ["JSON", "Table"] },
				{ kind: "text", text: "  keep it short " },
			],
		});
		await expect(pending).resolves.toEqual([
			{ kind: "options", labels: ["Before the text"] },
			{ kind: "options", labels: ["JSON", "Table"] },
			{ kind: "text", text: "keep it short" },
		]);
	});

	it("refuses answers that do not fit the questions", async () => {
		const { ui, answer } = bridge();
		const pending = ui.askQuestions?.({ toolCallId: "q-1", questions });
		const fine = [{ kind: "no-preference" as const }, { kind: "no-preference" as const }];
		const misfits: DecisionAnswer[] = [
			{ kind: "questions", answers: fine },
			{ kind: "questions", answers: [{ kind: "options", labels: ["Other"] }, ...fine] },
			{ kind: "questions", answers: [{ kind: "options", labels: ["After the text", "Before the text"] }, ...fine] },
			{ kind: "questions", answers: [...fine, { kind: "options", labels: ["No", "No"] }] },
			{ kind: "questions", answers: [{ kind: "text", text: " " }, ...fine] },
			{ kind: "select", value: "No" },
		];
		for (const misfit of misfits) expect(() => answer(misfit)).toThrow("does not fit");
		// Not every question has a recommended option: the countdown's answer does not fit.
		expect(() => answer({ kind: "recommended", seconds: 60 })).toThrow("does not fit");
		answer({ kind: "dismiss" });
		await expect(pending).resolves.toBeUndefined();
	});

	it("answers each question with its recommended option when nobody answered, and says so for the card", async () => {
		const { ui, answer, decided } = bridge();
		const recommended = [
			{ ...questions[0], recommended: 1 },
			{ ...questions[1], recommended: 0 },
		].map((question) => ({ question: "", header: "", options: [], multiSelect: false, ...question }));
		const pending = ui.askQuestions?.({ toolCallId: "q-2", questions: recommended });
		answer({ kind: "recommended", seconds: 60 });
		await expect(pending).resolves.toEqual([
			{ kind: "options", labels: ["Before the text"] },
			{ kind: "options", labels: ["JSON"] },
		]);
		expect(decided).toEqual([{ kind: "questions", callId: "q-2", seconds: 60 }]);
	});

	it("records nothing when the user answered the questions", async () => {
		const { ui, answer, decided } = bridge();
		const pending = ui.askQuestions?.({ toolCallId: "q-1", questions });
		answer({ kind: "dismiss" });
		await pending;
		expect(decided).toEqual([]);
	});
});

describe("approval records", () => {
	it("records what the user answered: once, always, a denial with its note, Esc as a denial", async () => {
		const { ui, answer, decided } = bridge();
		const answers: DecisionAnswer[] = [
			{ kind: "approval", answer: { kind: "once" } },
			{ kind: "approval", answer: { kind: "always" } },
			{ kind: "approval", answer: { kind: "deny", feedback: "  keep the cache " } },
			{ kind: "dismiss" },
		];
		for (const given of answers) {
			const pending = ui.approve?.(toolCall({ subject: { kind: "command", command: "rm -rf build\necho done" } }));
			answer(given);
			await pending;
		}
		const record = (answer: unknown) => ({
			kind: "approval",
			callId: "call-1",
			record: { subject: "rm -rf build", answer },
		});
		expect(decided).toEqual([
			record({ kind: "once" }),
			record({ kind: "always" }),
			record({ kind: "deny", note: "keep the cache" }),
			record({ kind: "deny", note: null }),
		]);
	});

	it("names an edit by its path and another tool by its name, and a sandbox approval without a call", async () => {
		const { ui, answer, decided } = bridge();
		const edit = ui.approve?.(
			toolCall({
				toolName: "write",
				subject: { kind: "edit", path: "src/a.ts", diff: undefined },
				remember: undefined,
			}),
		);
		answer({ kind: "approval", answer: { kind: "once" } });
		await edit;
		const tool = ui.approve?.(
			toolCall({ toolName: "mcp__db__query", subject: { kind: "tool" }, remember: undefined }),
		);
		answer({ kind: "approval", answer: { kind: "once" } });
		await tool;
		const sandbox = ui.approve?.({
			kind: "sandbox",
			title: "The sandbox blocked this command",
			action: { kind: "command", command: "npm publish" },
		});
		answer({ kind: "approval", answer: { kind: "once" } });
		await sandbox;
		expect(decided.map((entry) => (entry.kind === "questions" ? null : entry.record.subject))).toEqual([
			"src/a.ts",
			"mcp__db__query",
			"npm publish",
		]);
		expect(decided[2]).toEqual({ kind: "sandbox", record: { subject: "npm publish", answer: { kind: "once" } } });
	});

	it("records an approval that closed by itself, and nothing for one the stopped run dropped", async () => {
		vi.useFakeTimers();
		try {
			const { ui, decided } = bridge();
			const timed = ui.approve?.(toolCall({}), { timeout: 30_000 });
			vi.advanceTimersByTime(30_000);
			await expect(timed).resolves.toBeUndefined();
			const controller = new AbortController();
			const dropped = ui.approve?.(toolCall({}), { signal: controller.signal });
			controller.abort();
			await dropped;
			expect(decided).toEqual([
				{
					kind: "approval",
					callId: "call-1",
					record: { subject: "npm test && git status", answer: { kind: "timed-out", seconds: 30 } },
				},
			]);
		} finally {
			vi.useRealTimers();
		}
	});
});

describe("plan approval", () => {
	const plan = {
		toolCallId: "p-1",
		plan: "# IPC\n\n1. One\n2. Two",
		planFile: "/p/.diffra/plans/ipc.md",
		previousMode: "default" as const,
		canRunAsGoal: true,
	};

	it("approves into a mode, as a goal or not, keeping the session's model", async () => {
		const { ui, open, answer } = bridge();
		const pending = ui.approvePlan?.(plan);
		expect(open()).toMatchObject({ kind: "plan", toolCallId: "p-1", planFile: "/p/.diffra/plans/ipc.md" });
		answer({ kind: "plan", answer: { kind: "approve", mode: "auto", goal: true } });
		await expect(pending).resolves.toEqual({
			kind: "approve",
			mode: "auto",
			goal: true,
			model: undefined,
			thinkingLevel: undefined,
		});

		const kept = ui.approvePlan?.(plan);
		answer({ kind: "plan", answer: { kind: "keep-planning", feedback: " smaller steps " } });
		await expect(kept).resolves.toEqual({ kind: "keep-planning", feedback: "smaller steps" });
	});

	it("refuses plan mode, Full access in an untrusted project, and a goal the session can't run", () => {
		const { ui, answer } = bridge(false);
		ui.approvePlan?.({ ...plan, canRunAsGoal: false });
		for (const mode of ["plan", "yolo", "auto-edit"] as const) {
			expect(() => answer({ kind: "plan", answer: { kind: "approve", mode, goal: false } })).toThrow("does not fit");
		}
		expect(() => answer({ kind: "plan", answer: { kind: "approve", mode: "default", goal: true } })).toThrow(
			"does not fit",
		);
		answer({ kind: "plan", answer: { kind: "approve", mode: "default", goal: false } });

		// Back to Full access is allowed when that was the mode before plan mode.
		const { ui: untrusted, answer: give } = bridge(false);
		untrusted.approvePlan?.({ ...plan, previousMode: "yolo" });
		expect(() => give({ kind: "plan", answer: { kind: "approve", mode: "yolo", goal: false } })).not.toThrow();
	});
});

describe("extension dialogs", () => {
	it("maps select, confirm, input and editor, with their defaults when dismissed", async () => {
		const { ui, open, answer } = bridge();
		const picked = ui.select("Which environment?", ["staging", "production"], { timeout: 10_000 });
		expect(open()).toMatchObject({
			kind: "select",
			options: ["staging", "production"],
			closesAt: expect.any(Number),
		});
		expect(() => answer({ kind: "select", value: "qa" })).toThrow("does not fit");
		answer({ kind: "select", value: "production" });
		await expect(picked).resolves.toBe("production");

		const confirmed = ui.confirm("Deploy?", "To staging");
		answer({ kind: "confirm", confirmed: true });
		await expect(confirmed).resolves.toBe(true);
		const cancelled = ui.confirm("Deploy?", "To staging");
		answer({ kind: "dismiss" });
		await expect(cancelled).resolves.toBe(false);

		const typed = ui.input("Name?", "name");
		expect(open()).toMatchObject({ kind: "input", placeholder: "name" });
		answer({ kind: "text", value: "Ada" });
		await expect(typed).resolves.toBe("Ada");

		const edited = ui.editor("Message", "draft");
		expect(open()).toMatchObject({ kind: "editor", text: "draft" });
		answer({ kind: "dismiss" });
		await expect(edited).resolves.toBeUndefined();
	});

	it("passes notices on", () => {
		const { ui, notices } = bridge();
		ui.notify("Saved", "info");
		ui.notify("Careful");
		expect(notices).toEqual(["info: Saved", "info: Careful"]);
	});

	it("passes statuses and widgets of lines on for the overview card, and reports component widgets as unsupported", () => {
		const { ui, shown } = bridge();
		ui.setStatus("deploy", "staging is up");
		ui.setStatus("deploy", undefined);
		ui.setWidget("checks", ["lint", "e2e"]);
		ui.setWidget("fancy", () => ({ render: () => [], invalidate: () => {} }));
		ui.setWidget("checks", undefined);
		expect(shown).toEqual([
			"status deploy: staging is up",
			"status deploy: -",
			"widget checks: lint|e2e",
			"unsupported widget fancy",
			"widget checks: -",
		]);
	});

	it("reports the terminal-only calls the desktop does not host, and nothing for clearing them", async () => {
		const { ui, shown } = bridge();
		const component = () => ({ render: () => [], invalidate: () => {} });
		ui.setFooter(component);
		ui.setFooter(undefined);
		ui.setHeader(component);
		ui.setEditorComponent(undefined);
		ui.onTerminalInput(() => undefined)();
		expect(await ui.custom(component)).toBeUndefined();
		expect(shown).toEqual([
			"unsupported footer",
			"unsupported header",
			"unsupported terminal-input",
			"unsupported custom",
		]);
	});
});
