import { afterEach, describe, expect, it, vi } from "vitest";
import { MachinePrompts } from "./machine-prompts.ts";

afterEach(() => {
	vi.useRealTimers();
});

const hostKey = { kind: "host-key", host: "example.com", keyType: "ssh-ed25519", fingerprint: "SHA256:abc" } as const;

describe("MachinePrompts", () => {
	it("lists an open question for windows and resolves with the first answer", async () => {
		const changes = vi.fn();
		const prompts = new MachinePrompts(changes, 60_000);
		const asked = prompts.ask("s1", "prod", { kind: "password", user: "me", host: "example.com", retry: false });
		const [open] = prompts.list();
		expect(open).toMatchObject({ serverId: "s1", serverName: "prod", ask: { kind: "password" } });
		prompts.answer(open?.id ?? "", { kind: "secret", value: "hunter2" });
		expect(await asked).toEqual({ kind: "secret", value: "hunter2" });
		expect(prompts.list()).toEqual([]);
		expect(changes).toHaveBeenCalledTimes(2);
		// A second window's answer comes too late.
		expect(() => prompts.answer(open?.id ?? "", { kind: "secret", value: "again" })).toThrow(/already answered/);
	});

	it("refuses an answer that does not fit the question", async () => {
		const prompts = new MachinePrompts(() => {}, 60_000);
		const asked = prompts.ask("s1", "prod", hostKey);
		const id = prompts.list()[0]?.id ?? "";
		expect(() => prompts.answer(id, { kind: "secret", value: "x" })).toThrow(/accepted or cancelled/);
		const questions = prompts.ask("s1", "prod", {
			kind: "keyboard-interactive",
			name: "",
			instructions: "",
			questions: [
				{ text: "a", echo: true },
				{ text: "b", echo: false },
			],
		});
		const second = prompts.list()[1]?.id ?? "";
		expect(() => prompts.answer(second, { kind: "answers", values: ["only one"] })).toThrow(/each of/);
		prompts.answer(id, { kind: "accept" });
		prompts.answer(second, { kind: "answers", values: ["1", "2"] });
		expect(await asked).toEqual({ kind: "accepted" });
		expect(await questions).toEqual({ kind: "answers", values: ["1", "2"] });
	});

	it("ends with cancelled on Cancel, on the signal, and for a server that disconnects", async () => {
		const prompts = new MachinePrompts(() => {}, 60_000);
		const byUser = prompts.ask("s1", "prod", hostKey);
		prompts.answer(prompts.list()[0]?.id ?? "", { kind: "cancel" });
		expect(await byUser).toEqual({ kind: "cancelled" });

		const controller = new AbortController();
		const bySignal = prompts.ask("s1", "prod", hostKey, controller.signal);
		controller.abort();
		expect(await bySignal).toEqual({ kind: "cancelled" });

		const kept = prompts.ask("s2", "other", hostKey);
		const byServer = prompts.ask("s1", "prod", hostKey);
		prompts.cancelFor("s1");
		expect(await byServer).toEqual({ kind: "cancelled" });
		expect(prompts.list().map(({ serverId }) => serverId)).toEqual(["s2"]);
		prompts.cancelFor("s2");
		await kept;
	});

	it("times out when nobody answers", async () => {
		vi.useFakeTimers();
		const prompts = new MachinePrompts(() => {}, 5000);
		const asked = prompts.ask("s1", "prod", hostKey);
		expect(prompts.list()[0]?.expiresAt).toBe(Date.now() + 5000);
		vi.advanceTimersByTime(5000);
		expect(await asked).toEqual({ kind: "timeout" });
		expect(prompts.list()).toEqual([]);
	});
});
