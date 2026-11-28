import { describe, expect, it, vi } from "vitest";
import { CHANNEL_EVENT } from "../shared/channels.ts";
import { NO_DESIGNS } from "../shared/design.ts";
import type { WindowState } from "../shared/ipc.ts";
import { Stream, type StreamTarget } from "./streams.ts";

function target(id: number) {
	const sent: unknown[] = [];
	let destroyed = () => {};
	const value: StreamTarget = {
		id,
		send: (channel, message) => {
			expect(channel).toBe(CHANNEL_EVENT);
			sent.push(message);
		},
		once: (_event, listener) => {
			destroyed = listener;
		},
	};
	return { value, sent, destroy: () => destroyed() };
}

describe("Stream", () => {
	it("numbers events in order and sends them to every subscriber", () => {
		let state: WindowState = { focused: true, fullscreen: false };
		const stream = new Stream("window", null, () => state);
		const a = target(1);
		const b = target(2);
		expect(stream.subscribe(a.value)).toEqual({ seq: 0, snapshot: state });
		stream.subscribe(b.value);
		state = { focused: false, fullscreen: false };
		stream.publish(state);
		stream.publish({ focused: false, fullscreen: true });
		const expected = [
			{ stream: "window", key: null, seq: 1, event: { focused: false, fullscreen: false } },
			{ stream: "window", key: null, seq: 2, event: { focused: false, fullscreen: true } },
		];
		expect(a.sent).toEqual(expected);
		expect(b.sent).toEqual(expected);
	});

	it("gives a late subscriber the current snapshot with the last event number it covers", () => {
		let state: WindowState = { focused: true, fullscreen: false };
		const stream = new Stream("window", null, () => state);
		state = { focused: false, fullscreen: false };
		stream.publish(state);
		const late = target(1);
		expect(stream.subscribe(late.value)).toEqual({ seq: 1, snapshot: { focused: false, fullscreen: false } });
		expect(late.sent).toEqual([]);
	});

	it("stops sending after unsubscribe and after the target is destroyed", () => {
		const stream = new Stream("window", null, () => ({ focused: true, fullscreen: false }));
		const a = target(1);
		const b = target(2);
		stream.subscribe(a.value);
		stream.subscribe(b.value);
		stream.unsubscribe(1);
		b.destroy();
		stream.publish({ focused: false, fullscreen: false });
		expect(a.sent).toEqual([]);
		expect(b.sent).toEqual([]);
	});

	it("subscribing twice does not send events twice", () => {
		const stream = new Stream("window", null, () => ({ focused: true, fullscreen: false }));
		const a = target(1);
		stream.subscribe(a.value);
		stream.subscribe(a.value);
		stream.publish({ focused: false, fullscreen: false });
		expect(a.sent).toHaveLength(1);
	});

	// React's StrictMode (and a quick remount) subscribes again before the first unsubscribe arrives.
	it("keeps sending to a window until each of its subscriptions has ended", () => {
		const stream = new Stream("window", null, () => ({ focused: true, fullscreen: false }));
		const a = target(1);
		const once = vi.spyOn(a.value, "once");
		stream.subscribe(a.value);
		stream.subscribe(a.value);
		stream.unsubscribe(1);
		stream.publish({ focused: false, fullscreen: false });
		expect(a.sent).toHaveLength(1);
		stream.unsubscribe(1);
		stream.subscribe(a.value);
		stream.unsubscribe(1);
		stream.publish({ focused: true, fullscreen: false });
		expect(a.sent).toHaveLength(1);
		expect(once).toHaveBeenCalledTimes(1);
	});

	it("says when the first window starts following and the last one stops, before the snapshot is read", () => {
		const heard: string[] = [];
		const stream = new Stream(
			"files",
			"s-1",
			() => {
				heard.push("read");
				return { folder: "/project", watching: true };
			},
			(followed) => heard.push(followed ? "followed" : "left"),
		);
		const a = target(1);
		const b = target(2);
		stream.subscribe(a.value);
		stream.subscribe(a.value);
		stream.subscribe(b.value);
		expect(heard).toEqual(["followed", "read", "read", "read"]);
		stream.unsubscribe(1);
		stream.unsubscribe(1);
		expect(heard.at(-1)).toBe("read");
		b.destroy();
		expect(heard.at(-1)).toBe("left");
		stream.subscribe(a.value);
		stream.unsubscribe(1);
		expect(heard.slice(-3)).toEqual(["followed", "read", "left"]);
	});

	it("tags messages with the instance's key, so one renderer can follow several sessions", () => {
		const snapshot = {
			items: [],
			running: false,
			activity: { kind: "idle" as const },
			runActivity: { kind: "none" as const },
			queue: { steering: [], followUp: [] },
			model: null,
			thinking: "off" as const,
			decisions: [],
			approval: { mode: "yolo" as const, prePlanMode: null, trusted: true },
			movedTo: null,
			panel: { shown: false, tabs: [], active: null, unseen: [], poppedOut: false },
			statuses: [],
			widgets: [],
			commands: [],
			usage: null,
			comments: [],
			terminals: { tabs: [], active: null, unseen: [] },
			browser: { tabs: [], active: null, servers: [], launch: { kind: "missing" as const } },
			files: { open: [] },
			goal: { kind: "none" as const },
			loops: { kind: "off" as const, reason: "extension" as const },
			designs: NO_DESIGNS,
			sources: [],
		};
		const stream = new Stream("session", "s-1", () => snapshot);
		const a = target(1);
		stream.subscribe(a.value);
		stream.publish({ kind: "run", running: true });
		expect(a.sent).toEqual([{ stream: "session", key: "s-1", seq: 1, event: { kind: "run", running: true } }]);
	});
});
