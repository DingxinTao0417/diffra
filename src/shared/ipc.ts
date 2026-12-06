// The contract between renderer and main: request names with parameter schemas and result types,
// and the streams main pushes to windows (a snapshot first, then events numbered in order).
import { type Static, Type } from "typebox";
import type { TrayEntry } from "./app-shell.ts";
import { DEVTOOLS_MIN_SIZE, type DevtoolsDock } from "./browser.ts";
import {
	type ChangesRead,
	type CommitMade,
	type CommitSummary,
	type GitOutcome,
	MERGE_METHODS,
	type PullRequest,
} from "./changes.ts";
import { APPROVAL_MODES, APPROVAL_TIERS, type ApprovalMode } from "./decisions.ts";
import { DESIGN_NAME_PATTERN, PICK_HTML_LIMIT, SLIDE_LIMIT, VIEWPORTS } from "./design.ts";
import type { EditorsView } from "./editors.ts";
import {
	type ExtensionsView,
	type HooksView,
	type InstallPlan,
	MCP_EXPOSURES,
	MCP_SERVER_NAME,
	type McpLog,
	McpServerSpecSchema,
	type McpView,
	type PackageTask,
	type PackageUpdateInfo,
	ResourceScopeSchema,
	ResourceToggleSchema,
} from "./extensions.ts";
import {
	type ComparisonView,
	type FileSave,
	type FilesChange,
	type FilesWatch,
	type FileView,
	type FolderListing,
	SAVE_LIMIT,
} from "./files.ts";
import type { GoalBudgets } from "./goal.ts";
import { LOOP_UNITS, type LoopsState } from "./loops.ts";
import {
	type CatalogRefresh,
	CUSTOM_APIS,
	type ModelSummary,
	type ModelsSnapshot,
	type SignInState,
	THINKING_LEVELS,
} from "./models.ts";
import type { FolderChoice, ToolCheck } from "./onboarding.ts";
import { BUILT_PANES, MAX_PANE_WIDTH, MIN_PANE_WIDTH } from "./panes.ts";
import {
	type ConfigOpening,
	type ImportableHosts,
	PromptAnswerSchema,
	type RemoteFolder,
	RemotePathSchema,
	ServerNameSchema,
	ServerSpecSchema,
	type ServersView,
	type ServerTest,
	SSH_ALIAS,
	type WorkspaceRemote,
} from "./servers.ts";
import type {
	SessionEvent,
	SessionSnapshot,
	SessionUsage,
	SideTaskEvent,
	SideTaskSnapshot,
	SubagentEvent,
	SubagentLog,
} from "./session.ts";
import type { SessionTree } from "./session-tree.ts";
import {
	DEFAULT_TRUST,
	DesktopChangeSchema,
	type DesktopLook,
	type InstructionFiles,
	SettingsFileSchema,
	type SettingsPage,
	SharedChangeSchema,
	type SharedSettingsView,
	type SubagentFiles,
	type TrustOverview,
	type WorkspaceSites,
	type WorktreeList,
} from "./settings.ts";
import type { AboutInfo, ReportBundle, ReportInfo, UpdateState } from "./support.ts";
import { SHELL_KINDS, type ShellChoice, type TerminalOutput } from "./terminals.ts";
import { TODO_CONTENT_LIMIT, TodoIdSchema, TodoPatchSchema, type TodosView } from "./todos.ts";

export type Platform = "win32" | "darwin" | "linux";
export type Language = "zh-CN" | "en";

const Id = Type.String({ minLength: 1 });
const SessionId = Type.Object({ sessionId: Id });
// The folder a settings page shows its project settings for; null without a project.
const ProjectFolder = Type.Object({ folder: Type.Union([Id, Type.Null()]) });
// A package source as `diffra install` takes it, its scope, and the page's project.
const PackageRef = Type.Object({
	source: Type.String({ minLength: 1, maxLength: 4096 }),
	scope: ResourceScopeSchema,
	folder: Type.Union([Id, Type.Null()]),
});
const McpServerName = Type.String({ pattern: MCP_SERVER_NAME });
// The mcp.json a server is written to: the user's (global) or the project's.
const McpScope = Type.Union([Type.Literal("global"), Type.Literal("project")]);

/** The detail levels of the transcript: thinking hidden, thinking shown, or every step open. */
export const TRANSCRIPT_DETAILS = ["normal", "thinking", "verbose"] as const;
export type TranscriptDetail = (typeof TRANSCRIPT_DETAILS)[number];

// A design's name, and an artboard of it: a prototype's viewport or a deck's slide.
const DesignName = Type.String({ pattern: DESIGN_NAME_PATTERN });
const DesignBoard = Type.Union([
	Type.Object({ kind: Type.Literal("viewport"), viewport: Type.Enum([...VIEWPORTS]) }),
	Type.Object({ kind: Type.Literal("slide"), slide: Type.Integer({ minimum: 1, maximum: SLIDE_LIMIT }) }),
]);
const DesignThemeSchema = Type.Union([Type.Literal("light"), Type.Literal("dark")]);
// An artboard's key (`<design>/<viewport>` or `<design>/slide-<n>`) and a place on the canvas.
const ArtboardKey = Type.String({ minLength: 3, maxLength: 200 });
/** A place on the canvas, in canvas pixels (a design's manifest keeps places with the same bounds). */
export const CanvasNumber = Type.Number({ minimum: -1_000_000, maximum: 1_000_000 });

/** An image the composer attaches: base64 data in a format models read. */
export const ImageAttachmentSchema = Type.Object({
	mimeType: Type.Union([
		Type.Literal("image/png"),
		Type.Literal("image/jpeg"),
		Type.Literal("image/gif"),
		Type.Literal("image/webp"),
	]),
	// About 20 MB of image; the SDK resizes images to what the model takes before sending them.
	data: Type.String({ minLength: 1, maxLength: 28_000_000 }),
});
export type ImageAttachment = Static<typeof ImageAttachmentSchema>;

// A message for the session: its text, with attached files written into it, and its images.
const SessionMessage = Type.Object({
	sessionId: Id,
	text: Type.String({ minLength: 1 }),
	images: Type.Array(ImageAttachmentSchema, { maxItems: 20 }),
});
const WorkspaceLook = {
	name: Type.String({ minLength: 1, maxLength: 80 }),
	icon: Type.String({ minLength: 1, maxLength: 2 }),
	color: Type.String({ pattern: "^#[0-9A-Fa-f]{6}$" }),
};

// A branch name as git takes it on a command line: it cannot start with a dash, so it is never read as an option.
const BranchName = Type.String({ pattern: "^[A-Za-z0-9][A-Za-z0-9._/-]{0,199}$" });

/** Where a new session runs: the workspace folder, a new or existing git worktree, or a pull request's branch. */
export const RunLocationSchema = Type.Union([
	Type.Object({ kind: Type.Literal("local") }),
	Type.Object({
		kind: Type.Literal("new-worktree"),
		name: Type.String({ pattern: "^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$" }),
	}),
	Type.Object({ kind: Type.Literal("worktree"), path: Id }),
	Type.Object({ kind: Type.Literal("pull-request"), ref: Type.String({ minLength: 1, maxLength: 300 }) }),
]);
export type RunLocation = Static<typeof RunLocationSchema>;

/** The answers of the trust dialog: trust or not, saved for the folder or its parent, or for this app run only. */
export const TrustChoiceSchema = Type.Union([
	Type.Literal("trust"),
	Type.Literal("trust-parent"),
	Type.Literal("session"),
	Type.Literal("deny"),
	Type.Literal("deny-session"),
]);
export type TrustChoice = Static<typeof TrustChoiceSchema>;

const SessionFlagsSchema = Type.Object({
	pinned: Type.Optional(Type.Boolean()),
	pinnedInWorkspace: Type.Optional(Type.Boolean()),
	unread: Type.Optional(Type.Boolean()),
	archived: Type.Optional(Type.Boolean()),
});
export type SessionFlagChanges = Static<typeof SessionFlagsSchema>;

const WorkspaceFlagsSchema = Type.Object({
	pinned: Type.Optional(Type.Boolean()),
	archived: Type.Optional(Type.Boolean()),
});
export type WorkspaceFlagChanges = Static<typeof WorkspaceFlagsSchema>;

const ModelRefSchema = Type.Object({ provider: Id, id: Id });
const ThinkingLevelSchema = Type.Enum([...THINKING_LEVELS]);
// The session whose runtime a model request is about, or null for the app's own (no session yet, settings).
const SessionOrApp = Type.Union([Id, Type.Null()]);
const CustomEndpoint = {
	api: Type.Enum([...CUSTOM_APIS]),
	baseUrl: Type.String({ minLength: 1, maxLength: 2000 }),
};
// Provider ids that models.json can hold and the settings page creates: no spaces or slashes.
const CustomProviderId = Type.String({ pattern: "^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$" });
// A model entry's id, as the endpoint names it.
const CustomModelId = Type.String({ minLength: 1, maxLength: 300 });
// The fields of a models.json model entry the settings dialog edits; the file's other fields stay as they are.
const CustomModelEntrySchema = Type.Object({
	id: CustomModelId,
	name: Type.Union([Type.String({ maxLength: 200 }), Type.Null()]),
	contextWindow: Type.Union([Type.Integer({ minimum: 1, maximum: 100_000_000 }), Type.Null()]),
	maxTokens: Type.Union([Type.Integer({ minimum: 1, maximum: 100_000_000 }), Type.Null()]),
	reasoning: Type.Boolean(),
	thinkingLevels: Type.Array(ThinkingLevelSchema, { maxItems: THINKING_LEVELS.length }),
	image: Type.Boolean(),
	// USD per million tokens; the SDK wants all four rates when a cost is written.
	cost: Type.Union([
		Type.Object({
			input: Type.Number({ minimum: 0, maximum: 1_000_000 }),
			output: Type.Number({ minimum: 0, maximum: 1_000_000 }),
			cacheRead: Type.Number({ minimum: 0, maximum: 1_000_000 }),
			cacheWrite: Type.Number({ minimum: 0, maximum: 1_000_000 }),
		}),
		Type.Null(),
	]),
});
const ApprovalTierSchema = Type.Enum([...APPROVAL_TIERS]);
const PaneSchema = Type.Enum([...BUILT_PANES]);
// Feedback, own answers and editor text: long enough for a paragraph or a pasted file, bounded for IPC.
const AnswerText = Type.String({ maxLength: 100_000 });
const ChangeScopeSchema = Type.Union([
	Type.Object({ kind: Type.Literal("last-turn") }),
	Type.Object({ kind: Type.Literal("uncommitted") }),
	Type.Object({ kind: Type.Literal("unstaged") }),
	Type.Object({ kind: Type.Literal("staged") }),
	Type.Object({ kind: Type.Literal("branch") }),
	Type.Object({ kind: Type.Literal("commit"), sha: Type.String({ pattern: "^[0-9a-f]{7,64}$" }) }),
]);
// A path relative to the repository's root, as the Changes pane lists it; main checks it against git's list.
const RepoPath = Type.String({ minLength: 1, maxLength: 4096 });
// A hunk by its id, or null for the whole file.
const HunkId = Type.Union([Type.String({ pattern: "^[0-9a-f]{16}$" }), Type.Null()]);
const LineNumber = Type.Integer({ minimum: 0 });
const TerminalTab = Type.Object({ sessionId: Id, tabId: Id });
// A file the Files pane names, relative to the session's folder (or absolute); main resolves it inside the folder.
const FilePath = Type.String({ minLength: 1, maxLength: 4096 });
const ComparisonSourceSchema = Type.Union([
	Type.Object({ kind: Type.Literal("git"), scope: ChangeScopeSchema }),
	Type.Object({ kind: Type.Literal("turn"), turnId: Id }),
	Type.Object({ kind: Type.Literal("session") }),
]);
// A tab of the panel's strip; main checks that the session's panel has it.
const PanelTabSchema = Type.Union([
	Type.Object({ kind: Type.Literal("terminal"), id: Id }),
	Type.Object({ kind: Type.Literal("browser"), id: Id }),
	Type.Object({ kind: Type.Literal("files") }),
	Type.Object({ kind: Type.Literal("file"), path: FilePath }),
	Type.Object({ kind: Type.Literal("changes") }),
	Type.Object({ kind: Type.Literal("design") }),
	Type.Object({ kind: Type.Literal("side-task") }),
]);
const BrowserTabRef = Type.Object({ sessionId: Id, tabId: Id });
const DevServerRef = Type.Object({ sessionId: Id, name: Type.String({ minLength: 1, maxLength: 100 }) });
// A folder of the tree; "" is the session's folder itself.
const FolderPath = Type.String({ maxLength: 4096 });
const FileRef = Type.Object({ sessionId: Id, path: FilePath });
const LineRangeSchema = Type.Object({ start: Type.Integer({ minimum: 1 }), end: Type.Integer({ minimum: 1 }) });
// The pane's page area in CSS pixels; null takes the tab off the window (another pane, a menu over it).
const PageBoundsSchema = Type.Object({
	x: Type.Number({ minimum: -20_000, maximum: 20_000 }),
	y: Type.Number({ minimum: -20_000, maximum: 20_000 }),
	width: Type.Number({ minimum: 0, maximum: 20_000 }),
	height: Type.Number({ minimum: 0, maximum: 20_000 }),
});

// A goal's objective: text that says what done looks like; the goals extension sends it again every turn.
const Objective = Type.String({ minLength: 1, maxLength: 10_000, pattern: "\\S" });

/** What the goal bar and the goal dialog ask the goals extension, as `/goal` commands. */
export const GoalCommandSchema = Type.Union([
	Type.Object({ kind: Type.Literal("set"), objective: Objective }),
	Type.Object({ kind: Type.Literal("edit"), objective: Objective }),
	Type.Object({ kind: Type.Literal("pause") }),
	Type.Object({ kind: Type.Literal("resume") }),
	Type.Object({ kind: Type.Literal("clear") }),
]);

/** How a new loop comes back: every so many minutes, hours or days, when Diffra decides, or autonomously. */
export const LoopScheduleSchema = Type.Union([
	Type.Object({
		kind: Type.Literal("every"),
		count: Type.Integer({ minimum: 1, maximum: 100_000 }),
		unit: Type.Enum([...LOOP_UNITS]),
	}),
	Type.Object({ kind: Type.Literal("self-paced") }),
	Type.Object({ kind: Type.Literal("autonomous") }),
]);

/** A window's answer to an open decision; `dismiss` gives the default answer (Esc: deny, keep planning). */
export const DecisionAnswerSchema = Type.Union([
	Type.Object({ kind: Type.Literal("dismiss") }),
	Type.Object({
		kind: Type.Literal("approval"),
		answer: Type.Union([
			Type.Object({ kind: Type.Literal("once") }),
			Type.Object({ kind: Type.Literal("always") }),
			Type.Object({ kind: Type.Literal("deny"), feedback: Type.Union([AnswerText, Type.Null()]) }),
		]),
	}),
	Type.Object({
		kind: Type.Literal("questions"),
		answers: Type.Array(
			Type.Union([
				Type.Object({
					kind: Type.Literal("options"),
					labels: Type.Array(Type.String(), { minItems: 1, maxItems: 20 }),
				}),
				Type.Object({ kind: Type.Literal("text"), text: Type.String({ minLength: 1, maxLength: 100_000 }) }),
				Type.Object({ kind: Type.Literal("no-preference") }),
			]),
			{ maxItems: 20 },
		),
	}),
	Type.Object({
		kind: Type.Literal("plan"),
		answer: Type.Union([
			Type.Object({
				kind: Type.Literal("approve"),
				mode: Type.Enum([...APPROVAL_MODES]),
				goal: Type.Boolean(),
			}),
			Type.Object({ kind: Type.Literal("keep-planning"), feedback: Type.Union([AnswerText, Type.Null()]) }),
		]),
	}),
	Type.Object({
		kind: Type.Literal("site"),
		choice: Type.Union([Type.Literal("once"), Type.Literal("always"), Type.Literal("deny")]),
	}),
	Type.Object({ kind: Type.Literal("select"), value: Type.String() }),
	Type.Object({ kind: Type.Literal("confirm"), confirmed: Type.Boolean() }),
	Type.Object({ kind: Type.Literal("text"), value: AnswerText }),
	// Nobody answered the agent's questions within the countdown's seconds: main answers each with its recommended option.
	Type.Object({ kind: Type.Literal("recommended"), seconds: Type.Integer({ minimum: 1, maximum: 3600 }) }),
]);
export type DecisionAnswer = Static<typeof DecisionAnswerSchema>;

/** Parameter schemas, checked in main before any handler runs. */
export const requestSchemas = {
	"app.info": Type.Object({}),
	"app.menu": Type.Object({
		menu: Type.Union([Type.Literal("file"), Type.Literal("edit"), Type.Literal("view"), Type.Literal("help")]),
		x: Type.Number(),
		y: Type.Number(),
	}),
	"app.copy": Type.Object({ text: Type.String() }),
	/** The tray menu as it is now, for its preview on Settings › General. */
	"app.trayMenu": Type.Object({}),
	/** Makes the system start the app at login, or stops it. */
	"app.setStartAtLogin": Type.Object({ open: Type.Boolean() }),
	/** The folders the setup's workspace step offers: the workspaces and the folders the CLI's sessions ran in. */
	"onboarding.folders": Type.Object({}),
	/** The programs sessions use, and whether this machine has them. */
	"onboarding.tools": Type.Object({}),
	/** Ends the first-run setup for good. */
	"onboarding.finish": Type.Object({}),
	"about.info": Type.Object({}),
	/** Opens the agent folder or the sessions folder in the system's file manager. */
	"about.openFolder": Type.Object({ folder: Type.Union([Type.Literal("agent"), Type.Literal("sessions")]) }),
	/** Checks the release feed now; a found update downloads in the background. */
	"update.check": Type.Object({}),
	/** Quits and installs a downloaded update, asking first while something runs. */
	"update.install": Type.Object({}),
	"report.info": Type.Object({}),
	/** Asks the session's model for a summary of what went wrong, as the CLI's `/bug` does. */
	"report.summarize": Type.Object({ sessionId: Id, description: Type.String({ maxLength: 10_000 }) }),
	/** Builds a report for the user to read: the files it would save or send, redacted. */
	"report.build": Type.Object({
		sessionId: Type.Union([Id, Type.Null()]),
		description: Type.String({ maxLength: 10_000 }),
		conversation: Type.Union([Type.Literal("transcript"), Type.Literal("summary"), Type.Literal("none")]),
		summary: Type.Union([Type.String({ minLength: 1, maxLength: 100_000 }), Type.Null()]),
	}),
	/** Saves the report last built as a zip, where the user picks. */
	"report.save": Type.Object({ reportId: Id }),
	/** Sends the report last built to where the CLI sends reports. */
	"report.send": Type.Object({ reportId: Id }),
	"window.new": Type.Object({}),
	"workspace.pickFolder": Type.Object({}),
	"workspace.create": Type.Object({ folder: Id, ...WorkspaceLook }),
	/** Adds a workspace for a folder of an SSH server (`machineId` as the servers view names it). */
	"workspace.createRemote": Type.Object({ machineId: Id, path: RemotePathSchema, ...WorkspaceLook }),
	"workspace.update": Type.Object({ workspaceId: Id, ...WorkspaceLook }),
	"workspace.remove": Type.Object({ workspaceId: Id }),
	/** Pins or archives a project, or undoes it; the default workspace takes neither. */
	"workspace.flags": Type.Object({ workspaceId: Id, flags: WorkspaceFlagsSchema }),
	/** Shows a workspace's folder in Explorer or the Finder. */
	"workspace.reveal": Type.Object({ workspaceId: Id }),
	/** Makes a folder the one sessions without a folder start in; the earlier one keeps its sessions listed. */
	"workspace.setDefaultFolder": Type.Object({ folder: Id }),
	"workspace.git": Type.Object({ workspaceId: Id }),
	/** The `/` commands a session started in the workspace will have, for the new-session page. */
	"workspace.commands": Type.Object({ workspaceId: Id }),
	"workspace.switchBranch": Type.Object({ workspaceId: Id, branch: BranchName }),
	"workspace.createBranch": Type.Object({ workspaceId: Id, name: BranchName }),
	/** The workspaces whose folders sessions would open untrusted, for the workspace picker's badge. */
	"workspace.untrusted": Type.Object({}),
	"trust.check": Type.Object({ folder: Id }),
	"trust.decide": Type.Object({ folder: Id, choice: TrustChoiceSchema }),
	/** What Settings › Project trust shows: a folder's state, the default and the saved decisions. */
	"trust.overview": ProjectFolder,
	/** Saves a decision for a workspace folder or a saved one, or removes the folder's own with null. */
	"trust.save": Type.Object({ folder: Id, trusted: Type.Union([Type.Boolean(), Type.Null()]) }),
	/** What folders without a decision get, in the user's settings. */
	"trust.setDefault": Type.Object({ value: Type.Enum([...DEFAULT_TRUST]) }),
	/** `model` is the one picked on the new-session page; null starts with the default model. */
	"session.create": Type.Object({
		workspaceId: Id,
		location: RunLocationSchema,
		model: Type.Union([ModelRefSchema, Type.Null()]),
		approval: Type.Object({ tier: Type.Union([ApprovalTierSchema, Type.Null()]), plan: Type.Boolean() }),
	}),
	"session.open": SessionId,
	"session.relocate": Type.Object({
		sessionId: Id,
		workspaceId: Id,
		how: Type.Union([Type.Literal("continue"), Type.Literal("fork")]),
	}),
	/** Starts a run, or steers the run that is going on. */
	"session.prompt": SessionMessage,
	/** Queues a message for after the current run, or starts a run. */
	"session.followUp": SessionMessage,
	"session.abort": SessionId,
	"session.rename": Type.Object({ sessionId: Id, name: Type.String({ minLength: 1, maxLength: 200 }) }),
	"session.flags": Type.Object({ sessionId: Id, flags: SessionFlagsSchema }),
	"session.clone": SessionId,
	"session.delete": SessionId,
	"session.export": Type.Object({ sessionId: Id, format: Type.Union([Type.Literal("html"), Type.Literal("jsonl")]) }),
	"session.importPick": Type.Object({}),
	"session.import": Type.Object({ file: Id, workspaceId: Id }),
	"session.details": SessionId,
	"session.openFolder": SessionId,
	"session.setModel": Type.Object({ sessionId: Id, model: ModelRefSchema }),
	"session.answerDecision": Type.Object({ sessionId: Id, decisionId: Id, answer: DecisionAnswerSchema }),
	/** Explains an open approval's tool call with the fast model, in the interface language. */
	"session.explainDecision": Type.Object({ sessionId: Id, decisionId: Id }),
	/** Opens the file of a plan (by its id, the call that presented it) in the system's editor for it. */
	"session.openPlanFile": Type.Object({ sessionId: Id, planId: Id }),
	/** Switches the session to a tier, which ends plan mode, or to plan mode. */
	"session.setApprovalMode": Type.Object({
		sessionId: Id,
		mode: Type.Union([ApprovalTierSchema, Type.Literal("plan")]),
	}),
	/** Ends plan mode, back to the mode before it. */
	"session.leavePlanMode": SessionId,
	/** Compacts the session's context, with instructions for the summary or none. */
	"session.compact": Type.Object({ sessionId: Id, instructions: Type.Union([AnswerText, Type.Null()]) }),
	/** Cancels what the session does besides a run: a compaction or a retry it waits for. */
	"session.cancelActivity": SessionId,
	/** Restores the files a turn changed to how they were before it. */
	"session.undoTurn": Type.Object({ sessionId: Id, turnId: Id }),
	/** Opens a file a turn changed in the system's app for it. */
	"session.openTurnFile": Type.Object({ sessionId: Id, turnId: Id, path: Id }),
	/** Opens the file the SDK kept a step's whole output in (by the step's id) in the system's app for it. */
	"session.openStepOutput": Type.Object({ sessionId: Id, stepId: Id }),
	/** What undoing a turn would restore, what it cannot and why, and the commands it does not track; writes nothing. */
	"session.undoPreview": Type.Object({ sessionId: Id, turnId: Id }),
	/** An image of the conversation (a tool's or an attached one), by the id its item carries. */
	"session.image": Type.Object({ sessionId: Id, imageId: Id }),
	/** Puts an image of the conversation on the system clipboard. */
	"session.copyImage": Type.Object({ sessionId: Id, imageId: Id }),
	/** Saves an image of the conversation where the user picks in the system's save dialog. */
	"session.saveImage": Type.Object({ sessionId: Id, imageId: Id }),
	/**
	 * Takes messages off the queue: one to edit in the box, to remove, or to steer the run with now (the SDK can take
	 * one only while it is the only message waiting), or all of them back into the box. Resolves to the texts for the box.
	 */
	"session.queue": Type.Object({
		sessionId: Id,
		action: Type.Union([
			Type.Object({
				kind: Type.Union([Type.Literal("edit"), Type.Literal("remove"), Type.Literal("send-now")]),
				steer: Type.Boolean(),
				text: Type.String(),
			}),
			Type.Object({ kind: Type.Literal("take-all") }),
		]),
	}),
	/** The user messages a session can be forked before, oldest first. */
	"session.forkPoints": SessionId,
	/** Forks a new session before a user message (its text goes back to the composer) or at a reply. */
	"session.fork": Type.Object({
		sessionId: Id,
		entryId: Id,
		position: Type.Union([Type.Literal("before"), Type.Literal("at")]),
	}),
	/** The `/` commands of a session: its extensions' commands, prompt templates and skills. */
	"session.commands": SessionId,
	/** The git branch of the session's folder, for the overview card; null outside a repository. */
	"session.branch": SessionId,
	/** Stops a background command of the session. */
	"session.stopCommand": Type.Object({ sessionId: Id, commandId: Id }),
	/** Stops a subagent that runs in the background (by its `agent` call's id). */
	"session.stopAgent": Type.Object({ sessionId: Id, agentId: Id }),
	/** Adds a review comment on lines of a diff in the Changes pane. */
	"session.addComment": Type.Object({
		sessionId: Id,
		comment: Type.Object({
			path: RepoPath,
			side: Type.Union([Type.Literal("old"), Type.Literal("new")]),
			start: LineNumber,
			end: LineNumber,
			text: Type.String({ minLength: 1, maxLength: 10_000 }),
			code: Type.Array(Type.String({ maxLength: 2000 }), { maxItems: 200 }),
		}),
	}),
	"session.removeComment": Type.Object({ sessionId: Id, commentId: Id }),
	/** Sends the review comments not sent yet to Diffra as one message. */
	"session.sendComments": SessionId,
	/** The session file's tree: its entries with their labels, and the entry the session is at. */
	"session.tree": SessionId,
	/** Labels an entry of the tree, or removes its label with null. */
	"session.setLabel": Type.Object({
		sessionId: Id,
		entryId: Id,
		label: Type.Union([Type.String({ minLength: 1, maxLength: 200 }), Type.Null()]),
	}),
	/**
	 * Moves the session to another point of its tree, summarizing the branch it leaves or not; a run that goes on
	 * stops first. A user message's text comes back for the composer.
	 */
	"session.navigateTree": Type.Object({
		sessionId: Id,
		entryId: Id,
		summary: Type.Union([
			Type.Object({ kind: Type.Literal("none") }),
			Type.Object({ kind: Type.Literal("summarize"), instructions: Type.Union([AnswerText, Type.Null()]) }),
		]),
	}),
	/** Copies the whole text of an entry of the tree. */
	"session.copyEntry": Type.Object({ sessionId: Id, entryId: Id }),
	/** What Esc twice on an empty message box does, as the CLI's `doubleEscapeAction` setting says. */
	"session.doubleEscape": SessionId,
	/** Runs a `/goal` command in the session. */
	"session.goal": Type.Object({ sessionId: Id, command: GoalCommandSchema }),
	/** Hides a goal that is complete. */
	"session.dismissGoal": SessionId,
	/** The budgets the settings give new goals. */
	"session.goalBudgets": SessionId,
	/** Starts a loop with `/loop`: it runs now, then on its schedule. */
	"session.loop": Type.Object({
		sessionId: Id,
		prompt: Type.String({ maxLength: 10_000 }),
		schedule: LoopScheduleSchema,
	}),
	/** Lists the session's loops into its transcript (`/loop list`), or cancels them all (`/loop clear`). */
	"session.loopCommand": Type.Object({
		sessionId: Id,
		command: Type.Union([Type.Literal("list"), Type.Literal("clear")]),
	}),
	/** Whether an open session runs loops and has scheduled one; null for a session that is not open. */
	"session.loops": SessionId,
	/** Puts text (such as `@src/todo.js:19`) into the session's message box in the windows that show it. */
	"session.mention": Type.Object({ sessionId: Id, text: Type.String({ minLength: 1, maxLength: 5000 }) }),
	/**
	 * Shows a pane in the session's panel: the single tab of Files, Changes or Side task, opened when it is
	 * not; the terminal or the page shown last, or a new one when the session has none.
	 */
	"panel.open": Type.Object({ sessionId: Id, pane: PaneSchema }),
	/** Shows a tab of the panel's strip. */
	"panel.select": Type.Object({ sessionId: Id, tab: PanelTabSchema }),
	/** Closes a tab: a terminal's shell ends, a page closes, a side task is forgotten. */
	"panel.close": Type.Object({ sessionId: Id, tab: PanelTabSchema }),
	/** Shows or hides the session's panel (Panel in the title bar); a popped-out panel's window closes. */
	"panel.toggle": SessionId,
	/** The user looked at a tab Diffra opened: it loses its dot. */
	"panel.seen": Type.Object({ sessionId: Id, tab: PanelTabSchema }),
	/** Moves the session's panel into a window of its own, or brings that window to the front. */
	"panel.popOut": SessionId,
	/** Keeps the panel's width, for every session. */
	"panel.setWidth": Type.Object({ width: Type.Integer({ minimum: MIN_PANE_WIDTH, maximum: MAX_PANE_WIDTH }) }),
	/** The user dragged artboards (a place each), or Arrange dropped their places (null each). */
	"design.place": Type.Object({
		sessionId: Id,
		places: Type.Record(ArtboardKey, Type.Union([Type.Object({ x: CanvasNumber, y: CanvasNumber }), Type.Null()])),
	}),
	/** A comment on an element picked in an artboard, with up to 4 images. */
	"design.comment": Type.Object({
		sessionId: Id,
		comment: Type.Object({
			design: DesignName,
			board: DesignBoard,
			selector: Type.String({ minLength: 1, maxLength: 500 }),
			html: Type.String({ maxLength: PICK_HTML_LIMIT }),
			text: Type.String({ minLength: 1, maxLength: 10_000 }),
			images: Type.Array(ImageAttachmentSchema, { maxItems: 4 }),
		}),
	}),
	/** An artboard's snapshot for the canvas, as a PNG `data:` URL, drawn at a quarter of its size. */
	"design.snapshot": Type.Object({ sessionId: Id, design: DesignName, board: DesignBoard, theme: DesignThemeSchema }),
	/** Shows a deck full screen in a window of its own, from a slide. */
	"design.present": Type.Object({
		sessionId: Id,
		design: DesignName,
		slide: Type.Integer({ minimum: 1, maximum: SLIDE_LIMIT }),
		theme: DesignThemeSchema,
	}),
	/** Exports a design where the user picks: a PDF, a PNG of one artboard at twice its size, or one HTML file. */
	"design.export": Type.Object({
		sessionId: Id,
		design: DesignName,
		format: Type.Union([Type.Literal("pdf"), Type.Literal("png"), Type.Literal("html")]),
		board: DesignBoard,
		theme: DesignThemeSchema,
	}),
	/** Saves into the session's folder: one design as `design/<name>.html`, or the canvas as a `.diffra-design` folder. */
	"design.save": Type.Object({
		sessionId: Id,
		target: Type.Union([
			Type.Object({ kind: Type.Literal("design"), design: DesignName }),
			Type.Object({ kind: Type.Literal("canvas") }),
		]),
		replace: Type.Boolean(),
	}),
	/** Reads a `.diffra-design` folder the user picks onto the session's canvas. */
	"design.import": SessionId,
	/** Puts a visual card's page on the canvas as a prototype. */
	"design.putVisual": Type.Object({ sessionId: Id, itemId: Id }),

	/** Asks the session's side task a question; the first one starts it from a copy of the conversation. */
	"side.send": Type.Object({ sessionId: Id, text: Type.String({ minLength: 1, maxLength: 100_000 }) }),
	/** Ends the session's side task and forgets it. */
	"side.clear": SessionId,
	/** The shells a terminal tab can run on this machine, the session's own first. */
	"terminal.shells": SessionId,
	/** Opens a terminal tab in the session's folder with a shell, or with the session's shell when null, and shows it. */
	"terminal.open": Type.Object({ sessionId: Id, shell: Type.Union([Type.Enum([...SHELL_KINDS]), Type.Null()]) }),
	/** Opens the Terminal pane at a new tab that runs `gh auth login`. */
	"terminal.signInGh": SessionId,
	/** Types into a shell tab: keys and pasted text, as the terminal encodes them. */
	"terminal.write": Type.Object({ sessionId: Id, tabId: Id, data: Type.String({ maxLength: 1_000_000 }) }),
	"terminal.resize": Type.Object({
		sessionId: Id,
		tabId: Id,
		cols: Type.Integer({ minimum: 2, maximum: 1000 }),
		rows: Type.Integer({ minimum: 1, maximum: 500 }),
	}),
	/** Clears a shell tab's screen and what main keeps of its output. */
	"terminal.clear": TerminalTab,
	/** Opens the Terminal pane at a command's read-only tab. */
	"terminal.showCommand": Type.Object({
		sessionId: Id,
		source: Type.Object({ kind: Type.Union([Type.Literal("background"), Type.Literal("step")]), id: Id }),
	}),
	/** Places the shown browser tab over the pane's page area in the window that asks, or takes it off with null. */
	"browser.place": Type.Object({
		sessionId: Id,
		bounds: Type.Union([
			Type.Object({ page: PageBoundsSchema, devtools: Type.Union([PageBoundsSchema, Type.Null()]) }),
			Type.Null(),
		]),
	}),
	/** Opens a new tab at its start page and shows it. */
	"browser.newTab": SessionId,
	"browser.select": BrowserTabRef,
	/** Opens what the address bar holds in a tab: a web address, with or without `http://`. */
	"browser.navigate": Type.Object({
		sessionId: Id,
		tabId: Id,
		address: Type.String({ minLength: 1, maxLength: 8192 }),
	}),
	"browser.go": Type.Object({
		sessionId: Id,
		tabId: Id,
		action: Type.Union([Type.Literal("back"), Type.Literal("forward"), Type.Literal("reload")]),
	}),
	/** Opens a tab's page in the system browser. */
	"browser.openOutside": BrowserTabRef,
	/** Opens or closes a tab's DevTools, docked beside its page in the pane. */
	"browser.inspect": BrowserTabRef,
	/** Where DevTools dock, and the size the user gave them there (null keeps the size that side had). */
	"browser.setDock": Type.Object({
		side: Type.Union([Type.Literal("right"), Type.Literal("bottom")]),
		size: Type.Union([Type.Integer({ minimum: DEVTOOLS_MIN_SIZE, maximum: 20_000 }), Type.Null()]),
	}),
	/** The user takes a tab over from Diffra, whose browser tools wait until it is handed back. */
	"browser.takeOver": BrowserTabRef,
	"browser.handBack": BrowserTabRef,
	/** Reads the session folder's `.diffra/launch.json` again. */
	"browser.servers": SessionId,
	"browser.startServer": DevServerRef,
	"browser.stopServer": DevServerRef,
	/** Opens a running dev server's page in the tab shown, or in a new tab. */
	"browser.openServer": DevServerRef,
	/** Opens the Terminal pane at a dev server's tab. */
	"browser.serverOutput": DevServerRef,
	/** What the browser's profile keeps: how many sites have cookies, and the cache's size. */
	"browser.data": Type.Object({}),
	/** Clears the browser's cookies, site data and cache, for every session. */
	"browser.clearData": Type.Object({}),
	/** The files of a scope of the session's repository, and where the repository stands. */
	"git.read": Type.Object({ sessionId: Id, scope: ChangeScopeSchema }),
	/** One file's diff in a scope. */

	"git.stage": Type.Object({ sessionId: Id, path: RepoPath, hunk: HunkId }),
	"git.unstage": Type.Object({ sessionId: Id, path: RepoPath, hunk: HunkId }),
	/** Throws away a file's change or one hunk of it, as the scope shows it; the window asks first. */
	"git.revert": Type.Object({ sessionId: Id, scope: ChangeScopeSchema, path: RepoPath, hunk: HunkId }),
	"git.stageAll": Type.Object({ sessionId: Id, scope: ChangeScopeSchema }),
	"git.unstageAll": SessionId,
	"git.revertAll": Type.Object({ sessionId: Id, scope: ChangeScopeSchema }),
	/** The branch's latest commits, for "One commit…". */
	"git.commits": SessionId,
	/** Drafts a commit message with the fast model from what the commit would contain. */
	"git.draftMessage": Type.Object({ sessionId: Id, includeUnstaged: Type.Boolean() }),
	"git.commit": Type.Object({
		sessionId: Id,
		message: Type.String({ minLength: 1, maxLength: 20_000 }),
		includeUnstaged: Type.Boolean(),
	}),
	"git.push": SessionId,
	/** The pull request of the session's branch, through gh. */
	"git.pullRequest": SessionId,
	"git.createPullRequest": SessionId,
	"git.mergePullRequest": Type.Object({
		sessionId: Id,
		number: Type.Integer({ minimum: 1 }),
		method: Type.Enum([...MERGE_METHODS]),
	}),
	/** Sets the author's name and email in the repository's own git config. */
	"git.setIdentity": Type.Object({
		sessionId: Id,
		name: Type.String({ minLength: 1, maxLength: 200, pattern: "^[^\\r\\n<>]+$" }),
		email: Type.String({ maxLength: 320, pattern: "^[^\\s@<>]+@[^\\s@<>]+$" }),
	}),
	"git.addRemote": Type.Object({
		sessionId: Id,
		name: Type.String({ pattern: "^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$" }),
		// Never an option for git: no leading dash, no spaces.
		url: Type.String({ minLength: 1, maxLength: 2000, pattern: "^[^-\\s]\\S*$" }),
	}),
	/** Makes the session's folder a git repository. */
	"git.init": SessionId,
	/** One folder of the session's folder for the Files pane's tree, with git's status. */
	"files.list": Type.Object({ sessionId: Id, path: FolderPath }),
	/** A file for the viewer; `head` reads the first lines of a file too large to preview. */
	"files.read": Type.Object({ sessionId: Id, path: FilePath, head: Type.Boolean() }),
	/** Files of the session's folder whose path contains the query, file name matches first. */
	"files.search": Type.Object({ sessionId: Id, query: Type.String({ maxLength: 300 }) }),
	/** Shows a file in a tab of its own, at its lines; a file that is open shows in its tab. */
	"files.open": Type.Object({ sessionId: Id, path: FilePath, lines: Type.Union([LineRangeSchema, Type.Null()]) }),
	"files.openComparison": Type.Object({
		sessionId: Id,
		path: FilePath,
		source: ComparisonSourceSchema,
		fromFolder: Type.Optional(Type.Boolean()),
		edit: Type.Optional(Type.Boolean()),
	}),
	"files.comparison": FileRef,
	"files.comparisonMode": Type.Object({
		sessionId: Id,
		path: FilePath,
		mode: Type.Union([Type.Literal("file"), Type.Literal("comparison")]),
	}),
	/** Saves a text file the viewer edited, unless it changed on disk since the read whose hash is `base`. */
	"files.write": Type.Object({
		sessionId: Id,
		path: FilePath,
		text: Type.String({ maxLength: SAVE_LIMIT }),
		base: Type.String({ pattern: "^[0-9a-f]{64}$" }),
	}),
	"files.copyPath": FileRef,
	/** Shows a file in Explorer or the Finder. */
	"files.reveal": FileRef,
	/** The external editor Open in editor starts, and whether it runs in a terminal. */
	"files.editor": SessionId,
	/**
	 * Opens a file (or with "" the session's folder) in the external editor, at a line where the editor takes one;
	 * `root` says whether the path is relative to the session's folder or, from the Changes pane, its repository.
	 */
	"files.openInEditor": Type.Object({
		sessionId: Id,
		path: FolderPath,
		line: Type.Union([Type.Integer({ minimum: 1 }), Type.Null()]),
		root: Type.Union([Type.Literal("folder"), Type.Literal("repository")]),
	}),
	/** Opens an image or a PDF in the system's app for it; main refuses other files. */
	"files.openDefault": FileRef,
	/** Files and folders whose path contains the query, for `@` in the composer. */
	"files.complete": Type.Object({
		scope: Type.Union([
			Type.Object({ kind: Type.Literal("session"), sessionId: Id }),
			Type.Object({ kind: Type.Literal("workspace"), workspaceId: Id }),
		]),
		query: Type.String({ maxLength: 300 }),
	}),
	/** The models a session (or, with null, a new session) can use. */
	"models.list": Type.Object({ sessionId: SessionOrApp }),
	/** Refreshes the model catalogs over the network; the model menu does it each time it opens. */
	"models.refresh": Type.Object({ sessionId: SessionOrApp }),
	/** Reads models.json and the credentials again, as the settings page does when it opens. */
	"models.reload": Type.Object({}),
	"models.setDefault": Type.Object({ model: ModelRefSchema }),
	/** Sets a model's thinking level, and the session's when the session uses that model. */
	"models.setThinking": Type.Object({ model: ModelRefSchema, level: ThinkingLevelSchema, sessionId: SessionOrApp }),
	"models.clearThinking": Type.Object({ model: ModelRefSchema }),
	"settings.setDefaultThinking": Type.Object({ level: ThinkingLevelSchema }),
	"settings.setCacheWarming": Type.Object({
		mode: Type.Union([Type.Literal("off"), Type.Literal("streaming"), Type.Literal("idle")]),
	}),
	"settings.hideExtraUsageWarning": Type.Object({}),
	/** The permission settings, with a project's approval mode when a folder is named. */
	"settings.permissions": ProjectFolder,
	"settings.setTranscriptDetail": Type.Object({ detail: Type.Enum([...TRANSCRIPT_DETAILS]) }),
	/** Sets the approval mode new sessions start in: the user's, or with a folder that project's. */
	"settings.setApprovalMode": Type.Object({ mode: ApprovalTierSchema, folder: Type.Union([Id, Type.Null()]) }),
	/** The CLI settings the settings pages show, in the user's file and the folder's project file. */
	"settings.shared": ProjectFolder,
	/** Changes a CLI setting in the user's settings, through the SDK's setter. */
	"settings.setShared": Type.Object({ change: SharedChangeSchema }),
	/** Changes one of the desktop's own settings. */
	"settings.setDesktop": Type.Object({ change: DesktopChangeSchema }),
	/**
	 * The editors found on this machine, for the Settings › General control; `chosen` is the command the user picked
	 * ("" for automatic), which the answer resolves too.
	 */
	"settings.editors": Type.Object({ chosen: Type.String({ maxLength: 1000 }) }),
	/** Moves the data folder (sessions, settings, the app's own data); `copy` brings the current data along. */
	"settings.setDataFolder": Type.Object({ folder: Type.Union([Id, Type.Null()]), copy: Type.Boolean() }),
	/** Opens a file a settings page names in the external editor; main finds its path. */
	"settings.openFile": Type.Object({ folder: Type.Union([Id, Type.Null()]), file: SettingsFileSchema }),
	/** The sites each workspace lets Diffra's browser tools open without asking. */
	"settings.sites": Type.Object({}),
	"settings.removeSite": Type.Object({ workspaceId: Id, site: Type.String({ minLength: 1, maxLength: 300 }) }),
	/** The instruction files that apply in a folder. */
	"settings.instructions": Type.Object({ folder: Id }),
	/** The user's subagent definition files, and the folder's when it is trusted. */
	"settings.subagents": ProjectFolder,
	/** The worktrees of the repository a folder is in. */
	"settings.worktrees": Type.Object({ folder: Id }),
	/** Removes a worktree no session uses; git refuses one with changes. */
	"settings.removeWorktree": Type.Object({ folder: Id, path: Id }),
	/** What the Extensions view shows: the user's packages and resources, or with a folder the project's. */
	"extensions.read": ProjectFolder,
	/** Where a source would land and which settings file would declare it, shown before it runs. */
	"extensions.plan": PackageRef,
	/** Installs a package and declares it in its scope; the window follows it on the `packages` stream. */
	"extensions.install": PackageRef,
	/** Updates a package; offline it checks nothing, as the CLI. */
	"extensions.update": PackageRef,
	/** Removes a package and its declaration. */
	"extensions.remove": PackageRef,
	/** Forgets the task that ended, such as a failed install. */
	"extensions.dismissTask": Type.Object({}),
	/** The packages with a newer version or commit, from the registry and the remotes. */
	"extensions.checkUpdates": ProjectFolder,
	/** Turns a resource (a package's file, a skill, a prompt template, a built-in extension) on or off in a scope. */
	"extensions.toggle": Type.Object({
		change: ResourceToggleSchema,
		scope: ResourceScopeSchema,
		folder: Type.Union([Id, Type.Null()]),
	}),
	/** Sets which files of a package load. */
	"extensions.choose": Type.Object({
		source: Type.String({ minLength: 1, maxLength: 4096 }),
		scope: ResourceScopeSchema,
		folder: Type.Union([Id, Type.Null()]),
		choices: Type.Array(ResourceToggleSchema, { maxItems: 1000 }),
	}),
	/** Loads the idle open sessions' resources again (of a folder, or all), as `/reload` does. */
	"extensions.reloadSessions": ProjectFolder,
	/** The MCP servers of the user's and the project's mcp.json, with what `sessionId` (or a session there) shows. */
	"mcp.read": Type.Object({ folder: Type.Union([Id, Type.Null()]), sessionId: Type.Union([Id, Type.Null()]) }),
	/** Adds a server to an mcp.json, or changes the transport of the server of that name there. */
	"mcp.save": Type.Object({
		folder: Type.Union([Id, Type.Null()]),
		scope: McpScope,
		name: McpServerName,
		spec: McpServerSpecSchema,
	}),
	"mcp.remove": Type.Object({ folder: Type.Union([Id, Type.Null()]), scope: McpScope, name: McpServerName }),
	/** Turns a server on or off in the file that defines it, or in the project's file as an override. */
	"mcp.setEnabled": Type.Object({
		folder: Type.Union([Id, Type.Null()]),
		name: McpServerName,
		enabled: Type.Boolean(),
		where: Type.Union([Type.Literal("server"), Type.Literal("project")]),
	}),
	"mcp.setExposure": Type.Object({
		folder: Type.Union([Id, Type.Null()]),
		name: McpServerName,
		exposure: Type.Enum([...MCP_EXPOSURES]),
	}),
	/** The end of what one server wrote to mcp.log. */
	"mcp.log": Type.Object({ name: McpServerName }),
	/** Runs `/mcp login`, `logout` or `reconnect` for a server in an open session, which asks in its decision area. */
	"mcp.command": Type.Object({
		sessionId: Id,
		name: McpServerName,
		action: Type.Union([Type.Literal("login"), Type.Literal("logout"), Type.Literal("reconnect")]),
	}),
	/** The hooks of the user's settings, and with a folder the project's. */
	"hooks.read": ProjectFolder,
	/** Starts a sign-in; the window follows it on the `signIn` stream. */
	"auth.signIn": Type.Object({
		providerId: Id,
		method: Type.Union([Type.Literal("oauth"), Type.Literal("api_key")]),
	}),
	/** Answers what a sign-in asked for: a field's text or a choice's option id. */
	"auth.answer": Type.Object({ signInId: Id, fieldId: Id, value: Type.String({ maxLength: 10_000 }) }),
	/** Stops a sign-in that still runs and forgets it. */
	"auth.end": Type.Object({ signInId: Id }),
	/** Removes what Diffra stored for a provider: its sign-in or its key. */
	"auth.signOut": Type.Object({ providerId: Id }),
	/** Adds or changes a models.json provider; a null key keeps the stored one, null models keep the list. */
	"providers.saveCustom": Type.Object({
		id: CustomProviderId,
		...CustomEndpoint,
		apiKey: Type.Union([Type.String({ minLength: 1, maxLength: 10_000 }), Type.Null()]),
		models: Type.Union([Type.Array(Type.String({ minLength: 1, maxLength: 300 }), { maxItems: 2000 }), Type.Null()]),
	}),
	"providers.removeCustom": Type.Object({ id: CustomProviderId }),
	/** Adds a model to a models.json provider or changes one; a null `originalId` adds it. */
	"providers.saveCustomModel": Type.Object({
		providerId: CustomProviderId,
		originalId: Type.Union([CustomModelId, Type.Null()]),
		model: CustomModelEntrySchema,
	}),
	"providers.removeCustomModel": Type.Object({ providerId: CustomProviderId, modelId: CustomModelId }),
	/** Lists an endpoint's models; without a key it uses the stored key of `id`. */
	"providers.fetchModels": Type.Object({
		id: Type.Union([CustomProviderId, Type.Null()]),
		...CustomEndpoint,
		apiKey: Type.Union([Type.String({ minLength: 1, maxLength: 10_000 }), Type.Null()]),
	}),
	"search.query": Type.Object({ text: Type.String({ maxLength: 200 }), workspaceId: Type.Union([Id, Type.Null()]) }),
	"file.reveal": Type.Object({ workspaceId: Id, path: Id }),
	/** The servers, with the ssh config read again; every window gets the view too. */
	"servers.refresh": Type.Object({}),
	/** The ssh config's concrete aliases not added yet. */
	"servers.importable": Type.Object({}),
	"servers.add": Type.Object({ name: ServerNameSchema, spec: ServerSpecSchema }),
	/** Adds aliases of the ssh config, each named after itself. */
	"servers.import": Type.Object({
		aliases: Type.Array(Type.String({ minLength: 1, maxLength: 255, pattern: SSH_ALIAS }), {
			minItems: 1,
			maxItems: 500,
		}),
	}),
	"servers.update": Type.Object({ serverId: Id, name: ServerNameSchema, spec: ServerSpecSchema }),
	"servers.remove": Type.Object({ serverId: Id }),
	/** Connects a server, runs `uname -a` and says what it found. */
	"servers.test": Type.Object({ serverId: Id }),
	"servers.connect": Type.Object({ serverId: Id }),
	"servers.disconnect": Type.Object({ serverId: Id }),
	/** A folder of a server, or its home folder with null, for the folder picker. */
	"servers.listDir": Type.Object({
		serverId: Id,
		path: Type.Union([Type.String({ minLength: 1, maxLength: 4096 }), Type.Null()]),
	}),
	/** Opens the ssh config in the external editor; with `create` it is made empty first when it is missing. */
	"servers.openConfig": Type.Object({ create: Type.Boolean() }),
	/** Answers a question a connection asks: a host key, a passphrase, a password, keyboard-interactive answers. */
	"servers.answer": Type.Object({ promptId: Id, answer: PromptAnswerSchema }),
	/** Asks for a private key file, starting in `~/.ssh`. */
	"servers.pickKey": Type.Object({}),
	/** Adds a todo from what the user wrote; the model writes its title unless `title` gives one. */
	"todos.add": Type.Object({
		content: Type.String({ minLength: 1, maxLength: TODO_CONTENT_LIMIT, pattern: "\\S" }),
		patch: TodoPatchSchema,
	}),
	"todos.update": Type.Object({ todoId: TodoIdSchema, patch: TodoPatchSchema }),
	"todos.remove": Type.Object({ todoId: TodoIdSchema }),
	/** Asks the model for a todo's title again after it failed. */
	"todos.retryTitle": Type.Object({ todoId: TodoIdSchema }),
	/** The message that hands a todo to a session, as the todo stands. */
	"todos.prompt": Type.Object({ todoId: TodoIdSchema }),
	/**
	 * The todo's notes rewritten by the fast model as a prompt for an agent; `content` is what the field holds, saved
	 * or not. Nothing is saved here: the view saves what the user keeps.
	 */
	"todos.optimize": Type.Object({
		todoId: TodoIdSchema,
		content: Type.String({ minLength: 1, maxLength: TODO_CONTENT_LIMIT, pattern: "\\S" }),
	}),
};

export type RequestName = keyof typeof requestSchemas;
export type RequestParams<N extends RequestName> = Static<(typeof requestSchemas)[N]>;

/** What the message box takes off a session's queue (session.queue). */
export type QueueAction = RequestParams<"session.queue">["action"];

export interface AppInfo {
	version: string;
	platform: Platform;
	language: Language;
	/** The first-run setup shows instead of the app until it is finished or skipped. */
	onboarding: boolean;
}

/** A folder sessions run in, with the name, icon and color the sidebar shows it with. */
export interface Workspace {
	id: string;
	folder: string;
	name: string;
	/** One letter or symbol. */
	icon: string;
	/** `#RRGGBB`. */
	color: string;
	/** The folder no longer exists. Never set for the default workspace: its folder is made with its first session. */
	missing: boolean;
	/** The built-in workspace of sessions started without a folder; it cannot be removed, edited, pinned or archived. */
	isDefault: boolean;
	/** Pinned projects come first in the sidebar. */
	pinned: boolean;
	/** When the project was archived, in milliseconds since the epoch; null when it is not archived. */
	archivedAt: number | null;
	/**
	 * Where a workspace on an SSH server lives; null on this machine. Its `folder` is then the local folder that
	 * stands for it (sessions need one), and `remote.path` the folder there.
	 */
	remote: WorkspaceRemote | null;
}

/** `waiting` and `question` mean the session waits for an approval or for answers. */
export type SessionState = "idle" | "running" | "waiting" | "question" | "failed";

/** A session as the sidebar lists it: one of the open sessions or a session file of a workspace. */
export interface SessionSummary {
	id: string;
	workspaceId: string;
	/** The name, or the first line of the first message; null until there is one. */
	title: string | null;
	state: SessionState;
	/** The folder it runs in: the workspace folder or one of its worktrees. */
	cwd: string;
	/** Last change, in milliseconds since the epoch. */
	modified: number;
	messageCount: number;
	pinned: boolean;
	pinnedInWorkspace: boolean;
	unread: boolean;
	/** When it was archived, in milliseconds since the epoch; null when it is not archived. */
	archivedAt: number | null;
}

export interface WorkspacesSnapshot {
	workspaces: Workspace[];
	sessions: SessionSummary[];
}

/** Why the trust dialog shows for a folder before its first session. */
export interface TrustPrompt {
	folder: string;
	/** The project resources that need trust, such as `.diffra/settings.json`. */
	resources: string[];
	/** The folder "Trust the parent folder" saves, or null at a drive or file system root. */
	parent: string | null;
}

/**
 * A workspace folder's git state: its branch, its local branches and its other worktrees. Null branch outside a
 * repository.
 */
export interface WorkspaceGit {
	branch: string | null;
	branches: string[];
	worktrees: Array<{ path: string; branch: string | null }>;
}

export type OpenResult = { kind: "opened" } | { kind: "missing-folder"; folder: string };

export interface SessionDetails {
	id: string;
	title: string | null;
	file: string | null;
	cwd: string;
	messages: { total: number; user: number; assistant: number; toolCalls: number };
	tokens: { input: number; cacheRead: number; cacheWrite: number; output: number };
	/** Cost per model, in USD, most expensive first. */
	costs: Array<{ model: string; cost: number }>;
	/** What tools (subagents among them) and summaries cost, in USD. */
	toolsCost: number;
	/** The cache warming setting and what the session's warmer does; null for a session that is not open. */
	cacheWarming: SessionUsage["cacheWarming"] | null;
}

/** What an exported session file says about itself, before it is imported. */
export interface ImportPreview {
	file: string;
	messages: number;
	/** The folder it was exported from, when the file names one. */
	cwd: string | null;
}

export interface SearchResults {
	sessions: Array<{
		id: string;
		workspaceId: string;
		title: string | null;
		/** Text around the match when the query matched the messages rather than the title. */
		excerpt: string | null;
		modified: number;
		archived: boolean;
	}>;
	/** Paths relative to the workspace folder. */
	files: Array<{ workspaceId: string; path: string }>;
}

/** Auto-approve's classifier hints and options, from the `permissions.autoMode` settings. */
export interface AutoModeSettings {
	allow: string[];
	softDeny: string[];
	hardDeny: string[];
	environment: string[];
	classifyAllShell: boolean;
	timeoutMs: number;
}

/** The sandbox settings in effect; the CLI reads them from the user's settings only. */
export interface SandboxSettings {
	mode: "off" | "read-only" | "workspace-write";
	network: boolean;
	writableRoots: readonly string[];
	windows: "unelevated" | "elevated";
}

/** What Settings › Permissions & sandbox shows. */
export interface PermissionSettings {
	/** The mode new sessions start in, from the user's settings or the CLI's default. */
	approvalMode: ApprovalMode;
	/** The project's approval mode (null when its file sets none) and whether sessions there load it. */
	project: { folder: string; file: string; trusted: boolean; approvalMode: ApprovalMode | null } | null;
	autoMode: AutoModeSettings;
	sandbox: SandboxSettings;
	/** The user settings file, which holds the settings Diffra cannot change yet. */
	file: string;
}

/** Why "Undo this turn" changed no file, as the SDK refuses it. */
export type UndoRefusal =
	| "running"
	| "not-found"
	| "already-undone"
	| "later-turn"
	| "changed-on-disk"
	| "not-undoable"
	| "design-later-turn";

/**
 * What undoing a turn did; a refusal names the files that caused it, relative to the session's folder (or for
 * `design-later-turn`, the designs a later turn changed).
 */
export type UndoResult = { kind: "undone" } | { kind: "refused"; reason: UndoRefusal; paths: string[] };

/**
 * What undoing a turn would do, as far as the SDK can tell before it writes: each file the turn changed (relative to
 * the session's folder) with why it cannot be restored (a later turn changed it, or it was too large to keep a
 * version of; null when it can be), and the commands the turn ran, whose changes to files are not tracked. `refusal`
 * says why nothing can be restored: the SDK undoes a turn's files all together or not at all. Whether a file changed
 * on disk since is known only when the undo tries.
 */
export interface UndoPreview {
	files: Array<{ path: string; kind: "added" | "modified" | "deleted"; blocked: "later-turn" | "no-version" | null }>;
	/** The designs the turn changed (design §8, Designs), and whether a later turn changed each since. */
	designs: Array<{ name: string; blocked: boolean }>;
	commands: string[];
	refusal: "blocked" | "running" | "already-undone" | null;
}

/**
 * What moving to another point of the tree did: the session moved (with a user message's text for the composer), it
 * was already there, or the branch summary was cancelled.
 */
export type TreeNavigation = { kind: "moved"; text: string | null } | { kind: "here" } | { kind: "cancelled" };

/** A user message a session can be forked before. */
export interface ForkPoint {
	entryId: string;
	text: string;
}

/** A `/` command: an extension's command, a prompt template or a skill (`skill:<name>`). */
export interface SlashCommand {
	name: string;
	description: string | null;
	source: "extension" | "prompt" | "skill";
	/** What the command takes after its name, such as `<file>`. */
	hint: string | null;
}

/** A file or folder for `@`, relative to the session's or workspace's folder. */
export interface FileHit {
	path: string;
	folder: boolean;
}

/** The external editor Open in editor starts: its command, and whether it runs in a Terminal tab. */
export interface EditorInfo {
	command: string;
	terminal: boolean;
}

/** The desktop's own settings that windows follow while they change. */
export interface DesktopSettings extends DesktopLook {
	transcriptDetail: TranscriptDetail;
	/** Where the data lives: the agent folder in use, the folder the user chose, and one that waits for a restart. */
	dataFolder: { agent: string; folder: string | null; pending: string | null };
	/** The width the user gave the panel; null opens it at half of the session's area. */
	panelWidth: number | null;
	/** Where the Browser pane docks DevTools, and their sizes. */
	devtoolsDock: DevtoolsDock;
}

/** What the browser's own profile keeps. */
export interface BrowsingData {
	/** Sites with cookies, counted by their domain without a leading `www.`. */
	sites: number;
	cacheBytes: number;
}

/** What each request resolves to when it succeeds. */
export interface RequestResults {
	"app.info": AppInfo;
	"app.menu": null;
	"app.copy": null;
	"app.trayMenu": TrayEntry[];
	"app.setStartAtLogin": null;
	"onboarding.folders": FolderChoice[];
	"onboarding.tools": ToolCheck[];
	"onboarding.finish": null;
	"about.info": AboutInfo;
	"about.openFolder": null;
	"update.check": null;
	"update.install": null;
	"report.info": ReportInfo;
	"report.summarize": string;
	"report.build": ReportBundle;
	/** The saved file, or null when the save dialog was cancelled. */
	"report.save": { file: string } | null;
	/** The report's id on the server. */
	"report.send": { id: string };
	"window.new": null;
	/** The chosen folder, or null when the dialog was cancelled. */
	"workspace.pickFolder": string | null;
	"workspace.create": Workspace;
	"workspace.createRemote": Workspace;
	"workspace.update": null;
	"workspace.remove": null;
	"workspace.flags": null;
	"workspace.reveal": null;
	"workspace.setDefaultFolder": null;
	"workspace.git": WorkspaceGit;
	"workspace.commands": SlashCommand[];
	/** The folder's git state after the switch. */
	"workspace.switchBranch": WorkspaceGit;
	"workspace.createBranch": WorkspaceGit;
	"workspace.untrusted": string[];
	/** Null when the folder needs no question: trusted, decided, or without project resources. */
	"trust.check": TrustPrompt | null;
	"trust.decide": null;
	"trust.overview": TrustOverview;
	"trust.save": null;
	"trust.setDefault": null;
	"session.create": { sessionId: string };
	"session.open": OpenResult;
	"session.relocate": { sessionId: string };
	"session.prompt": null;
	"session.followUp": null;
	"session.abort": null;
	"session.rename": null;
	"session.flags": null;
	"session.clone": { sessionId: string };
	"session.delete": null;
	/** The saved file, or null when the save dialog was cancelled. */
	"session.export": { file: string } | null;
	"session.importPick": ImportPreview | null;
	"session.import": { sessionId: string };
	"session.details": SessionDetails;
	"session.openFolder": null;
	"session.setModel": null;
	"session.answerDecision": null;
	"session.explainDecision": string;
	"session.openPlanFile": null;
	"session.setApprovalMode": null;
	"session.leavePlanMode": null;
	"session.compact": null;
	"session.cancelActivity": null;
	"session.undoTurn": UndoResult;
	"session.openTurnFile": null;
	"session.openStepOutput": null;
	"session.undoPreview": UndoPreview;
	"session.image": { mimeType: string; data: string };
	"session.copyImage": null;
	"session.saveImage": null;
	"session.queue": string[];
	"session.forkPoints": ForkPoint[];
	/** The fork, and the text of the message it was forked before, for the composer. */
	"session.fork": { sessionId: string; text: string | null };
	"session.commands": SlashCommand[];
	"session.branch": string | null;
	"session.stopCommand": null;
	"session.stopAgent": null;
	"session.addComment": null;
	"session.removeComment": null;
	"session.sendComments": null;
	"session.mention": null;
	"session.tree": SessionTree;
	"session.setLabel": null;
	"session.navigateTree": TreeNavigation;
	"session.copyEntry": null;
	"session.doubleEscape": "tree" | "fork" | "none";
	"session.goal": null;
	"session.dismissGoal": null;
	"session.goalBudgets": GoalBudgets;
	"session.loop": null;
	"session.loopCommand": null;
	"session.loops": LoopsState | null;
	"panel.open": null;
	"design.place": null;
	"design.comment": null;
	"design.snapshot": string;
	"design.present": null;
	"design.export": null;
	/** Where it was saved, relative to the session's folder, or why it was not: it exists, or the user cancelled. */
	"design.save": { kind: "saved"; path: string } | { kind: "exists"; path: string } | { kind: "cancelled" };
	/** How many designs came in; 0 when the user cancelled. */
	"design.import": number;
	"design.putVisual": string;
	"panel.select": null;
	"panel.close": null;
	"panel.toggle": null;
	"panel.seen": null;
	"panel.popOut": null;
	"panel.setWidth": null;
	"side.send": null;
	"side.clear": null;
	"terminal.shells": ShellChoice[];
	"terminal.open": { tabId: string };
	"terminal.signInGh": null;
	"terminal.write": null;
	"terminal.resize": null;
	"terminal.clear": null;
	"terminal.showCommand": null;
	"browser.place": null;
	"browser.newTab": { tabId: string };
	"browser.select": null;
	"browser.navigate": null;
	"browser.go": null;
	"browser.openOutside": null;
	"browser.inspect": null;
	"browser.setDock": null;
	"browser.takeOver": null;
	"browser.handBack": null;
	"browser.servers": null;
	"browser.startServer": null;
	"browser.stopServer": null;
	"browser.openServer": null;
	"browser.serverOutput": null;
	"browser.data": BrowsingData;
	"browser.clearData": null;
	"git.read": ChangesRead;
	"git.stage": null;
	"git.unstage": null;
	"git.revert": null;
	"git.stageAll": null;
	"git.unstageAll": null;
	"git.revertAll": null;
	"git.commits": CommitSummary[];
	"git.draftMessage": string;
	"git.commit": GitOutcome<CommitMade>;
	"git.push": GitOutcome<{ pushedTo: string }>;
	/** Null without gh, signed out of it, or without a pull request for the branch. */
	"git.pullRequest": PullRequest | null;
	"git.createPullRequest": GitOutcome<PullRequest>;
	"git.mergePullRequest": GitOutcome<null>;
	"git.setIdentity": null;
	"git.addRemote": null;
	"git.init": null;
	"files.list": FolderListing;
	"files.read": FileView;
	"files.search": string[];
	"files.open": null;
	"files.openComparison": null;
	"files.comparison": ComparisonView;
	"files.comparisonMode": null;
	"files.write": FileSave;
	"files.copyPath": null;
	"files.reveal": null;
	"files.editor": EditorInfo;
	"files.openInEditor": null;
	"files.openDefault": null;
	"files.complete": FileHit[];
	"models.list": ModelSummary[];
	"models.refresh": CatalogRefresh;
	"models.reload": null;
	"models.setDefault": null;
	"models.setThinking": null;
	"models.clearThinking": null;
	"settings.setDefaultThinking": null;
	"settings.setCacheWarming": null;
	"settings.hideExtraUsageWarning": null;
	"settings.permissions": PermissionSettings;
	"settings.setTranscriptDetail": null;
	"settings.setApprovalMode": null;
	"settings.shared": SharedSettingsView;
	"settings.setShared": null;
	"settings.setDesktop": null;
	"settings.editors": EditorsView;
	"settings.setDataFolder": null;
	"settings.openFile": null;
	"settings.sites": WorkspaceSites[];
	"settings.removeSite": null;
	"settings.instructions": InstructionFiles;
	"settings.subagents": SubagentFiles;
	"settings.worktrees": WorktreeList;
	"settings.removeWorktree": null;
	"extensions.read": ExtensionsView;
	"extensions.plan": InstallPlan;
	"extensions.install": null;
	"extensions.update": null;
	"extensions.remove": null;
	"extensions.dismissTask": null;
	"extensions.checkUpdates": PackageUpdateInfo[];
	"extensions.toggle": null;
	"extensions.choose": null;
	"extensions.reloadSessions": { reloaded: number; busy: number };
	"mcp.read": McpView;
	"mcp.save": null;
	"mcp.remove": null;
	"mcp.setEnabled": null;
	"mcp.setExposure": null;
	"mcp.log": McpLog;
	"mcp.command": null;
	"hooks.read": HooksView;
	"auth.signIn": { signInId: string };
	"auth.answer": null;
	"auth.end": null;
	"auth.signOut": null;
	"providers.saveCustom": null;
	"providers.removeCustom": null;
	"providers.saveCustomModel": null;
	"providers.removeCustomModel": null;
	/** The model ids the endpoint lists. */
	"providers.fetchModels": string[];
	"search.query": SearchResults;
	"file.reveal": null;
	"servers.refresh": ServersView;
	"servers.importable": ImportableHosts;
	"servers.add": { serverId: string };
	"servers.import": null;
	"servers.update": null;
	"servers.remove": null;
	"servers.test": ServerTest;
	"servers.connect": null;
	"servers.disconnect": null;
	"servers.listDir": RemoteFolder;
	"servers.openConfig": ConfigOpening;
	"servers.answer": null;
	/** The chosen file, or null when the dialog was cancelled. */
	"servers.pickKey": string | null;
	"todos.add": { todoId: string };
	"todos.update": null;
	"todos.remove": null;
	"todos.retryTitle": null;
	"todos.prompt": string;
	"todos.optimize": string;
}

export type RequestErrorCode = "unknown_request" | "bad_request" | "failed";

export type Response<T> = { kind: "ok"; value: T } | { kind: "error"; code: RequestErrorCode; message: string };

/** State of the window the renderer runs in. */
export interface WindowState {
	focused: boolean;
	fullscreen: boolean;
}

/** Commands the menu and its shortcuts send to the focused window. */
export type AppCommand =
	| { kind: "new-session" }
	| { kind: "search" }
	| { kind: "import" }
	/** Settings at a page: the menu's Settings, Help › About Diffra and Help › Report a problem. */
	| { kind: "settings"; page: SettingsPage }
	/** A system notification about the session was clicked. */
	| { kind: "open-session"; sessionId: string }
	/** The Files pane, popped out into its own window, mentions a file in the session's message box. */
	| { kind: "mention"; sessionId: string; text: string };

/** Key, snapshot and event types of each stream. A null key means one instance per window or per app. */
export interface Streams {
	window: { key: null; snapshot: WindowState; event: WindowState };
	commands: { key: null; snapshot: null; event: AppCommand };
	workspaces: { key: null; snapshot: WorkspacesSnapshot; event: WorkspacesSnapshot };
	session: { key: string; snapshot: SessionSnapshot; event: SessionEvent };
	/** Providers, available models, defaults and custom providers; each event is the whole new snapshot. */
	models: { key: null; snapshot: ModelsSnapshot; event: ModelsSnapshot };
	/** One sign-in, keyed by its id; each event is its new state. */
	signIn: { key: string; snapshot: SignInState; event: SignInState };
	/** The desktop's own settings; each event is the whole new snapshot. */
	settings: { key: null; snapshot: DesktopSettings; event: DesktopSettings };
	/** One subagent's task, calls and answer, keyed by `itemKey(sessionId, agentId)`. */
	subagent: { key: string; snapshot: SubagentLog; event: SubagentEvent };
	/** The end of a background command's output, keyed by `itemKey(sessionId, commandId)`; events are new output. */
	output: { key: string; snapshot: string; event: string };
	/** A session's side task, keyed by the session id. */
	side: { key: string; snapshot: SideTaskSnapshot; event: SideTaskEvent };
	/** A shell tab's output, keyed by `itemKey(sessionId, tabId)`: the end of what it wrote, then what it writes. */
	terminal: { key: string; snapshot: string; event: TerminalOutput };
	/** The changes on disk in a session's folder, keyed by the session id; main watches it while windows follow. */
	files: { key: string; snapshot: FilesWatch; event: FilesChange };
	/** The package install, update or removal that runs or ran last; each event is its new state. */
	packages: { key: null; snapshot: PackageTask; event: PackageTask };
	/** Where the app's own update stands; each event is its new state. */
	update: { key: null; snapshot: UpdateState; event: UpdateState };
	/** The SSH servers with their states and open questions; each event is the whole new view. */
	servers: { key: null; snapshot: ServersView; event: ServersView };
	/** The Todos view's todos; each event is the whole new view. */
	todos: { key: null; snapshot: TodosView; event: TodosView };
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
