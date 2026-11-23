// The contract between renderer and main: request names with parameter schemas and result types,
// and the streams main pushes to windows (a snapshot first, then events numbered in order).
import { type Static, Type } from "typebox";
import type { SessionEvent, SessionSnapshot } from "./session.ts";

export type Platform = "win32" | "darwin" | "linux";
export type Language = "zh-CN" | "en";

const SessionId = Type.Object({ sessionId: Type.String({ minLength: 1 }) });
const SessionText = Type.Object({ sessionId: Type.String({ minLength: 1 }), text: Type.String({ minLength: 1 }) });

/** Parameter schemas, checked in main before any handler runs. */
export const requestSchemas = {
	"app.info": Type.Object({}),
	"app.menu": Type.Object({
		menu: Type.Union([Type.Literal("file"), Type.Literal("edit"), Type.Literal("view"), Type.Literal("help")]),
		x: Type.Number(),
		y: Type.Number(),
	}),
	"workspace.pickFolder": Type.Object({}),
	"session.create": Type.Object({ workspaceId: Type.String({ minLength: 1 }) }),
	/** Starts a run, or steers the run that is going on. */
	"session.prompt": SessionText,
	/** Queues a message for after the current run, or starts a run. */
	"session.followUp": SessionText,
	"session.abort": SessionId,
};

export type RequestName = keyof typeof requestSchemas;
export type RequestParams<N extends RequestName> = Static<(typeof requestSchemas)[N]>;

export interface AppInfo {
	version: string;
	platform: Platform;
	language: Language;
}

/** A folder the user opened; sessions run in it. */
export interface Workspace {
	id: string;
	folder: string;
	name: string;
}

export type SessionState = "idle" | "running" | "failed";

/** A session as the sidebar lists it. `title` is null until the first message. */
export interface SessionSummary {
	id: string;
	workspaceId: string;
	title: string | null;
	state: SessionState;
}

export interface WorkspacesSnapshot {
	workspaces: Workspace[];
	sessions: SessionSummary[];
}

/** What each request resolves to when it succeeds. */
export interface RequestResults {
	"app.info": AppInfo;
	"app.menu": null;
	/** The workspace for the chosen folder, or null when the dialog was cancelled. */
	"workspace.pickFolder": Workspace | null;
	"session.create": { sessionId: string };
	"session.prompt": null;
	"session.followUp": null;
	"session.abort": null;
}

export type RequestErrorCode = "unknown_request" | "bad_request" | "failed";

export type Response<T> = { kind: "ok"; value: T } | { kind: "error"; code: RequestErrorCode; message: string };

/** State of the window the renderer runs in. */
export interface WindowState {
	focused: boolean;
	fullscreen: boolean;
}

/** Key, snapshot and event types of each stream. A null key means one instance per window (`window`) or per app. */
export interface Streams {
	window: { key: null; snapshot: WindowState; event: WindowState };
	workspaces: { key: null; snapshot: WorkspacesSnapshot; event: WorkspacesSnapshot };
	session: { key: string; snapshot: SessionSnapshot; event: SessionEvent };
}

export type StreamName = keyof Streams;
export type StreamKey<S extends StreamName> = Streams[S]["key"];

/** One pushed event, numbered per stream instance so a subscriber can drop what its snapshot already covers. */
export interface StreamMessage<S extends StreamName> {
	stream: S;
	key: StreamKey<S>;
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
	subscribe<S extends StreamName>(
		stream: S,
		key: StreamKey<S>,
		onUpdate: (update: StreamUpdate<S>) => void,
	): Promise<() => void>;
}
