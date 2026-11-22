import { describe, expect, it } from "vitest";
import { CHANNEL_EVENT } from "../shared/channels.ts";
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
		const stream = new Stream("window", () => state);
		const a = target(1);
		const b = target(2);
		expect(stream.subscribe(a.value)).toEqual({ seq: 0, snapshot: state });
		stream.subscribe(b.value);
		state = { focused: false, fullscreen: false };
		stream.publish(state);
		stream.publish({ focused: false, fullscreen: true });
		const expected = [
			{ stream: "window", seq: 1, event: { focused: false, fullscreen: false } },
			{ stream: "window", seq: 2, event: { focused: false, fullscreen: true } },
		];
		expect(a.sent).toEqual(expected);
		expect(b.sent).toEqual(expected);
	});

	it("gives a late subscriber the current snapshot with the last event number it covers", () => {
		let state: WindowState = { focused: true, fullscreen: false };
		const stream = new Stream("window", () => state);
		state = { focused: false, fullscreen: false };
		stream.publish(state);
		const late = target(1);
		expect(stream.subscribe(late.value)).toEqual({ seq: 1, snapshot: { focused: false, fullscreen: false } });
		expect(late.sent).toEqual([]);
	});

	it("stops sending after unsubscribe and after the target is destroyed", () => {
		const stream = new Stream("window", () => ({ focused: true, fullscreen: false }));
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
		const stream = new Stream("window", () => ({ focused: true, fullscreen: false }));
		const a = target(1);
		stream.subscribe(a.value);
		stream.subscribe(a.value);
		stream.publish({ focused: false, fullscreen: false });
		expect(a.sent).toHaveLength(1);
	});
});
