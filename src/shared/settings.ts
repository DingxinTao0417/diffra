// The settings pages' data: the CLI's settings as the user's and a project's settings.json hold them (shown per
// scope and changed through the SDK's setters), the desktop's own settings, and what the Project trust,
// Instruction files, Subagents and Worktrees pages list.
import { type Static, type TSchema, Type } from "typebox";
import type { Language } from "./ipc.ts";

/** The settings pages, in the navigation's order; extensions, MCP servers and SSH servers are views of their own. */
export const SETTINGS_PAGES = [
	"general",
	"appearance",
	"archived",
	"models",
	"permissions",
	"trust",
	"subagents",
	"memory",
	"worktrees",
	"instructions",
	"hooks",
	"about",
	"report",
] as const;
export type SettingsPage = (typeof SETTINGS_PAGES)[number];

const QUEUE_MODES = ["one-at-a-time", "all"] as const;
export const DOUBLE_ESCAPE_ACTIONS = ["tree", "fork", "none"] as const;
export const MERMAID_MODES = ["off", "final", "streaming"] as const;
export const TRANSPORTS = ["auto", "sse", "websocket", "websocket-cached"] as const;
export const DEFAULT_TRUST = ["ask", "always", "never"] as const;
export type DefaultTrust = (typeof DEFAULT_TRUST)[number];

/**
 * The CLI settings the pages show, each with the values it may hold. Settings files are written by hand and the
 * SDK does not validate them, so main checks each value against its schema and shows a value that fails as unset.
 */
export const SHARED_SETTINGS = {
	steeringMode: Type.Enum([...QUEUE_MODES]),
	doubleEscapeAction: Type.Enum([...DOUBLE_ESCAPE_ACTIONS]),
	externalEditor: Type.String(),
	defaultTools: Type.Array(Type.String()),
	codemodeMode: Type.Enum(["on", "only"]),
	codemodeBudget: Type.Number(),
	fastModel: Type.String(),
	webSearch: Type.Boolean(),
	webSearchModel: Type.String(),
	webExtractor: Type.Boolean(),
	webSearchTimeoutMs: Type.Number(),
	webSearchMax: Type.Number(),
	sessionDir: Type.String(),
	compaction: Type.Boolean(),
	compactionPercent: Type.Integer({ minimum: 1, maximum: 100 }),
	branchSummarySkip: Type.Boolean(),
	imageResize: Type.Boolean(),
	blockImages: Type.Boolean(),
	mermaid: Type.Enum([...MERMAID_MODES]),
	cacheNotices: Type.Boolean(),
	transport: Type.Enum([...TRANSPORTS]),
	httpProxy: Type.String(),
	retry: Type.Boolean(),
	maxRetries: Type.Number(),
	idleTimeoutMs: Type.Union([Type.Number(), Type.Literal("disabled")]),
	shellPath: Type.String(),
	shellPrefix: Type.String(),
	analytics: Type.Boolean(),
	installTelemetry: Type.Boolean(),
	outputPad: Type.Union([Type.Literal(0), Type.Literal(1)]),
	theme: Type.String(),
	agentsBackground: Type.Boolean(),
	agentsDepth: Type.Number(),
	agentsParallel: Type.Number(),
	memoryAuto: Type.Boolean(),
	memoryDream: Type.Boolean(),
	memoryTurns: Type.Number(),
	memoryMinutes: Type.Number(),
	worktreeLinks: Type.Array(Type.String()),
	hideWorktree: Type.Boolean(),
	lsp: Type.Boolean(),
} satisfies Record<string, TSchema>;

export type SharedKey = keyof typeof SHARED_SETTINGS;
export type SharedValues = { [K in SharedKey]: Static<(typeof SHARED_SETTINGS)[K]> };

/** One setting in both files: what each holds (null when unset or invalid) and what the user's scope comes to. */
export interface ScopedSetting<T> {
	user: T | null;
	project: T | null;
	/** The user's value, or the CLI's default where the SDK has one; null when neither says. */
	value: T | null;
}

export type SharedSettings = { [K in SharedKey]: ScopedSetting<SharedValues[K]> };

/** The folder whose project settings a page shows, and whether they load there. */
export interface SettingsProjectFile {
	folder: string;
	/** Its `.diffra/settings.json`. */
	file: string;
	/** Sessions in the folder load its project settings. */
	trusted: boolean;
	/** The folder has a saved trust decision, its own or a parent's. */
	decided: boolean;
}

/** What the General, Appearance, Subagents, Memory and Worktrees pages read from the CLI's settings. */
export interface SharedSettingsView {
	settings: SharedSettings;
	userFile: string;
	project: SettingsProjectFile | null;
	/** The editor Open in editor starts for the project (or the user): the setting, $VISUAL, $EDITOR or the default. */
	editor: string;
	/** Settings files the SDK could not read, with why. */
	errors: string[];
}

/** The settings the desktop writes through the SDK's setters, all in the user's settings. */
export const SharedChangeSchema = Type.Union([
	Type.Object({ key: Type.Literal("steeringMode"), value: Type.Enum([...QUEUE_MODES]) }),
	Type.Object({ key: Type.Literal("doubleEscapeAction"), value: Type.Enum([...DOUBLE_ESCAPE_ACTIONS]) }),
	Type.Object({ key: Type.Literal("compaction"), value: Type.Boolean() }),
	Type.Object({ key: Type.Literal("compactionPercent"), value: Type.Integer({ minimum: 1, maximum: 100 }) }),
	Type.Object({ key: Type.Literal("imageResize"), value: Type.Boolean() }),
	Type.Object({ key: Type.Literal("blockImages"), value: Type.Boolean() }),
	Type.Object({ key: Type.Literal("mermaid"), value: Type.Enum([...MERMAID_MODES]) }),
	Type.Object({ key: Type.Literal("cacheNotices"), value: Type.Boolean() }),
	Type.Object({ key: Type.Literal("transport"), value: Type.Enum([...TRANSPORTS]) }),
	Type.Object({ key: Type.Literal("retry"), value: Type.Boolean() }),
	Type.Object({ key: Type.Literal("idleTimeoutMs"), value: Type.Integer({ minimum: 0, maximum: 86_400_000 }) }),
	Type.Object({
		key: Type.Literal("shellPath"),
		value: Type.Union([Type.String({ minLength: 1, maxLength: 4096 }), Type.Null()]),
	}),
	Type.Object({
		key: Type.Literal("shellPrefix"),
		value: Type.Union([Type.String({ minLength: 1, maxLength: 4096 }), Type.Null()]),
	}),
	Type.Object({ key: Type.Literal("analytics"), value: Type.Boolean() }),
	Type.Object({ key: Type.Literal("installTelemetry"), value: Type.Boolean() }),
	Type.Object({ key: Type.Literal("outputPad"), value: Type.Union([Type.Literal(0), Type.Literal(1)]) }),
]);
export type SharedChange = Static<typeof SharedChangeSchema>;

/** The settings the pages can change; the others are read-only until the SDK has setters for them. */
export const WRITABLE_SETTINGS: ReadonlySet<SharedKey> = new Set<SharedChange["key"]>([
	"steeringMode",
	"doubleEscapeAction",
	"compaction",
	"compactionPercent",
	"imageResize",
	"blockImages",
	"mermaid",
	"cacheNotices",
	"transport",
	"retry",
	"idleTimeoutMs",
	"shellPath",
	"shellPrefix",
	"analytics",
	"installTelemetry",
	"outputPad",
]);

export const LANGUAGE_SETTINGS = ["system", "zh-CN", "en"] as const;
export type LanguageSetting = (typeof LANGUAGE_SETTINGS)[number];
export const APPEARANCES = ["system", "light", "dark"] as const;
export type Appearance = (typeof APPEARANCES)[number];
export const ACCENTS = ["violet", "cyan", "pink", "blue"] as const;
export type Accent = (typeof ACCENTS)[number];
export const UI_FONTS = ["inter", "system"] as const;
export type UiFont = (typeof UI_FONTS)[number];
export const CODE_FONTS = ["jetbrains", "cascadia", "sf"] as const;
export type CodeFont = (typeof CODE_FONTS)[number];
export const CLOSE_ACTIONS = ["tray", "quit"] as const;
export type CloseAction = (typeof CLOSE_ACTIONS)[number];
export const SEND_WHILE_RUNNING = ["steer", "follow-up"] as const;
export type SendWhileRunning = (typeof SEND_WHILE_RUNNING)[number];
export const ENTER_KEYS = ["enter", "mod-enter"] as const;
export type EnterKey = (typeof ENTER_KEYS)[number];
/** How long the agent's questions wait, when each has a recommended option, before those are taken; seconds or off. */
export const QUESTION_TIMEOUTS = ["off", "30", "60", "300"] as const;
export type QuestionTimeout = (typeof QUESTION_TIMEOUTS)[number];

/** A change to one of the desktop's own settings, kept in desktop-state.json. */
export const DesktopChangeSchema = Type.Union([
	Type.Object({ kind: Type.Literal("language"), value: Type.Enum([...LANGUAGE_SETTINGS]) }),
	Type.Object({ kind: Type.Literal("notifications"), value: Type.Boolean() }),
	Type.Object({ kind: Type.Literal("closeLastWindow"), value: Type.Enum([...CLOSE_ACTIONS]) }),
	Type.Object({ kind: Type.Literal("appearance"), value: Type.Enum([...APPEARANCES]) }),
	Type.Object({ kind: Type.Literal("accent"), value: Type.Enum([...ACCENTS]) }),
	Type.Object({ kind: Type.Literal("uiFont"), value: Type.Enum([...UI_FONTS]) }),
	Type.Object({ kind: Type.Literal("codeFont"), value: Type.Enum([...CODE_FONTS]) }),
	Type.Object({ kind: Type.Literal("sendWhileRunning"), value: Type.Enum([...SEND_WHILE_RUNNING]) }),
	Type.Object({ kind: Type.Literal("enterKey"), value: Type.Enum([...ENTER_KEYS]) }),
	Type.Object({ kind: Type.Literal("autoUpdate"), value: Type.Boolean() }),
	Type.Object({ kind: Type.Literal("questionTimeout"), value: Type.Enum([...QUESTION_TIMEOUTS]) }),
	/** The editor Open in editor starts (its command line); empty picks the best this machine has. */
	Type.Object({ kind: Type.Literal("editor"), value: Type.String({ maxLength: 1000 }) }),
]);
export type DesktopChange = Static<typeof DesktopChangeSchema>;

/** The desktop's own settings as windows follow them, with the defaults filled in. */
export interface DesktopLook {
	/** The interface language in use, and what the setting says. */
	language: Language;
	languageSetting: LanguageSetting;
	notifications: boolean;
	closeLastWindow: CloseAction;
	appearance: Appearance;
	accent: Accent;
	uiFont: UiFont;
	codeFont: CodeFont;
	sendWhileRunning: SendWhileRunning;
	enterKey: EnterKey;
	questionTimeout: QuestionTimeout;
	/** The CLI's `outputPad`: compact transcripts when 0. */
	density: "comfortable" | "compact";
	/** Check the release feed for updates at start and every few hours. */
	autoUpdate: boolean;
	/** The editor Open in editor starts, as chosen in Settings › General; empty picks the best this machine has. */
	editor: string;
	/** Whether the system starts the app at login; null where this build cannot set it (unpackaged). */
	startAtLogin: boolean | null;
}

/** A saved trust decision of the CLI's trust store. */
export interface TrustDecision {
	path: string;
	trusted: boolean;
}

/** What Settings › Project trust shows. */
export interface TrustOverview {
	/** The settings' project: whether it is trusted, and the saved decision that says so (its own or a parent's). */
	current: {
		folder: string;
		trusted: boolean;
		/** Trusted or not for this app run only, by the trust dialog. */
		thisRun: boolean;
		/** The saved decision that applies, and whether it is the folder's own rather than a parent's. */
		saved: (TrustDecision & { own: boolean }) | null;
		/** Project resources that make the folder need trust; empty when it needs none. */
		resources: string[];
	} | null;
	defaultTrust: DefaultTrust;
	decisions: TrustDecision[];
	/** The trust store's file. */
	file: string;
	/** Why the trust store could not be read. */
	error: string | null;
}

/** A file Diffra adds to the prompt in a folder: AGENTS.md and the like, or the system prompt's files. */
export interface InstructionFile {
	kind: "context" | "system" | "append";
	/** Where it comes from: the agent folder, the folder itself, a folder above it, or its `.diffra`. */
	level: "user" | "folder" | "parent" | "project";
	path: string;
	content: string;
}

/** What Settings › Instruction files shows for a folder. */
export interface InstructionFiles {
	folder: string;
	files: InstructionFile[];
	/** SYSTEM.md and APPEND_SYSTEM.md when neither the folder nor the agent folder has one. */
	missing: Array<"system" | "append">;
}

/** A subagent definition file, as its frontmatter describes it. */
export interface SubagentFile {
	name: string;
	description: string | null;
	tools: string[] | null;
	model: string | null;
	level: "user" | "project";
	path: string;
	/** Its frontmatter could not be read; the agent tool skips such a file. */
	unreadable: boolean;
}

/** What Settings › Subagents lists: the definition files of the user and of a trusted project. */
export interface SubagentFiles {
	userFolder: string;
	/** Null when there is no project or it is not trusted (the CLI loads its definitions only when it is). */
	projectFolder: string | null;
	files: SubagentFile[];
}

/** A git worktree of the project's repository, other than the repository's own folder. */
export interface WorktreeInfo {
	path: string;
	name: string;
	branch: string | null;
	/** Files with uncommitted changes. */
	changes: number;
	/** A listed session that runs in it, which Remove must not pull the folder from under. */
	sessionId: string | null;
}

/** What Settings › Worktrees lists for a folder's repository. */
export interface WorktreeList {
	/** The repository's root; null outside a repository. */
	root: string | null;
	worktrees: WorktreeInfo[];
}

/** The sites a workspace lets Diffra's browser tools open without asking. */
export interface WorkspaceSites {
	workspaceId: string;
	name: string;
	sites: string[];
}

/** A file a settings page names, opened in the external editor; main finds its path, never the window. */
export const SettingsFileSchema = Type.Union([
	Type.Object({ kind: Type.Literal("user-settings") }),
	Type.Object({ kind: Type.Literal("project-settings") }),
	Type.Object({ kind: Type.Literal("instruction"), path: Type.String({ minLength: 1, maxLength: 4096 }) }),
	Type.Object({ kind: Type.Literal("subagent"), path: Type.String({ minLength: 1, maxLength: 4096 }) }),
	Type.Object({ kind: Type.Literal("lsp") }),
	Type.Object({ kind: Type.Literal("skill"), path: Type.String({ minLength: 1, maxLength: 4096 }) }),
	Type.Object({ kind: Type.Literal("prompt"), path: Type.String({ minLength: 1, maxLength: 4096 }) }),
	Type.Object({ kind: Type.Literal("mcp"), scope: Type.Union([Type.Literal("global"), Type.Literal("project")]) }),
	Type.Object({ kind: Type.Literal("mcp-log") }),
]);
export type SettingsFile = Static<typeof SettingsFileSchema>;
