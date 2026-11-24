import { afterEach, describe, expect, it, vi } from "vitest";
import { type DecisionChange, DecisionQueue, type DecisionSpec } from "./decisions.ts";

function queue() {
	const changes: DecisionChange[] = [];
	return { decisions: new DecisionQueue((change) => changes.push(change)), changes };
}

// A select that resolves to the picked option, or undefined when dismissed.
function select(title: string, options: string[]): DecisionSpec<string | undefined> {
	return {
		request: { kind: "select", title, options },
		dismissed: undefined,
		settle: (answer) => {
			if (answer.kind !== "select" || !options.includes(answer.value)) throw new Error("misfit");
			return answer.value;
		},
	};
}

afterEach(() => {
	vi.useRealTimers();
});

describe("DecisionQueue", () => {
	it("opens decisions in order and settles one with a window's answer", async () => {
		const { decisions, changes } = queue();
		const first = decisions.ask(select("First?", ["a", "b"]));
		const second = decisions.ask(select("Second?", ["c"]));
		expect(decisions.list().map((decision) => decision.kind === "select" && decision.title)).toEqual([
			"First?",
			"Second?",
		]);
		const [one, two] = decisions.list();
		decisions.answer(one?.id ?? "", { kind: "select", value: "b" });
		await expect(first).resolves.toBe("b");
		expect(decisions.list()).toEqual([two]);
		expect(changes).toEqual([
			{
				kind: "decision_open",
				decision: { kind: "select", title: "First?", options: ["a", "b"], id: one?.id, closesAt: null },
			},
			{ kind: "decision_open", decision: two },
			{ kind: "decision_closed", id: one?.id },
		]);
		decisions.answer(two?.id ?? "", { kind: "dismiss" });
		await expect(second).resolves.toBeUndefined();
	});

	it("keeps a decision open when an answer does not fit it, and refuses answers to closed ones", async () => {
		const { decisions } = queue();
		const pending = decisions.ask(select("Pick", ["a"]));
		const id = decisions.list()[0]?.id ?? "";
		expect(() => decisions.answer(id, { kind: "select", value: "z" })).toThrow("misfit");
		expect(() => decisions.answer(id, { kind: "confirm", confirmed: true })).toThrow("misfit");
		expect(decisions.list()).toHaveLength(1);
		decisions.answer(id, { kind: "select", value: "a" });
		await expect(pending).resolves.toBe("a");
		expect(() => decisions.answer(id, { kind: "select", value: "a" })).toThrow("no longer open");
	});

	it("closes a timed decision with its default answer and says when it will", async () => {
		vi.useFakeTimers({ now: 1_000 });
		const { decisions, changes } = queue();
		const pending = decisions.ask(select("Soon", ["a"]), { timeout: 5_000 });
		expect(decisions.list()[0]?.closesAt).toBe(6_000);
		vi.advanceTimersByTime(5_000);
		await expect(pending).resolves.toBeUndefined();
		expect(decisions.list()).toEqual([]);
		expect(changes.at(-1)).toMatchObject({ kind: "decision_closed" });
	});

	it("tells the asker how a decision closed: answered, timed out, or dropped", async () => {
		vi.useFakeTimers();
		const { decisions } = queue();
		const ends: unknown[] = [];
		const spec = { ...select("Pick", ["a"]), ended: (end: unknown) => ends.push(end) };
		const answered = decisions.ask(spec);
		decisions.answer(decisions.list()[0]?.id ?? "", { kind: "select", value: "a" });
		await answered;
		const timed = decisions.ask(spec, { timeout: 2_400 });
		vi.advanceTimersByTime(2_400);
		await timed;
		const dropped = decisions.ask(spec);
		decisions.dismissAll();
		await dropped;
		expect(ends).toEqual([
			{ kind: "answered", answer: { kind: "select", value: "a" } },
			{ kind: "timed-out", seconds: 2 },
			{ kind: "dropped" },
		]);
	});

	it("closes when the caller's signal aborts, and never opens with an aborted one", async () => {
		const { decisions, changes } = queue();
		const controller = new AbortController();
		const pending = decisions.ask(select("Run", ["a"]), { signal: controller.signal });
		controller.abort();
		await expect(pending).resolves.toBeUndefined();
		expect(decisions.list()).toEqual([]);
		const changed = changes.length;
		await expect(decisions.ask(select("Late", ["a"]), { signal: controller.signal })).resolves.toBeUndefined();
		expect(changes).toHaveLength(changed);
	});

	it("dismisses every open decision", async () => {
		const { decisions } = queue();
		const all = [decisions.ask(select("One", ["a"])), decisions.ask(select("Two", ["a"]))];
		decisions.dismissAll();
		await expect(Promise.all(all)).resolves.toEqual([undefined, undefined]);
		expect(decisions.list()).toEqual([]);
	});

	it("explains in the given language and stops the explanation when the decision closes", async () => {
		const { decisions } = queue();
		let seen: { language: string; signal: AbortSignal } | undefined;
		const spec: DecisionSpec<string | undefined> = {
			...select("Run it?", ["yes"]),
			explain: (options) => {
				seen = options;
				return Promise.resolve("It lists files.");
			},
		};
		decisions.ask(spec);
		const id = decisions.list()[0]?.id ?? "";
		await expect(decisions.explain(id, "Simplified Chinese")).resolves.toBe("It lists files.");
		expect(seen?.language).toBe("Simplified Chinese");
		expect(seen?.signal.aborted).toBe(false);
		decisions.answer(id, { kind: "dismiss" });
		expect(seen?.signal.aborted).toBe(true);

		decisions.ask(select("No explain", ["a"]));
		expect(() => decisions.explain(decisions.list()[0]?.id ?? "", "English")).toThrow("tool-call");
	});
});
