// The questions a machine asks the user while it connects (an unknown host's key, a key's passphrase, a password,
// keyboard-interactive questions): main opens one, every window that follows the servers stream shows it, the first
// answer wins, and the connection waits for it until it times out or is cancelled. Answers go straight to the
// connection that asked and are never kept or logged.
import { randomUUID } from "node:crypto";
import type { MachinePrompt, PromptAnswer, PromptAsk } from "../shared/servers.ts";

/** How a question ended: answered, cancelled (by the user or the connection giving up), or timed out. */
export type PromptReply =
	| { kind: "accepted" }
	| { kind: "secret"; value: string }
	| { kind: "answers"; values: string[] }
	| { kind: "cancelled" }
	| { kind: "timeout" };

interface OpenPrompt {
	prompt: MachinePrompt;
	finish: (reply: PromptReply) => void;
}

/** The open questions of every machine. */
export class MachinePrompts {
	private readonly open = new Map<string, OpenPrompt>();
	private readonly onChange: () => void;
	private readonly timeoutMs: number;

	constructor(onChange: () => void, timeoutMs: number) {
		this.onChange = onChange;
		this.timeoutMs = timeoutMs;
	}

	/** The open questions, oldest first. */
	list(): MachinePrompt[] {
		return [...this.open.values()].map(({ prompt }) => prompt);
	}

	/** Asks the user; resolves once answered, cancelled through `signal`, or timed out. */
	ask(serverId: string, serverName: string, ask: PromptAsk, signal?: AbortSignal): Promise<PromptReply> {
		return new Promise((resolve) => {
			const id = randomUUID();
			const finish = (reply: PromptReply) => {
				if (!this.open.delete(id)) return;
				clearTimeout(timer);
				signal?.removeEventListener("abort", onAbort);
				resolve(reply);
				this.onChange();
			};
			const onAbort = () => finish({ kind: "cancelled" });
			const timer = setTimeout(() => finish({ kind: "timeout" }), this.timeoutMs);
			this.open.set(id, {
				prompt: { id, serverId, serverName, ask, expiresAt: Date.now() + this.timeoutMs },
				finish,
			});
			if (signal?.aborted) {
				onAbort();
				return;
			}
			signal?.addEventListener("abort", onAbort, { once: true });
			this.onChange();
		});
	}

	/** Trust boundary: a window's answer; it must fit the question (a host key takes Accept, a password a secret). */
	answer(promptId: string, answer: PromptAnswer): void {
		const open = this.open.get(promptId);
		if (!open) throw new Error("This question was already answered or has closed.");
		if (answer.kind === "cancel") {
			open.finish({ kind: "cancelled" });
			return;
		}
		const { ask } = open.prompt;
		switch (ask.kind) {
			case "host-key":
				if (answer.kind !== "accept") throw new Error("A host key is accepted or cancelled.");
				open.finish({ kind: "accepted" });
				return;
			case "passphrase":
			case "password":
				if (answer.kind !== "secret") throw new Error("This question takes a secret.");
				open.finish({ kind: "secret", value: answer.value });
				return;
			case "keyboard-interactive":
				if (answer.kind !== "answers" || answer.values.length !== ask.questions.length) {
					throw new Error("Answer each of the server's questions.");
				}
				open.finish({ kind: "answers", values: answer.values });
				return;
		}
	}

	/** Cancels the open questions of one server, as when it disconnects. */
	cancelFor(serverId: string): void {
		for (const { prompt, finish } of [...this.open.values()]) {
			if (prompt.serverId === serverId) finish({ kind: "cancelled" });
		}
	}
}
