// Stores fed by main's streams, read in components with useSyncExternalStore. A store follows its stream
// while some component reads it and stops when the last one unmounts; it holds no state while stopped.
import { useEffect, useRef, useSyncExternalStore } from "react";
import type { AppCommand, DesktopSettings, StreamKey, StreamName, Streams, WorkspacesSnapshot } from "../shared/ipc.ts";
import type { ModelsSnapshot, SignInState } from "../shared/models.ts";
import { applySessionEvent, type SessionSnapshot } from "../shared/session.ts";

type Snapshot<S extends StreamName> = Streams[S]["snapshot"];

class StreamStore<S extends StreamName> {
	private readonly stream: S;
	private readonly key: StreamKey<S>;
	private readonly reduce: (state: Snapshot<S>, event: Streams[S]["event"]) => Snapshot<S>;
	private readonly listeners = new Set<() => void>();
	private state: Snapshot<S> | null = null;
	// Each start gets a number, so updates and unsubscribers of an earlier start are dropped.
	private generation = 0;
	private stop: (() => void) | undefined;

	constructor(stream: S, key: StreamKey<S>, reduce: (state: Snapshot<S>, event: Streams[S]["event"]) => Snapshot<S>) {
		this.stream = stream;
		this.key = key;
		this.reduce = reduce;
	}

	readonly subscribe = (listener: () => void): (() => void) => {
		this.listeners.add(listener);
		if (this.listeners.size === 1) this.start();
		return () => {
			this.listeners.delete(listener);
			if (this.listeners.size === 0) this.end();
		};
	};

	readonly getSnapshot = (): Snapshot<S> | null => this.state;

	private start(): void {
		this.generation += 1;
		const generation = this.generation;
		window.diffra
			.subscribe(this.stream, this.key, (update) => {
				if (generation !== this.generation) return;
				// The bridge delivers the snapshot before any event, so state is set when an event arrives.
				this.state = update.kind === "snapshot" ? update.snapshot : this.reduce(this.state!, update.event);
				for (const listener of this.listeners) listener();
			})
			.then((unsubscribe) => {
				if (generation === this.generation) this.stop = unsubscribe;
				else unsubscribe();
			})
			.catch((error: unknown) => console.error(`The ${this.stream} stream failed`, error));
	}

	private end(): void {
		this.generation += 1;
		this.stop?.();
		this.stop = undefined;
		this.state = null;
	}
}

const workspaces = new StreamStore("workspaces", null, (_state, event) => event);

/** The workspaces and open sessions; null until main has sent them. */
export function useWorkspaces(): WorkspacesSnapshot | null {
	return useSyncExternalStore(workspaces.subscribe, workspaces.getSnapshot);
}

const models = new StreamStore("models", null, (_state, event) => event);

/** Providers, available models, model defaults and custom providers; null until main has sent them. */
export function useModels(): ModelsSnapshot | null {
	return useSyncExternalStore(models.subscribe, models.getSnapshot);
}

const settings = new StreamStore("settings", null, (_state, event) => event);

/** The desktop's own settings, such as the transcript detail level; null until main has sent them. */
export function useDesktopSettings(): DesktopSettings | null {
	return useSyncExternalStore(settings.subscribe, settings.getSnapshot);
}

const sessions = new Map<string, StreamStore<"session">>();
// What a component that shows no session reads: nothing, and it never changes.
const noSession = { subscribe: () => () => {}, getSnapshot: () => null };

/** One session's transcript, run state, queue, model and thinking level; null until main has sent them. */
export function useSession(id: string | null): SessionSnapshot | null {
	let store = id === null ? undefined : sessions.get(id);
	if (id !== null && !store) {
		store = new StreamStore("session", id, applySessionEvent);
		sessions.set(id, store);
	}
	const source = store ?? noSession;
	return useSyncExternalStore(source.subscribe, source.getSnapshot);
}

const signIns = new Map<string, StreamStore<"signIn">>();

/** The state of one sign-in that main runs; null until main has sent it. */
export function useSignIn(id: string): SignInState | null {
	let store = signIns.get(id);
	if (!store) {
		store = new StreamStore("signIn", id, (_state, event) => event);
		signIns.set(id, store);
	}
	return useSyncExternalStore(store.subscribe, store.getSnapshot);
}

/** Calls `onCommand` with each command the menu sends to this window. */
export function useCommands(onCommand: (command: AppCommand) => void): void {
	const handler = useRef(onCommand);
	handler.current = onCommand;
	useEffect(() => {
		let stop: (() => void) | undefined;
		let unmounted = false;
		window.diffra
			.subscribe("commands", null, (update) => {
				if (update.kind === "event") handler.current(update.event);
			})
			.then((unsubscribe) => {
				if (unmounted) unsubscribe();
				else stop = unsubscribe;
			})
			.catch((error: unknown) => console.error("The commands stream failed", error));
		return () => {
			unmounted = true;
			stop?.();
		};
	}, []);
}
