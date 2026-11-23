// Exposes the typed bridge as `window.diffra`; the renderer never gets ipcRenderer itself.
import { contextBridge, type IpcRendererEvent, ipcRenderer } from "electron";
import { CHANNEL_EVENT, CHANNEL_REQUEST, CHANNEL_SUBSCRIBE, CHANNEL_UNSUBSCRIBE } from "../shared/channels.ts";
import type {
	DiffraBridge,
	Platform,
	StreamKey,
	StreamMessage,
	StreamName,
	Streams,
	StreamUpdate,
} from "../shared/ipc.ts";

/**
 * Listens before asking for the snapshot and holds events until it arrives. The subscriber then gets
 * the snapshot followed by only the events numbered after it: nothing is lost in between, nothing repeats.
 */
async function subscribe<S extends StreamName>(
	stream: S,
	key: StreamKey<S>,
	onUpdate: (update: StreamUpdate<S>) => void,
): Promise<() => void> {
	let last = -1;
	const held: StreamMessage<S>[] = [];
	const deliver = (message: StreamMessage<S>) => {
		if (message.seq <= last) return;
		last = message.seq;
		onUpdate({ kind: "event", event: message.event });
	};
	const listener = (_event: IpcRendererEvent, message: StreamMessage<S>) => {
		if (message.stream !== stream || message.key !== key) return;
		if (last < 0) held.push(message);
		else deliver(message);
	};
	ipcRenderer.on(CHANNEL_EVENT, listener);
	const { seq, snapshot } = (await ipcRenderer.invoke(CHANNEL_SUBSCRIBE, stream, key)) as {
		seq: number;
		snapshot: Streams[S]["snapshot"];
	};
	last = seq;
	onUpdate({ kind: "snapshot", snapshot });
	for (const message of held) deliver(message);
	return () => {
		ipcRenderer.removeListener(CHANNEL_EVENT, listener);
		ipcRenderer.send(CHANNEL_UNSUBSCRIBE, stream, key);
	};
}

const bridge: DiffraBridge = {
	// The sandboxed preload sees the real platform; the app targets these three.
	platform: process.platform as Platform,
	request: (name, params) => ipcRenderer.invoke(CHANNEL_REQUEST, { name, params }),
	subscribe,
};

contextBridge.exposeInMainWorld("diffra", bridge);
