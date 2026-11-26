// Stores fed by main's streams, read in components with useSyncExternalStore. A store follows its stream
// while some component reads it and stops when the last one unmounts; it holds no state while stopped.
import { useEffect, useRef, useSyncExternalStore } from "react";
import type { PackageTask } from "../shared/extensions.ts";
import type { AppCommand, DesktopSettings, StreamKey, StreamName, Streams, WorkspacesSnapshot } from "../shared/ipc.ts";
import type { ModelsSnapshot, SignInState } from "../shared/models.ts";
import type { ServersView } from "../shared/servers.ts";
import {
	applySessionEvent,
	applySideTaskEvent,
	applySubagentEvent,
	COMMAND_OUTPUT_LIMIT,
	itemKey,
	type SessionSnapshot,
	type SideTaskSnapshot,
	type SubagentLog,
} from "../shared/session.ts";
import type { UpdateState } from "../shared/support.ts";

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

const packages = new StreamStore("packages", null, (_state, event) => event);

/** The package install, update or removal that runs or ran last; null until main has sent it. */
export function usePackageTask(): PackageTask | null {
	return useSyncExternalStore(packages.subscribe, packages.getSnapshot);
}

const update = new StreamStore("update", null, (_state, event) => event);

/** Where the app's own update stands; null until main has sent it. */
export function useUpdate(): UpdateState | null {
	return useSyncExternalStore(update.subscribe, update.getSnapshot);
}

const servers = new StreamStore("servers", null, (_state, event) => event);

/** The SSH servers with their states and the questions their connections ask; null until sent. */
export function useServers(): ServersView | null {
	return useSyncExternalStore(servers.subscribe, servers.getSnapshot);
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
	return useKeyed(signIns, "signIn", id, (_state, event) => event);
}

const subagents = new Map<string, StreamStore<"subagent">>();

/** A subagent's task, calls and answer; null until main has sent them. */
export function useSubagent(sessionId: string, agentId: string): SubagentLog | null {
	return useKeyed(subagents, "subagent", itemKey(sessionId, agentId), applySubagentEvent);
}

const commandOutputs = new Map<string, StreamStore<"output">>();

/** The recent output of a background command; follows it only while the output is open. */
export function useCommandOutput(sessionId: string, commandId: string): string | null {
	return useKeyed(commandOutputs, "output", itemKey(sessionId, commandId), (text, chunk) =>
		(text + chunk).slice(-COMMAND_OUTPUT_LIMIT),
	);
}

const sideTasks = new Map<string, StreamStore<"side">>();

/** A session's side task; null until main has sent it. */
export function useSideTask(sessionId: string): SideTaskSnapshot | null {
	return useKeyed(sideTasks, "side", sessionId, applySideTaskEvent);
}

// One store per key, kept for later readers; a store holds no state while nobody reads it.
function useKeyed<S extends "signIn" | "subagent" | "side" | "output">(
	stores: Map<string, StreamStore<S>>,
	stream: S,
	key: StreamKey<S> & string,
	reduce: (state: Streams[S]["snapshot"], event: Streams[S]["event"]) => Streams[S]["snapshot"],
): Streams[S]["snapshot"] | null {
	let store = stores.get(key);
	if (!store) {
		store = new StreamStore(stream, key, reduce);
		stores.set(key, store);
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
