// Counts, token use and cost of a session's messages, for the session info dialog.
import type { AgentSession } from "@diffra-ai/cli";
import type { SessionDetails } from "../shared/ipc.ts";

type AgentMessage = AgentSession["messages"][number];

/** The message counts, tokens and costs per model of the messages on a session's branch. */
export function measureMessages(
	messages: readonly AgentMessage[],
): Pick<SessionDetails, "messages" | "tokens" | "costs"> {
	const counts = { total: 0, user: 0, assistant: 0, toolCalls: 0 };
	const tokens = { input: 0, cacheRead: 0, cacheWrite: 0, output: 0 };
	const costs = new Map<string, number>();
	for (const message of messages) {
		counts.total += 1;
		if (message.role === "user") counts.user += 1;
		if (message.role !== "assistant") continue;
		counts.assistant += 1;
		counts.toolCalls += message.content.filter((block) => block.type === "toolCall").length;
		tokens.input += message.usage.input;
		tokens.cacheRead += message.usage.cacheRead;
		tokens.cacheWrite += message.usage.cacheWrite;
		tokens.output += message.usage.output;
		const model = `${message.provider}/${message.model}`;
		costs.set(model, (costs.get(model) ?? 0) + message.usage.cost.total);
	}
	return {
		messages: counts,
		tokens,
		costs: [...costs].map(([model, cost]) => ({ model, cost })).sort((a, b) => b.cost - a.cost),
	};
}
