// The contract between renderer and main: request names with parameter schemas and result types,
// and the streams main pushes to windows (a snapshot first, then events numbered in order).
import { type Static, Type } from "typebox";

export type Platform = "win32" | "darwin" | "linux";
export type Language = "zh-CN" | "en";

/** Parameter schemas, checked in main before any handler runs. */
export const requestSchemas = {
	"app.info": Type.Object({}),
	"app.menu": Type.Object({
		menu: Type.Union([Type.Literal("file"), Type.Literal("edit"), Type.Literal("view"), Type.Literal("help")]),
		x: Type.Number(),
		y: Type.Number(),
	}),
};

export type RequestName = keyof typeof requestSchemas;
export type RequestParams<N extends RequestName> = Static<(typeof requestSchemas)[N]>;

export interface AppInfo {
	version: string;
	platform: Platform;
	language: Language;
}

/** What each request resolves to when it succeeds. */
export interface RequestResults {
	"app.info": AppInfo;
	"app.menu": null;
}

export type RequestErrorCode = "unknown_request" | "bad_request" | "failed";

export type Response<T> = { kind: "ok"; value: T } | { kind: "error"; code: RequestErrorCode; message: string };

/** State of the window the renderer runs in. */
export interface WindowState {
	focused: boolean;
	fullscreen: boolean;
}

/** Snapshot and event types of each stream. */
export interface Streams {
	window: { snapshot: WindowState; event: WindowState };
}

export type StreamName = keyof Streams;

/** One pushed event, numbered per stream so a subscriber can drop what its snapshot already covers. */
export interface StreamMessage<S extends StreamName> {
	stream: S;
	seq: number;
	event: Streams[S]["event"];
}

/** What a subscriber receives: the snapshot first, then every later event in order. */
export type StreamUpdate<S extends StreamName> =
	| { kind: "snapshot"; snapshot: Streams[S]["snapshot"] }
	| { kind: "event"; event: Streams[S]["event"] };

/** What the preload script exposes to the renderer as `window.diffra`. */
export interface DiffraBridge {
	platform: Platform;
	request<N extends RequestName>(name: N, params: RequestParams<N>): Promise<Response<RequestResults[N]>>;
	/** Resolves once the snapshot has been delivered; call the returned function to stop. */
	subscribe<S extends StreamName>(stream: S, onUpdate: (update: StreamUpdate<S>) => void): Promise<() => void>;
}
