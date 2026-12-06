// Counts, token use and cost of a session, for the session info dialog, and its context use and cost for the
// overview card. Both count every entry of the session file, compacted history and other branches included, as
// the CLI's /session does, so the totals are what was billed: replies, subagents' and other tools' usage,
// summaries and cache warming.
import type { AgentSession, SessionEntry } from "@diffra-ai/cli";
import type { SessionDetails } from "../shared/ipc.ts";
import type { CacheWarmingState, SessionUsage } from "../shared/session.ts";

type Usage = Extract<SessionEntry, { type: "usage" }>["usage"];

/** The message counts, tokens, costs per model and the cost of tools and summaries of a session's entries. */
export function measureEntries(
	entries: readonly SessionEntry[],
): Pick<SessionDetails, "messages" | "tokens" | "costs" | "toolsCost"> {
	const counts = { total: 0, user: 0, assistant: 0, toolCalls: 0 };
	const tokens = { input: 0, cacheRead: 0, cacheWrite: 0, output: 0 };
	const costs = new Map<string, number>();
	let toolsCost = 0;
	for (const entry of entries) {
		const usage = billed(entry);
		if (usage) {
			tokens.input += usage.input;
			tokens.cacheRead += usage.cacheRead;
			tokens.cacheWrite += usage.cacheWrite;
			tokens.output += usage.output;
			if (usage.model === null) toolsCost += usage.cost.total;
			else costs.set(usage.model, (costs.get(usage.model) ?? 0) + usage.cost.total);
		}
		// The system prompt is stored as messages too; the dialog counts what the user and the agent said.
		if (entry.type !== "message" || entry.message.role === "system") continue;
		const message = entry.message;
		counts.total += 1;
		if (message.role === "user") counts.user += 1;
		if (message.role !== "assistant") continue;
		counts.assistant += 1;
		counts.toolCalls += message.content.filter((block) => block.type === "toolCall").length;
	}
	return {
		messages: counts,
		tokens,
		costs: [...costs].map(([model, cost]) => ({ model, cost })).sort((a, b) => b.cost - a.cost),
		toolsCost,
	};
}

// The usage an entry was billed for and the model it counts for; null for tools' and summaries' usage, which
// /session lists as one line.
function billed(entry: SessionEntry): (Usage & { model: string | null }) | undefined {
	if (entry.type === "message" && entry.message.role === "assistant") {
		const { provider, model, responseModel, usage } = entry.message;
		return { ...usage, model: `${provider}/${responseModel ?? model}` };
	}
	if (entry.type === "usage") return { ...entry.usage, model: `${entry.provider}/${entry.model}` };
	if (entry.type === "message" && entry.message.role === "toolResult" && entry.message.usage) {
		return { ...entry.message.usage, model: null };
	}
	if ((entry.type === "compaction" || entry.type === "branch_summary") && entry.usage) {
		return { ...entry.usage, model: null };
	}
	return undefined;
}

/** An open session's context use, cost and cache warming; null until it has a model. */
export function sessionUsage(session: AgentSession): SessionUsage | null {
	const model = session.model;
	if (!model) return null;
	const context = session.getContextUsage();
	const contextWindow = context?.contextWindow ?? 0;
	const compaction = session.settingsManager.getCompactionSettings(model);
	return {
		contextTokens: context?.tokens ?? null,
		contextWindow,
		// Compaction starts once the context passes this share of the window (shouldCompact in the SDK).
		compactAt: compaction.enabled && contextWindow > 0 ? (contextWindow * compaction.thresholdPercent) / 100 : null,
		cost: session.getSessionStats().cost,
		cacheHits: latestCacheHits(session.sessionManager.getEntries()),
		cacheWarming: { mode: session.settingsManager.getCacheWarmingMode(), state: cacheWarmingState(session) },
	};
}

// The share of the latest reply's prompt read from the cache, as the CLI's footer shows it.
function latestCacheHits(entries: readonly SessionEntry[]): number | null {
	const entry = entries.findLast(
		(candidate) => candidate.type === "message" && candidate.message.role === "assistant",
	);
	if (entry?.type !== "message" || entry.message.role !== "assistant") return null;
	const { input, cacheRead, cacheWrite } = entry.message.usage;
	const prompt = input + cacheRead + cacheWrite;
	return prompt > 0 && cacheRead + cacheWrite > 0 ? (cacheRead / prompt) * 100 : null;
}

/** What an open session's cache warmer does now. */
export function cacheWarmingState(session: AgentSession): CacheWarmingState {
	const status = session.cacheWarmingStatus;
	if (!status) return { kind: "inactive", reason: null };
	const decision = status.decision;
	const savings = decision?.economicsAvailable ? decision.expectedSavings : null;
	switch (status.state) {
		case "inactive":
			return { kind: "inactive", reason: status.reason ?? null };
		case "scheduled":
			return status.nextWarmAt === undefined
				? { kind: "inactive", reason: status.reason ?? null }
				: { kind: "scheduled", at: status.nextWarmAt, savings };
		case "refreshing":
			return { kind: "refreshing", savings };
	}
}
