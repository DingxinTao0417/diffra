// The decisions one session waits for, oldest first. Each request extensions make through the UI bridge
// opens a decision that windows see in the session stream; the first answer from any window settles it and
// closes it everywhere. A decision also closes with its default answer when it times out or its caller's
// signal aborts it (the run stopped), and all of them close when the session's runtime goes away. Whoever asked
// hears how it closed, for the record the conversation keeps of approvals.
import type { Decision, DecisionRequest } from "../shared/decisions.ts";
import type { DecisionAnswer } from "../shared/ipc.ts";

/** An answer that is not "dismiss". */
export type GivenAnswer = Exclude<DecisionAnswer, { kind: "dismiss" }>;

/** How to ask one request and turn the answers into what the extension's call resolves to. */
export interface DecisionSpec<T> {
	request: DecisionRequest;
	/** What the call resolves to when the decision is dismissed, times out or is aborted. */
	dismissed: T;
	/** Turns a window's answer into the call's result; throws when the answer does not fit the request. */
	settle(answer: GivenAnswer): T;
	/** Explains an approval's tool call; only tool-call approvals have it. */
	explain?: (options: { language: string; signal: AbortSignal }) => Promise<string>;
	/** Hears how the decision closed, once it did. */
	ended?: (end: DecisionEnd) => void;
}

/**
 * How a decision closed: a window answered it (Esc's dismiss too), nobody did before it timed out after `seconds`,
 * or its caller's signal or the session dropped it.
 */
export type DecisionEnd =
	| { kind: "answered"; answer: DecisionAnswer }
	| { kind: "timed-out"; seconds: number }
	| { kind: "dropped" };

/** What a decision changed, as session events. */
export type DecisionChange = { kind: "decision_open"; decision: Decision } | { kind: "decision_closed"; id: string };

interface Open {
	decision: Decision;
	answer(answer: DecisionAnswer): void;
	close(): void;
	explain: ((language: string) => Promise<string>) | undefined;
}

/** The open decisions of one session. */
export class DecisionQueue {
	private readonly onChange: (change: DecisionChange) => void;
	private readonly open = new Map<string, Open>();
	private nextId = 0;

	constructor(onChange: (change: DecisionChange) => void) {
		this.onChange = onChange;
	}

	/** The open decisions, oldest first. */
	list(): Decision[] {
		return [...this.open.values()].map((entry) => entry.decision);
	}

	/** Opens a decision and resolves with the answer, or with `dismissed` once it closes without one. */
	ask<T>(spec: DecisionSpec<T>, options: { signal?: AbortSignal; timeout?: number } = {}): Promise<T> {
		const { signal, timeout } = options;
		if (signal?.aborted) return Promise.resolve(spec.dismissed);
		this.nextId += 1;
		const id = `d${this.nextId}`;
		const decision: Decision = { ...spec.request, id, closesAt: timeout ? Date.now() + timeout : null };
		return new Promise<T>((resolve) => {
			// Aborted when the decision closes, so an explanation still on its way stops too.
			const closing = new AbortController();
			const finish = (result: T, end: DecisionEnd) => {
				if (!this.open.delete(id)) return;
				clearTimeout(timer);
				signal?.removeEventListener("abort", close);
				closing.abort();
				this.onChange({ kind: "decision_closed", id });
				spec.ended?.(end);
				resolve(result);
			};
			const close = () => finish(spec.dismissed, { kind: "dropped" });
			const timer = timeout
				? setTimeout(
						() => finish(spec.dismissed, { kind: "timed-out", seconds: Math.round(timeout / 1000) }),
						timeout,
					)
				: undefined;
			signal?.addEventListener("abort", close, { once: true });
			const explain = spec.explain;
			this.open.set(id, {
				decision,
				// settle() throws before anything closes when the answer does not fit.
				answer: (answer) =>
					finish(answer.kind === "dismiss" ? spec.dismissed : spec.settle(answer), { kind: "answered", answer }),
				close,
				explain: explain && ((language) => explain({ language, signal: closing.signal })),
			});
			this.onChange({ kind: "decision_open", decision });
		});
	}

	/** Settles an open decision with a window's answer. */
	answer(id: string, answer: DecisionAnswer): void {
		this.require(id).answer(answer);
	}

	/** Explains an open approval's tool call in `language`; rejects when it closes first. */
	explain(id: string, language: string): Promise<string> {
		const explain = this.require(id).explain;
		if (!explain) throw new Error("Only tool-call approvals can be explained.");
		return explain(language);
	}

	/** The open decision with `id`. */
	get(id: string): Decision {
		return this.require(id).decision;
	}

	/** Closes every open decision with its default answer. */
	dismissAll(): void {
		for (const entry of [...this.open.values()]) entry.close();
	}

	private require(id: string): Open {
		const entry = this.open.get(id);
		if (!entry) throw new Error("This decision is no longer open.");
		return entry;
	}
}
