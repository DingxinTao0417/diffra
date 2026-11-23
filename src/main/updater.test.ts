import { afterEach, describe, expect, it, vi } from "vitest";
import type { UpdateState } from "../shared/support.ts";
import { type UpdateClient, type UpdateFound, Updater } from "./updater.ts";

const FOUND: UpdateFound = { version: "0.2.1", notes: "Fixes Windows sandbox paths.", date: "2026-11-23" };

// A feed that offers `found`, downloads in the steps given and records installs.
function fakeClient(found: UpdateFound | null, steps = [0, 50, 100]) {
	const client = {
		installs: 0,
		check: vi.fn(async () => found),
		download: vi.fn(async (onProgress: (percent: number) => void) => {
			for (const step of steps) onProgress(step);
		}),
		install: () => {
			client.installs += 1;
		},
	} satisfies UpdateClient & { installs: number };
	return client;
}

function watch(client: UpdateClient | null, reason: "unpackaged" | "offline" | "platform" = "unpackaged") {
	const states: UpdateState[] = [];
	const updater = new Updater(client, reason, (state) => states.push(state));
	return { updater, states };
}

afterEach(() => {
	vi.useRealTimers();
});

describe("Updater", () => {
	it("stays unavailable without a client and checks nothing", async () => {
		const { updater, states } = watch(null, "offline");
		expect(updater.state).toEqual({ kind: "unavailable", reason: "offline" });
		await updater.check();
		expect(states).toEqual([]);
		expect(() => updater.install()).toThrow(/No update is ready/);
	});

	it("says when it checked and found nothing", async () => {
		const client = fakeClient(null);
		const { updater, states } = watch(client);
		expect(updater.state).toEqual({ kind: "idle", checkedAt: null });
		await updater.check(() => 1000);
		expect(states).toEqual([{ kind: "checking" }, { kind: "idle", checkedAt: 1000 }]);
		expect(client.download).not.toHaveBeenCalled();
	});

	it("downloads what it finds, with its progress, and is then ready to install", async () => {
		const client = fakeClient(FOUND);
		const { updater, states } = watch(client);
		await updater.check();
		expect(states).toEqual([
			{ kind: "checking" },
			{ kind: "downloading", version: "0.2.1", percent: 0, notes: FOUND.notes },
			{ kind: "downloading", version: "0.2.1", percent: 0, notes: FOUND.notes },
			{ kind: "downloading", version: "0.2.1", percent: 50, notes: FOUND.notes },
			{ kind: "downloading", version: "0.2.1", percent: 100, notes: FOUND.notes },
			{ kind: "ready", version: "0.2.1", notes: FOUND.notes, date: "2026-11-23" },
		]);
		// A ready update is not checked or downloaded again; installing it goes to the client.
		await updater.check();
		expect(client.check).toHaveBeenCalledTimes(1);
		updater.install();
		expect(client.installs).toBe(1);
	});

	it("reports a check or a download that fails, and checks again later", async () => {
		const failing = fakeClient(FOUND);
		failing.check.mockRejectedValueOnce(new Error("net::ERR_NAME_NOT_RESOLVED"));
		const { updater, states } = watch(failing);
		await updater.check(() => 5);
		expect(states.at(-1)).toEqual({ kind: "failed", message: "net::ERR_NAME_NOT_RESOLVED", checkedAt: 5 });
		failing.download.mockRejectedValueOnce(new Error("sha512 checksum mismatch"));
		await updater.check(() => 6);
		expect(states.at(-1)).toEqual({ kind: "failed", message: "sha512 checksum mismatch", checkedAt: 6 });
		await updater.check();
		expect(updater.state.kind).toBe("ready");
	});

	it("runs one check at a time", async () => {
		let release: (found: UpdateFound | null) => void = () => {};
		const client = fakeClient(null);
		client.check.mockImplementationOnce(
			() =>
				new Promise((resolve) => {
					release = resolve;
				}),
		);
		const { updater } = watch(client);
		const first = updater.check();
		await updater.check();
		release(null);
		await first;
		expect(client.check).toHaveBeenCalledTimes(1);
	});

	it("checks at start and then on its interval while automatic checks are on", async () => {
		vi.useFakeTimers();
		const client = fakeClient(null);
		const { updater } = watch(client);
		let enabled = true;
		updater.startAutomatic(() => enabled, 60_000);
		await vi.advanceTimersByTimeAsync(0);
		expect(client.check).toHaveBeenCalledTimes(1);
		await vi.advanceTimersByTimeAsync(60_000);
		expect(client.check).toHaveBeenCalledTimes(2);
		enabled = false;
		await vi.advanceTimersByTimeAsync(120_000);
		expect(client.check).toHaveBeenCalledTimes(2);
		updater.stop();
		enabled = true;
		await vi.advanceTimersByTimeAsync(120_000);
		expect(client.check).toHaveBeenCalledTimes(2);
	});
});
