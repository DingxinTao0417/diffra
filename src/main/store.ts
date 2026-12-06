// The desktop's own state (settings the CLI does not share, workspaces, window layout) in one versioned
// JSON file. Writes go to a temp file that is renamed into place, so a crash never leaves half a file.
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { type Static, Type } from "typebox";
import { Compile } from "typebox/compile";
import { ServerSpecSchema, WorkspaceMachineSchema } from "../shared/servers.ts";
import {
	ACCENTS,
	APPEARANCES,
	CLOSE_ACTIONS,
	CODE_FONTS,
	ENTER_KEYS,
	QUESTION_TIMEOUTS,
	SEND_WHILE_RUNNING,
	UI_FONTS,
} from "../shared/settings.ts";
import {
	DateSchema,
	SubtaskSchema,
	TagSchema,
	TimeSchema,
	TODO_CONTENT_LIMIT,
	TODO_ID_PATTERN,
	TODO_PRIORITIES,
	TODO_TITLE_LIMIT,
} from "../shared/todos.ts";

const STATE_VERSION = 3;

// The settings after the language are unset until changed; app.ts fills in their defaults.
const Settings = Type.Object({
	language: Type.Union([Type.Literal("system"), Type.Literal("zh-CN"), Type.Literal("en")]),
	transcriptDetail: Type.Optional(
		Type.Union([Type.Literal("normal"), Type.Literal("thinking"), Type.Literal("verbose")]),
	),
	notifications: Type.Optional(Type.Boolean()),
	closeLastWindow: Type.Optional(Type.Enum([...CLOSE_ACTIONS])),
	appearance: Type.Optional(Type.Enum([...APPEARANCES])),
	accent: Type.Optional(Type.Enum([...ACCENTS])),
	uiFont: Type.Optional(Type.Enum([...UI_FONTS])),
	codeFont: Type.Optional(Type.Enum([...CODE_FONTS])),
	sendWhileRunning: Type.Optional(Type.Enum([...SEND_WHILE_RUNNING])),
	enterKey: Type.Optional(Type.Enum([...ENTER_KEYS])),
	autoUpdate: Type.Optional(Type.Boolean()),
	questionTimeout: Type.Optional(Type.Enum([...QUESTION_TIMEOUTS])),
	editor: Type.Optional(Type.String({ maxLength: 1000 })),
	/** First-run setup was finished or skipped; it never shows again. */
	onboarded: Type.Optional(Type.Boolean()),
});

const WindowBounds = Type.Optional(
	Type.Object({
		x: Type.Number(),
		y: Type.Number(),
		width: Type.Number(),
		height: Type.Number(),
		maximized: Type.Boolean(),
	}),
);

const Workspace = Type.Object({
	id: Type.String({ minLength: 1 }),
	folder: Type.String({ minLength: 1 }),
	// Unset until the user names the workspace; the folder's name and a color from its id stand in.
	name: Type.Optional(Type.String({ minLength: 1 })),
	icon: Type.Optional(Type.String({ minLength: 1 })),
	color: Type.Optional(Type.String({ minLength: 1 })),
	/**
	 * Worktree folders sessions of this workspace ran in, so their sessions are listed with it; for the default
	 * workspace, the folders it had before Settings changed its folder.
	 */
	worktrees: Type.Optional(Type.Array(Type.String({ minLength: 1 }))),
	/** Sites Diffra's browser tools open in this workspace's sessions without asking ("Always for github.com"). */
	sites: Type.Optional(Type.Array(Type.String({ minLength: 1 }))),
	/** The built-in workspace of sessions started without a folder: one entry, made when the app starts. */
	default: Type.Optional(Type.Boolean()),
	/** Pinned projects come first in the sidebar. */
	pinned: Type.Optional(Type.Boolean()),
	/** When the project was archived; it and its sessions are listed only on Settings › Archived sessions. */
	archivedAt: Type.Optional(Type.Number()),
	/**
	 * A workspace on an SSH server: the machine and the POSIX folder there; `folder` is then the local folder that
	 * stands for it. Files from before it have none: their workspaces are on this machine.
	 */
	remote: Type.Optional(Type.Object({ machine: WorkspaceMachineSchema, path: Type.String({ minLength: 1 }) })),
});

const SessionFlags = Type.Object({
	pinned: Type.Optional(Type.Boolean()),
	pinnedInWorkspace: Type.Optional(Type.Boolean()),
	unread: Type.Optional(Type.Boolean()),
	archivedAt: Type.Optional(Type.Number()),
});

// The right panel's width, under `panel`; the widths earlier versions kept by pane kind stay in the file, unused.
// `devtools` is where the Browser pane docks DevTools and their size on each side; files from before it load as they are.
const PanelLayout = Type.Optional(
	Type.Object({
		widths: Type.Record(Type.String(), Type.Number()),
		devtools: Type.Optional(
			Type.Object({
				side: Type.Union([Type.Literal("right"), Type.Literal("bottom")]),
				width: Type.Optional(Type.Number()),
				height: Type.Optional(Type.Number()),
			}),
		),
	}),
);

// An SSH server the user added: an ssh config alias or a host.
const Server = Type.Object({
	id: Type.String({ minLength: 1 }),
	name: Type.String({ minLength: 1 }),
	spec: ServerSpecSchema,
});

// A todo of the Todos view; its title is unset until the model or the user wrote one.
const Todo = Type.Object({
	id: Type.String({ pattern: TODO_ID_PATTERN }),
	title: Type.Optional(Type.String({ minLength: 1, maxLength: TODO_TITLE_LIMIT })),
	content: Type.String({ maxLength: TODO_CONTENT_LIMIT }),
	doneAt: Type.Optional(Type.Number()),
	priority: Type.Enum([...TODO_PRIORITIES]),
	dueDate: Type.Optional(DateSchema),
	dueTime: Type.Optional(TimeSchema),
	tags: Type.Array(TagSchema),
	subtasks: Type.Array(SubtaskSchema),
	workspaceId: Type.Optional(Type.String({ minLength: 1 })),
	sessions: Type.Array(Type.String({ minLength: 1 })),
	createdAt: Type.Number(),
	updatedAt: Type.Number(),
});

const StateSchema = Type.Object({
	version: Type.Literal(STATE_VERSION),
	settings: Settings,
	window: WindowBounds,
	panel: PanelLayout,
	workspaces: Type.Array(Workspace),
	/** Desktop-only flags of sessions, by session id. */
	sessions: Type.Record(Type.String(), SessionFlags),
	/** SSH servers, in the order they were added; files from before them load without. */
	servers: Type.Optional(Type.Array(Server)),
	/** The Todos view's todos, newest last; files from before them load without. */
	todos: Type.Optional(Type.Array(Todo)),
});

// Earlier versions are read as the current one: version 1 (S0) had no workspaces, version 2 (S1) no
// workspace looks and no session flags.
const StateV1Schema = Type.Object({ version: Type.Literal(1), settings: Settings, window: WindowBounds });
const StateV2Schema = Type.Object({
	version: Type.Literal(2),
	settings: Settings,
	window: WindowBounds,
	workspaces: Type.Array(Type.Object({ id: Type.String({ minLength: 1 }), folder: Type.String({ minLength: 1 }) })),
});

export type DesktopState = Static<typeof StateSchema>;
export type LanguageSetting = DesktopState["settings"]["language"];
export type StoredWorkspace = DesktopState["workspaces"][number];
export type StoredSessionFlags = DesktopState["sessions"][string];
export type StoredServer = NonNullable<DesktopState["servers"]>[number];
export type StoredTodo = NonNullable<DesktopState["todos"]>[number];

/** How the file looked when the store opened it. */
export type StoreOpening =
	| { kind: "missing" }
	| { kind: "loaded" }
	| { kind: "newer"; version: number }
	| { kind: "invalid"; movedTo: string };

const validateState = Compile(StateSchema);
const validateStateV1 = Compile(StateV1Schema);
const validateStateV2 = Compile(StateV2Schema);
const validateRemote = Compile(Type.Object({ remote: Type.Object({ machine: Type.Object({ kind: Type.String() }) }) }));

function defaults(): DesktopState {
	return { version: STATE_VERSION, settings: { language: "system" }, workspaces: [], sessions: {} };
}

/** Reads and writes `desktop-state.json`. */
export class DesktopStore {
	readonly file: string;
	readonly opening: StoreOpening;
	private current: DesktopState;

	private constructor(file: string, state: DesktopState, opening: StoreOpening) {
		this.file = file;
		this.current = state;
		this.opening = opening;
	}

	/**
	 * Opens the file. A file written by a newer app is left untouched and this store never writes;
	 * an unreadable file is moved aside (kept, not deleted) and the store starts from defaults.
	 */
	static open(file: string, now = new Date()): DesktopStore {
		if (!existsSync(file)) return new DesktopStore(file, defaults(), { kind: "missing" });
		let parsed: unknown;
		try {
			parsed = JSON.parse(readFileSync(file, "utf8"));
		} catch {
			parsed = undefined;
		}
		// Trust boundary: the file may be edited by hand or written by another version.
		if (typeof parsed === "object" && parsed !== null && "version" in parsed) {
			const { version } = parsed;
			if (typeof version === "number" && version > STATE_VERSION) {
				return new DesktopStore(file, defaults(), { kind: "newer", version });
			}
		}
		// A workspace on a kind of machine this version does not have (an earlier version had one more) is left out,
		// so the rest of the file still loads; the next save drops it.
		if (typeof parsed === "object" && parsed !== null && "workspaces" in parsed && Array.isArray(parsed.workspaces)) {
			parsed = {
				...parsed,
				workspaces: parsed.workspaces.filter(
					(workspace: unknown) => !validateRemote.Check(workspace) || workspace.remote.machine.kind === "ssh",
				),
			};
		}
		if (validateState.Check(parsed)) return new DesktopStore(file, parsed, { kind: "loaded" });
		if (validateStateV2.Check(parsed)) {
			return new DesktopStore(file, { ...parsed, version: STATE_VERSION, sessions: {} }, { kind: "loaded" });
		}
		if (validateStateV1.Check(parsed)) {
			return new DesktopStore(
				file,
				{ ...parsed, version: STATE_VERSION, workspaces: [], sessions: {} },
				{ kind: "loaded" },
			);
		}
		const movedTo = `${file}.invalid-${now.toISOString().replace(/\D/g, "").slice(0, 14)}`;
		renameSync(file, movedTo);
		return new DesktopStore(file, defaults(), { kind: "invalid", movedTo });
	}

	get state(): DesktopState {
		return this.current;
	}

	/** Replaces the state and saves it, unless the file belongs to a newer version of the app. */
	update(change: (state: DesktopState) => DesktopState): void {
		this.current = change(this.current);
		if (this.opening.kind === "newer") return;
		const temp = `${this.file}.tmp`;
		writeFileSync(temp, `${JSON.stringify(this.current, null, "\t")}\n`);
		renameSync(temp, this.file);
	}
}
