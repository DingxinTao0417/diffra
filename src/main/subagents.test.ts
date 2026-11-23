import { join, resolve } from "node:path";
import { fauxAssistantMessage, fauxToolCall } from "@diffra-ai/ai";
import type { AgentSession, AgentSessionEvent, SessionEntry } from "@diffra-ai/cli";
import { describe, expect, it } from "vitest";
import { applySubagentEvent, type SubagentEvent, type SubagentLog } from "../shared/session.ts";
import type { StreamTarget } from "./streams.ts";
import { SubagentLogs } from "./subagents.ts";

type AgentMessage = AgentSession["messages"][number];

const CWD = resolve("/work/project");
const agentArgs = (prompt: string) => ({ description: "Map RPC commands", prompt, subagent_type: "Explore" });

function start(id: string, toolName: string, args: unknown, parentToolCallId?: string): AgentSessionEvent {
	return { type: "tool_execution_start", toolCallId: id, toolName, args, parentToolCallId };
}

function end(
	id: string,
	toolName: string,
	result: unknown,
	isError: boolean,
	parentToolCallId?: string,
): AgentSessionEvent {
	return { type: "tool_execution_end", toolCallId: id, toolName, result, isError, parentToolCallId };
}

const text = (value: string) => ({ content: [{ type: "text", text: value }] });

let windows = 0;

/** Follows one subagent's stream like a new window, keeping the log its events build. */
function follow(logs: SubagentLogs, agentId: string): { log: () => SubagentLog; events: SubagentEvent[] } {
	const stream = logs.stream(agentId);
	if (!stream) throw new Error(`No log for ${agentId}`);
	const events: SubagentEvent[] = [];
	windows += 1;
	const target: StreamTarget = {
		id: windows,
		send: (_channel, message) => events.push((message as { event: SubagentEvent }).event),
		once: () => {},
	};
	const initial = stream.subscribe(target).snapshot;
	return { log: () => events.reduce(applySubagentEvent, initial), events };
}

describe("SubagentLogs from events", () => {
	it("keeps a subagent's task, its own calls as steps, and its answer", () => {
		const logs = new SubagentLogs("s1", CWD);
		logs.map(start("a1", "agent", agentArgs("List every command in rpc-mode.ts")));
		const view = follow(logs, "a1");
		logs.map(start("a1/1", "read", { path: join(CWD, "src", "rpc-mode.ts"), offset: 400, limit: 301 }, "a1"));
		logs.map({
			type: "tool_execution_update",
			toolCallId: "a1/1",
			toolName: "read",
			args: {},
			partialResult: text("export {"),
			parentToolCallId: "a1",
		});
		expect(view.log().calls).toMatchObject([
			{
				id: "a1/1",
				step: { kind: "read", path: "src/rpc-mode.ts", lines: "400-700" },
				status: "running",
				output: "export {",
			},
		]);
		logs.map(end("a1/1", "read", text("export {}"), false, "a1"));
		logs.map(start("a1/2", "bash", { command: "exit 3" }, "a1"));
		logs.map(end("a1/2", "bash", text("Command exited with code 3"), true, "a1"));
		// The parent's own calls are not the subagent's.
		logs.map(start("c9", "read", { path: "other.ts" }));
		logs.map(end("a1", "agent", { ...text("30 commands."), details: { status: "completed" } }, false));
		expect(view.log()).toEqual({
			task: "List every command in rpc-mode.ts",
			calls: [
				expect.objectContaining({
					id: "a1/1",
					status: "done",
					output: "export {}",
					durationMs: expect.any(Number),
				}),
				expect.objectContaining({
					id: "a1/2",
					step: { kind: "command", shell: "bash", command: "exit 3", outcome: { kind: "exit", code: 3 } },
					status: "failed",
				}),
			],
			answer: "30 commands.",
		});
		expect(logs.taskId("a1")).toBeUndefined();
	});

	it("knows the task id a background subagent is stopped by, and has no answer for it", () => {
		const logs = new SubagentLogs("s1", CWD);
		logs.map(start("b1", "agent", agentArgs("Port the session list")));
		logs.map(
			end("b1", "agent", { ...text("Launched."), details: { status: "background", taskId: "Explore-1a2b" } }, false),
		);
		expect(logs.taskId("b1")).toBe("Explore-1a2b");
		// Its calls still come as the session's tool events after the call returned.
		logs.map(start("b1/1", "grep", { pattern: "SessionList" }, "b1"));
		expect(follow(logs, "b1").log()).toMatchObject({ answer: null, calls: [{ id: "b1/1", status: "running" }] });
	});
});

describe("SubagentLogs from a branch", () => {
	it("reads each subagent's task, its recorded calls without output, and its answer; a nested subagent's too", () => {
		const assistant = fauxAssistantMessage([fauxToolCall("agent", agentArgs("Map them"), { id: "a1" })], {
			stopReason: "toolUse",
		});
		const result: AgentMessage = {
			role: "toolResult",
			toolCallId: "a1",
			toolName: "agent",
			content: [{ type: "text", text: "Found 30." }],
			details: { status: "completed" },
			isError: false,
			timestamp: 9000,
			nestedCalls: {
				calls: [
					{ id: "a1/1", name: "read", arguments: { path: "src/rpc.ts" }, status: "ok", durationMs: 40 },
					{ id: "a1/2", name: "agent", arguments: agentArgs("Check one"), status: "ok", durationMs: 900 },
					{ id: "a1/2/1", name: "grep", arguments: { pattern: "case" }, status: "error", error: "rg is missing" },
					{ id: "a1/3", name: "bash", argumentsBytes: 90_000, status: "unfinished" },
				],
				complete: false,
			},
		};
		const branch: SessionEntry[] = [assistant, result].map((message, index) => ({
			type: "message",
			id: `e${index}`,
			parentId: null,
			timestamp: new Date(1000).toISOString(),
			message,
		}));
		const logs = new SubagentLogs("s1", CWD);
		logs.read(branch);
		expect(follow(logs, "a1").log()).toEqual({
			task: "Map them",
			calls: [
				expect.objectContaining({
					id: "a1/1",
					step: { kind: "read", path: "src/rpc.ts", lines: null },
					status: "done",
				}),
				expect.objectContaining({ id: "a1/2", status: "done" }),
				// A call still running when the subagent ended was cut off.
				expect.objectContaining({
					id: "a1/3",
					step: { kind: "command", shell: "bash", command: "", outcome: null },
					status: "failed",
				}),
			],
			answer: "Found 30.",
		});
		expect(follow(logs, "a1/2").log()).toEqual({
			task: "Check one",
			calls: [expect.objectContaining({ id: "a1/2/1", status: "failed", output: "rg is missing" })],
			answer: null,
		});

		// Read again (the SDK reloaded the session), a window that follows a log gets the new one.
		const view = follow(logs, "a1");
		logs.read(branch.slice(0, 1));
		expect(view.events.at(-1)).toEqual({ kind: "reset", log: { task: "Map them", calls: [], answer: null } });
		logs.read([]);
		expect(logs.stream("a1")).toBeUndefined();
	});
});
