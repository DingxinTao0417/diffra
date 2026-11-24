// What a run used, for the line under its reply: wall time, the models that answered, tokens, cost, model and tool
// time, and the time to the first token. The numbers are added up as the run's messages end (live) or as a session
// file's entries are read, one message at a time; nothing is counted twice or walked again. A sum that would be
// partial is not given: a request without usage makes the tokens and the cost unknown.
import type { AgentSession } from "@diffra-ai/cli";
import type { RunModel, RunUsage } from "../shared/session.ts";

type AssistantMessage = Extract<AgentSession["messages"][number], { role: "assistant" }>;

/** Adds up one run: `begin` when it starts, `answer` and `tool` as its messages end, `usage` for what it used. */
export class RunMeter {
	private startedAt: number | null = null;
	// When the run's last message ended, as far as its messages say; null after an answer that has no duration.
	private lastAt: number | null = null;
	private readonly models: RunModel[] = [];
	private requests = 0;
	private readonly tokens = { input: 0, cacheRead: 0, cacheWrite: 0, output: 0, total: 0, cost: 0 };
	private reasoning: number | null = null;
	private costReported = true;
	private unreported = false;
	private modelMs: number | null = 0;
	private toolMs = 0;
	private firstTokenMs: number | null = null;

	/** The run began at `at`; later calls keep the first time (a retried request starts the agent again). */
	begin(at: number): void {
		this.startedAt ??= at;
	}

	/** An assistant message of the run ended; `firstTokenMs` is how long its first token took, when measured. */
	answer(message: AssistantMessage, firstTokenMs: number | null): void {
		this.begin(message.timestamp);
		this.count(message);
		const usage = message.usage;
		if (usage.totalTokens > 0 || usage.input + usage.output + usage.cacheRead + usage.cacheWrite > 0) {
			this.tokens.input += usage.input;
			this.tokens.cacheRead += usage.cacheRead;
			this.tokens.cacheWrite += usage.cacheWrite;
			this.tokens.output += usage.output;
			this.tokens.total += usage.totalTokens;
			this.tokens.cost += usage.cost.total;
			if (usage.reasoning !== undefined) this.reasoning = (this.reasoning ?? 0) + usage.reasoning;
			if (usage.cost.totalFromProvider !== true) this.costReported = false;
		} else if (message.stopReason !== "error" || message.content.length > 0) {
			// A request that failed before it wrote anything has nothing to report; any other answer without
			// usage means the provider did not say what it used.
			this.unreported = true;
		}
		if (message.durationMs === undefined) this.modelMs = null;
		else if (this.modelMs !== null) this.modelMs += message.durationMs;
		this.lastAt = message.durationMs === undefined ? null : message.timestamp + message.durationMs;
		// The first request's is the wait the user saw after sending.
		if (this.requests === 1) this.firstTokenMs = firstTokenMs;
	}

	/** A tool call of the run ended at `at`; a call that did not run (denied, cut off) has no duration. */
	tool(durationMs: number | undefined, at: number): void {
		this.toolMs += durationMs ?? 0;
		if (this.lastAt !== null) this.lastAt = Math.max(this.lastAt, at);
	}

	/** What the run used; it ended at `endedAt`, or when its last message did for a run read from a file. */
	usage(endedAt: number | null): RunUsage {
		const end = endedAt ?? this.lastAt;
		return {
			wallMs: this.startedAt === null || end === null ? null : Math.max(0, end - this.startedAt),
			models: this.models.map((model) => ({ ...model })),
			tokens: this.unreported
				? null
				: { ...this.tokens, reasoning: this.reasoning, costReported: this.costReported },
			modelMs: this.modelMs,
			toolMs: this.toolMs,
			firstTokenMs: this.firstTokenMs,
		};
	}

	// The model that answered moves to the end of the list, so the last one there answered last.
	private count(message: AssistantMessage): void {
		const index = this.models.findIndex((model) => model.provider === message.provider && model.id === message.model);
		const requests = index === -1 ? 0 : (this.models.splice(index, 1)[0]?.requests ?? 0);
		this.models.push({
			provider: message.provider,
			id: message.model,
			thinking: message.thinkingLevel ?? null,
			requests: requests + 1,
		});
		this.requests += 1;
	}
}
