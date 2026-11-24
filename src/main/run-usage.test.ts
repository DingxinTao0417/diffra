import { fauxAssistantMessage, fauxText, fauxToolCall } from "@diffra-ai/ai";
import type { AgentSession } from "@diffra-ai/cli";
import { describe, expect, it } from "vitest";
import { RunMeter } from "./run-usage.ts";

type AssistantMessage = Extract<AgentSession["messages"][number], { role: "assistant" }>;
type Usage = AssistantMessage["usage"];

// An assistant message as a provider ends it: with what it used, when its request started and how long it took.
function answer(usage: Partial<Usage>, fields: Partial<AssistantMessage> = {}): AssistantMessage {
	const tokens = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, ...usage };
	return {
		...fauxAssistantMessage([fauxText("Done.")]),
		timestamp: 1000,
		durationMs: 500,
		...fields,
		usage: {
			...tokens,
			totalTokens: usage.totalTokens ?? tokens.input + tokens.output + tokens.cacheRead + tokens.cacheWrite,
			cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0, ...usage.cost },
		},
	};
}

const cost = (total: number, totalFromProvider?: boolean) => ({
	input: 0,
	output: 0,
	cacheRead: 0,
	cacheWrite: 0,
	total,
	totalFromProvider,
});

describe("RunMeter", () => {
	it("adds up a run's requests: tokens by kind, cost, model and tool time, and the first request's first token", () => {
		const meter = new RunMeter();
		meter.begin(900);
		meter.answer(
			answer(
				{ input: 100, cacheRead: 2000, cacheWrite: 300, output: 40, reasoning: 10, cost: cost(0.02) },
				{ thinkingLevel: "high", stopReason: "toolUse", content: [fauxToolCall("read", { path: "a.ts" })] },
			),
			1200,
		);
		meter.tool(700, 2300);
		meter.tool(undefined, 2300);
		meter.answer(
			answer(
				{ input: 50, cacheRead: 2400, output: 60, reasoning: 5, cost: cost(0.01) },
				{ thinkingLevel: "high", timestamp: 2400, durationMs: 1500 },
			),
			300,
		);
		expect(meter.usage(5000)).toEqual({
			wallMs: 4100,
			models: [{ provider: "faux", id: "faux-1", thinking: "high", requests: 2 }],
			tokens: {
				input: 150,
				cacheRead: 4400,
				cacheWrite: 300,
				output: 100,
				reasoning: 15,
				total: 4950,
				cost: 0.03,
				costReported: false,
			},
			modelMs: 2000,
			toolMs: 700,
			// The wait of the first request, not of the one after the tool call.
			firstTokenMs: 1200,
		});
	});

	it("lists every model that answered with its requests, the one that answered last at the end", () => {
		const meter = new RunMeter();
		meter.answer(answer({ input: 1, output: 1 }, { provider: "a", model: "big", thinkingLevel: "high" }), null);
		meter.answer(answer({ input: 1, output: 1 }, { provider: "b", model: "small", thinkingLevel: "off" }), null);
		meter.answer(answer({ input: 1, output: 1 }, { provider: "a", model: "big", thinkingLevel: "medium" }), null);
		expect(meter.usage(null).models).toEqual([
			{ provider: "b", id: "small", thinking: "off", requests: 1 },
			{ provider: "a", id: "big", thinking: "medium", requests: 2 },
		]);
	});

	it("gives no sums when a request reported no usage: a partial sum is never the total", () => {
		const meter = new RunMeter();
		meter.answer(answer({ input: 100, output: 20, cost: cost(0.5) }), null);
		meter.answer(answer({}), null);
		const usage = meter.usage(null);
		expect(usage.tokens).toBeNull();
		// What is whole stays: the requests, the models and the time.
		expect(usage.models).toEqual([{ provider: "faux", id: "faux-1", thinking: null, requests: 2 }]);
		expect(usage.modelMs).toBe(1000);
	});

	it("counts a request that failed before it wrote anything as a request with nothing to add", () => {
		const meter = new RunMeter();
		meter.answer(answer({}, { stopReason: "error", errorMessage: "529 overloaded", content: [] }), null);
		meter.answer(answer({ input: 10, output: 5 }), null);
		expect(meter.usage(null)).toMatchObject({
			models: [{ requests: 2 }],
			tokens: { input: 10, output: 5, total: 15 },
		});
		// A stopped answer wrote something the provider never counted.
		meter.answer(answer({}, { stopReason: "aborted" }), null);
		expect(meter.usage(null).tokens).toBeNull();
	});

	it("says the provider reported the cost only when it reported every request's", () => {
		const billed = new RunMeter();
		billed.answer(answer({ input: 1, output: 1, cost: cost(0.1, true) }), null);
		billed.answer(answer({ input: 1, output: 1, cost: cost(0.2, true) }), null);
		expect(billed.usage(null).tokens).toMatchObject({ cost: expect.closeTo(0.3), costReported: true });
		billed.answer(answer({ input: 1, output: 1, cost: cost(0.1, false) }), null);
		expect(billed.usage(null).tokens).toMatchObject({ cost: expect.closeTo(0.4), costReported: false });
	});

	it("leaves reasoning out when no request reported it, and the times out when an old message has none", () => {
		const meter = new RunMeter();
		meter.begin(100);
		meter.answer(answer({ input: 5, output: 5 }), null);
		expect(meter.usage(null)).toMatchObject({ wallMs: 1400, modelMs: 500, tokens: { reasoning: null } });
		// A message from before the SDK timed responses: its request's start is all that is known.
		meter.answer(answer({ input: 5, output: 5 }, { timestamp: 3000, durationMs: undefined }), null);
		expect(meter.usage(null)).toMatchObject({ wallMs: null, modelMs: null, firstTokenMs: null });
		// A run that ended in this app run ended when it settled.
		expect(meter.usage(4000).wallMs).toBe(3900);
	});
});
