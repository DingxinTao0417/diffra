// Subagents in the transcript: an `agent` tool call is a subagent row (its type, its task, where it stands and
// its latest tool calls) instead of a tool row. Arguments come from the model and details from the extension,
// both typed loosely by the SDK: they are checked before they are used.
import type { InlineExtension } from "@diffra-ai/cli";
import { type Static, Type } from "typebox";
import { Compile } from "typebox/compile";
import type { AgentStatus, TranscriptItem } from "../shared/session.ts";

export type AgentItem = Extract<TranscriptItem, { kind: "agent" }>;

/** The agents extension's tool and the custom message type of its notifications. */
export const AGENT_TOOL_NAME = "agent";
export const AGENT_NOTIFICATION_TYPE = "task-notification";
export const AGENT_ENDED_ENTRY = "diffra.background-agent-ended";

/** The SDK queues the model-facing notification while the parent streams. Record its status separately. */
export function withBackgroundAgentStatus(extension: InlineExtension): InlineExtension {
	if (typeof extension === "function" || !extension.builtin || extension.name !== "agents") return extension;
	return {
		...extension,
		factory: (diffra) =>
			extension.factory({
				...diffra,
				sendMessage(message, options) {
					try {
						if (message.customType === AGENT_NOTIFICATION_TYPE && agentNotification(message.details)) {
							diffra.appendEntry(AGENT_ENDED_ENTRY, message.details);
						}
					} catch (error) {
						console.error("Could not record the background agent's status", error);
					}
					diffra.sendMessage(message, options);
				},
			}),
	};
}

const DEFAULT_AGENT_TYPE = "general-purpose";

/** The row an `agent` call starts as. */
export function startAgent(id: string, args: unknown, startedAt: number): AgentItem {
	const given = agentArgs.Check(args) ? args : { description: "", subagent_type: undefined };
	return {
		kind: "agent",
		id,
		agentType: given.subagent_type?.trim() || DEFAULT_AGENT_TYPE,
		description: given.description,
		status: "running",
		calls: [],
		startedAt,
		durationMs: null,
	};
}

/**
 * The row after a partial or final result. A call that failed without details failed; `taskId` names a
 * background agent, whose row ends separately from the tool call.
 */
export function updateAgent(
	item: AgentItem,
	details: unknown,
	failed: boolean,
): { item: AgentItem; taskId: string | null } {
	if (!agentDetails.Check(details)) return { item: failed ? { ...item, status: "failed" } : item, taskId: null };
	const calls =
		details.progress?.recentToolCalls.map((call) => ({
			name: call.name,
			summary: call.summary,
			status: call.status === "error" ? ("failed" as const) : call.status,
		})) ?? item.calls;
	return {
		item: {
			...item,
			agentType: details.agentType,
			description: details.description,
			status: failed ? "failed" : STATUS[details.status],
			calls,
			durationMs: details.durationMs ?? item.durationMs,
		},
		taskId: details.status === "background" ? (details.taskId ?? null) : null,
	};
}

export interface AgentNotification {
	taskId: string;
	description: string;
	status: Exclude<AgentStatus, "running" | "background">;
}

/** A task notification's agent and how it ended, or undefined when the details are not one's. */
export function agentNotification(details: unknown): AgentNotification | undefined {
	if (!notificationDetails.Check(details)) return undefined;
	const status = details.status === "completed" ? "done" : details.status === "failed" ? "failed" : "cancelled";
	return { taskId: details.id, description: details.description, status };
}

const STATUS: Record<Static<typeof AgentDetails>["status"], AgentStatus> = {
	running: "running",
	background: "background",
	completed: "done",
	failed: "failed",
	cancelled: "cancelled",
};

const agentArgs = Compile(Type.Object({ description: Type.String(), subagent_type: Type.Optional(Type.String()) }));
const AgentDetails = Type.Object({
	agentType: Type.String(),
	description: Type.String(),
	status: Type.Union([
		Type.Literal("running"),
		Type.Literal("background"),
		Type.Literal("completed"),
		Type.Literal("failed"),
		Type.Literal("cancelled"),
	]),
	progress: Type.Optional(
		Type.Object({
			recentToolCalls: Type.Array(
				Type.Object({
					name: Type.String(),
					summary: Type.String(),
					status: Type.Union([Type.Literal("running"), Type.Literal("done"), Type.Literal("error")]),
				}),
			),
		}),
	),
	durationMs: Type.Optional(Type.Number()),
	taskId: Type.Optional(Type.String()),
});
const agentDetails = Compile(AgentDetails);
// Queued and running agents send no notification; one arrives when the agent ended.
const notificationDetails = Compile(
	Type.Object({
		id: Type.String(),
		description: Type.String(),
		status: Type.Union([Type.Literal("completed"), Type.Literal("failed"), Type.Literal("cancelled")]),
	}),
);
