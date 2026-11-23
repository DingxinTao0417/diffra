// Pushes one stream's events to the windows subscribed to it, numbered so that a subscriber's
// snapshot and the live events after it line up without gaps or repeats.
import { CHANNEL_EVENT } from "../shared/channels.ts";
import type { StreamKey, StreamMessage, StreamName, Streams } from "../shared/ipc.ts";

/** The part of a WebContents a stream needs. */
export interface StreamTarget {
	id: number;
	send(channel: string, message: unknown): void;
	once(event: "destroyed", listener: () => void): void;
}

/** One stream instance, for example the `window` stream of one window or the `session` stream of one session. */
export class Stream<S extends StreamName> {
	private readonly name: S;
	private readonly key: StreamKey<S>;
	private readonly read: () => Streams[S]["snapshot"];
	private readonly onFollowed: ((followed: boolean) => void) | undefined;
	// A window may subscribe again before an earlier unsubscribe arrives (React remounts a component):
	// it keeps receiving until every subscription of it has ended.
	private readonly targets = new Map<number, { target: StreamTarget; subscriptions: number }>();
	// Targets whose "destroyed" listener is registered, so resubscribing never adds a second one.
	private readonly watched = new Set<number>();
	private seq = 0;

	/** `onFollowed` hears when the first window starts following the stream and when the last one stops. */
	constructor(
		name: S,
		key: StreamKey<S>,
		read: () => Streams[S]["snapshot"],
		onFollowed?: (followed: boolean) => void,
	) {
		this.name = name;
		this.key = key;
		this.read = read;
		this.onFollowed = onFollowed;
	}

	/** Adds a subscription of the target and returns the current snapshot with the number of the last event it includes. */
	subscribe(target: StreamTarget): { seq: number; snapshot: Streams[S]["snapshot"] } {
		const entry = this.targets.get(target.id);
		if (entry) entry.subscriptions += 1;
		else this.targets.set(target.id, { target, subscriptions: 1 });
		if (!this.watched.has(target.id)) {
			this.watched.add(target.id);
			target.once("destroyed", () => {
				this.watched.delete(target.id);
				if (this.targets.delete(target.id) && this.targets.size === 0) this.onFollowed?.(false);
			});
		}
		// Before the snapshot is read, so it already says what following started (a watched folder).
		if (!entry && this.targets.size === 1) this.onFollowed?.(true);
		return { seq: this.seq, snapshot: this.read() };
	}

	/** Whether some window follows this stream. */
	get hasSubscribers(): boolean {
		return this.targets.size > 0;
	}

	/** Whether the window with this WebContents id follows this stream. */
	follows(targetId: number): boolean {
		return this.targets.has(targetId);
	}

	/** Ends one subscription of a target; the target stops receiving when it has none left. */
	unsubscribe(targetId: number): void {
		const entry = this.targets.get(targetId);
		if (!entry) return;
		entry.subscriptions -= 1;
		if (entry.subscriptions > 0) return;
		this.targets.delete(targetId);
		if (this.targets.size === 0) this.onFollowed?.(false);
	}

	/** Numbers the event and sends it to every subscribed target, once per target. */
	publish(event: Streams[S]["event"]): void {
		this.seq += 1;
		const message: StreamMessage<S> = { stream: this.name, key: this.key, seq: this.seq, event };
		for (const { target } of this.targets.values()) target.send(CHANNEL_EVENT, message);
	}
}
