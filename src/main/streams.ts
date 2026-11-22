// Pushes one stream's events to the windows subscribed to it, numbered so that a subscriber's
// snapshot and the live events after it line up without gaps or repeats.
import { CHANNEL_EVENT } from "../shared/channels.ts";
import type { StreamMessage, StreamName, Streams } from "../shared/ipc.ts";

/** The part of a WebContents a stream needs. */
export interface StreamTarget {
	id: number;
	send(channel: string, message: unknown): void;
	once(event: "destroyed", listener: () => void): void;
}

/** One stream instance, for example the `window` stream of one window. */
export class Stream<S extends StreamName> {
	private readonly name: S;
	private readonly read: () => Streams[S]["snapshot"];
	private readonly targets = new Map<number, StreamTarget>();
	private seq = 0;

	constructor(name: S, read: () => Streams[S]["snapshot"]) {
		this.name = name;
		this.read = read;
	}

	/** Adds a target and returns the current snapshot with the number of the last event it includes. */
	subscribe(target: StreamTarget): { seq: number; snapshot: Streams[S]["snapshot"] } {
		if (!this.targets.has(target.id)) {
			this.targets.set(target.id, target);
			target.once("destroyed", () => this.targets.delete(target.id));
		}
		return { seq: this.seq, snapshot: this.read() };
	}

	/** Stops sending to a target. */
	unsubscribe(targetId: number): void {
		this.targets.delete(targetId);
	}

	/** Numbers the event and sends it to every subscribed target. */
	publish(event: Streams[S]["event"]): void {
		this.seq += 1;
		const message: StreamMessage<S> = { stream: this.name, seq: this.seq, event };
		for (const target of this.targets.values()) target.send(CHANNEL_EVENT, message);
	}
}
