// Runs the open sessions in the main process: one SDK runtime each, bound to the desktop's extension UI,
// with a `session` stream windows subscribe to. Sessions outlive the windows that show them. A session is
// known by its SDK session id; when its runtime switches to another session, its windows follow. Each
// runtime keeps its own copy of credentials, models.json and settings: after the app changes them, the
// host makes every open session read them again. What extensions ask the user waits in each session's
// decision queue until a window answers it. Each session also has its right panel, what the overview card shows
// (extension statuses and widgets, background commands, context and cost, what the agent read), its subagents' logs,
// its side task,
// the review comments of its Changes pane, its terminal tabs, its browser tabs and dev servers, and its Files pane's
// folder and file; sessions get the desktop's own tools (`show_pane`, the terminal and the browser tools) next to the
// CLI's built-in extensions. What a session's extensions report (load errors, conflicts, errors in their handlers, UI
// the desktop cannot host) and the MCP tools they registered are read here for the Extensions view. The session tree
// (labels, moving to another point with a branch summary), the goal (`/goal`, followed through its status line) and
// loops (`/loop`) go through what the SDK and the CLI's extensions offer hosts. A session in a workspace on an SSH
// server runs its tools, terminal tabs, Files and Changes there (remote-session.ts, remote-tools.ts),
// untrusted for project resources, with that folder's context files.
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import {
	type AgentSession,
	type AgentSessionEvent,
	type AgentSessionRuntime,
	builtInExtensions,
	type CreateAgentSessionRuntimeFactory,
	createAgentSessionFromServices,
	createAgentSessionRuntime,
	createAgentSessionServices,
	getAgentDir,
	type InlineExtension,
	initTheme,
	ModelRuntime,
	type SessionEntry,
	SessionManager,
	SettingsManager,
} from "@diffra-ai/cli";
import { goalWorks, type SessionActivity } from "../shared/app-shell.ts";
import type { BrowserState } from "../shared/browser.ts";
import type { ChangeScope, ReviewComment } from "../shared/changes.ts";
import type { ApprovalMode, ApprovalState, ApprovalTier, Decision, StartApproval } from "../shared/decisions.ts";
import {
	type Artboard,
	type ArtboardPlace,
	artboardKey,
	artboardsOf,
	type DesignsState,
	type DesignTheme,
} from "../shared/design.ts";
import type { ExtensionIssue } from "../shared/extensions.ts";
import type { FileComparison, FilesState, FileTarget, LineRange } from "../shared/files.ts";
import {
	type GoalBudgets,
	type GoalCommand,
	type GoalState,
	goalBudgets,
	goalFromStatus,
	goalMessage,
	NO_GOAL,
	readGoalCommand,
} from "../shared/goal.ts";
import type {
	DecisionAnswer,
	ForkPoint,
	ImageAttachment,
	QueueAction,
	SessionDetails,
	SessionState,
	SlashCommand,
	TreeNavigation,
	UndoPreview,
	UndoResult,
} from "../shared/ipc.ts";
import { type LoopSchedule, type LoopsState, loopMaxAgeDays, loopMessage, readLoopCommand } from "../shared/loops.ts";
import type { CacheWarming, CatalogRefresh, ModelRef, ModelSummary, ThinkingLevel } from "../shared/models.ts";
import { type AgentPane, activeTab, type BuiltPane, type PanelState, type PanelTab, tabKey } from "../shared/panes.ts";
import {
	applySessionEvent,
	COMMAND_OUTPUT_LIMIT,
	type ImageRef,
	itemKey,
	type NoticeLevel,
	type SessionEvent,
	type SessionQueue,
	type SessionSnapshot,
} from "../shared/session.ts";
import type { SessionTree } from "../shared/session-tree.ts";
import type { StringKey } from "../shared/strings.ts";
import type { CommandSource, ShellChoice, ShellKind } from "../shared/terminals.ts";
import type { BrowserService, BrowserSessionContext } from "./browser-service.ts";
import { draftCommitMessage } from "./commit-message.ts";
import { DECISION_ENTRY, type DecisionData } from "./decision-records.ts";
import { DecisionQueue, type DecisionSpec } from "./decisions.ts";
import { type DesignFolder, localDesignFolder, remoteDesignFolder } from "./design-folder.ts";
import { designTools } from "./design-tools.ts";
import {
	DESIGN_LAYOUT_ENTRY,
	DESIGN_SNAPSHOT_ENTRY,
	DESIGN_UNDO_ENTRY,
	type Design,
	type DesignReplay,
	DesignStore,
	summarize,
	undoBlockers,
} from "./designs.ts";
import { desktopTools } from "./desktop-tools.ts";
import { DevServers } from "./dev-servers.ts";
import { EDITOR_TARGET_VARIABLE, type EditorLaunch, editorShellLine } from "./editor.ts";
import { FileIndex } from "./file-index.ts";
import { FileService, type SessionFiles } from "./file-service.ts";
import { type ChangeForMessage, GitService, type TreeStatus } from "./git-service.ts";
import { type ImageData, ImageStore, imageBytes } from "./image-store.ts";
import { machineGitFiles, machineToolRunner } from "./machine-tools.ts";
import { describeModel, refreshCatalogs } from "./model-catalog.ts";
import { ExtensionDisplays, summarizeCommand } from "./monitor.ts";
import { closeTab, newPanel, openTab, popPanel, seeTab, showTab, syncTabs, togglePanel } from "./panel.ts";
import { samePath } from "./paths.ts";
import { listRemoteFiles, RemoteFiles } from "./remote-files.ts";
import {
	REMOTE_OFF,
	type RemoteTarget,
	remoteContextFiles,
	remoteFolderExtension,
	remoteShell,
	remoteSpawn,
} from "./remote-session.ts";
import { remoteToolDefinitions } from "./remote-tools.ts";
import { addComment, type NewComment, type NewDesignComment, removeComment, reviewMessage } from "./review.ts";
import { firstLine } from "./session-catalog.ts";
import { cacheWarmingState, measureEntries, sessionUsage } from "./session-details.ts";
import { entryCopyText, readTree, treeFilter } from "./session-tree.ts";
import { fastModel, SideTask } from "./side-task.ts";
import { itemSource, sourcesOf } from "./sources.ts";
import { Stream } from "./streams.ts";
import { SubagentLogs } from "./subagents.ts";
import { type RunResult, type SpawnPty, spawnPty, TerminalService } from "./terminal-service.ts";
import { findShells } from "./terminal-shells.ts";
import { type TodoToolsHost, todoTools } from "./todo-tools.ts";
import { TranscriptMapper } from "./transcript.ts";
import { withBackgroundAgentStatus } from "./transcript-agents.ts";
import { isOutputFile, shortPath } from "./transcript-steps.ts";
import { scopedTurns, type TurnChange, turnChanges } from "./turn-diff.ts";
import { createDesktopUIContext } from "./ui-bridge.ts";
import { undoPreview } from "./undo-preview.ts";

export interface SessionHostOptions {
	/** Looks up the strings main writes into transcripts, in the interface language. */
	t: (key: StringKey, values?: Record<string, string>) => string;
	/** Called when a session opens or closes, or a session's title or state changes. */
	onChange: () => void;
	/** A session's runtime now runs another session, which keeps the first one's panel. */
	onMoved?: (from: string, to: string) => void;
	/** A session closed and is forgotten. */
	onClosed?: (id: string) => void;
	/** A run ended while no window showed the session. */
	onUnseenRun: (id: string) => void;
	/** A run ended that the user did not stop, or a goal stopped working; the app tells the user unless they look. */
	onRunEnd?: (id: string, end: RunEnd) => void;
	/** A session opened a decision; the app tells the user when no window shows it. */
	onDecision: (id: string, decision: Decision) => void;
	/** Whether sessions in a folder load its project resources. */
	trusted: (cwd: string) => boolean;
	/** The extensions every session loads besides the desktop's tools; the CLI's built-in ones unless a test passes its own. */
	extensionFactories?: InlineExtension[];
	/** Registers extra providers in each session's model runtime; the end-to-end entry adds its fake providers. */
	registerProviders?: (modelRuntime: ModelRuntime) => void;
	/** Variables terminal tabs get on top of the app's environment; the end-to-end entry gives them a home of their own. */
	terminalEnv?: Record<string, string>;
	/** Starts terminal tabs' shells; node-pty unless a test passes a fake. */
	spawnPty?: SpawnPty;
	/** What the gh sign-in terminal types; the end-to-end entry runs its fake gh, so no test reaches GitHub. */
	ghSignIn?: string;
	/** Makes a session's browser; the app's makes WebContentsViews. Sessions have no browser without it (unit tests). */
	createBrowser?: (context: BrowserSessionContext) => BrowserService;
	/**
	 * Draws an artboard of a session's design as a PNG (base64), for `design_screenshot`; the app's draws in a hidden
	 * window (design-render.ts). Unit tests leave it out: the tool fails.
	 */
	screenshotDesign?: (token: string, design: Design, board: Artboard, theme: DesignTheme) => Promise<string>;
	/** A bundled design resource by its path, or the list of them for ""; unit tests leave it out. */
	designResource?: (path: string) => Promise<string>;
	/**
	 * What the Files pane reads besides the folder: git's statuses (the app's git service) and name search (the app's
	 * file index). Unit tests leave it out: no statuses, and a file index of their own.
	 */
	files?: FilesSources;
	/**
	 * The SSH server a workspace's sessions run on, connected or not; null for this machine. Unit tests
	 * leave it out: every session is local.
	 */
	remote?: (workspaceId: string) => Promise<RemoteTarget | null>;
	/** The user's todos, for the agent's todo tools; unit tests leave it out: sessions have no todo tools. */
	todos?: TodoToolsHost;
}

/** Where the Files pane gets git's statuses and its name search from. */
export interface FilesSources {
	treeStatus: (cwd: string) => Promise<TreeStatus | null>;
	/** `list` lists a remote folder's files in place of a walk of `folder` on this machine. */
	search: (folder: string, query: string, limit: number, list?: () => Promise<string[]>) => Promise<string[]>;
}

/**
 * How a run or a goal ended: a run that finished or failed while no goal works on (a goal's runs end one after the
 * other), or a goal that is complete or stopped (paused, blocked or out of budget).
 */
export type RunEnd = "done" | "failed" | "goal-complete" | "goal-stopped";

/** An open session as the sidebar sees it. */
export interface OpenSession {
	id: string;
	workspaceId: string;
	cwd: string;
	file: string | undefined;
	title: string | null;
	state: SessionState;
	/** The last time a run started or ended, in milliseconds since the epoch. */
	active: number;
	/** Its messages, counted as the SDK counts a session file's: the catalog's count of an open file lags behind. */
	messageCount: number;
}

/** The sessions open in this app, by SDK session id. */
export class SessionHost {
	private readonly options: SessionHostOptions;
	private readonly extensionFactories: InlineExtension[];
	private readonly sessions = new Map<string, HostedSession>();

	constructor(options: SessionHostOptions) {
		this.options = options;
		this.extensionFactories = [
			...(options.extensionFactories ?? builtInExtensions).map(withBackgroundAgentStatus),
			desktopTools({
				showPane: (id, pane) => this.sessions.get(id)?.showPane(pane),
				readTerminal: (id, tab, lines) => this.require(id).terminals.read(tab, lines),
				runInTerminal: (id, run, signal, onOutput) => this.require(id).runInTerminal(run, signal, onOutput),
				showFile: (id, path, lines) => this.require(id).showFile(path, lines),
				browser: (id) => this.browser(id),
			}),
			designTools({
				designs: (id) => this.require(id).designs,
				designChanged: (id) => this.require(id).designsChanged(true),
				turnId: (id) => this.require(id).designTurnId(),
				screenshot: (id, design, board, theme) => {
					if (!options.screenshotDesign) throw new Error("This session cannot draw designs.");
					return options.screenshotDesign(this.require(id).designToken, design, board, theme);
				},
				resource: (path) => {
					if (!options.designResource) throw new Error("This session has no design resources.");
					return options.designResource(path);
				},
			}),
			...(options.todos ? [todoTools(options.todos)] : []),
		];
		// Extensions read ctx.ui.theme; the SDK's theme must exist before the first session binds.
		initTheme();
	}

	/** The open sessions, in the order they were opened. */
	list(): OpenSession[] {
		return [...this.sessions.values()].map((session) => session.describe());
	}

	/** What the open sessions do, for the tray and the question before quitting. */
	activity(): SessionActivity[] {
		return [...this.sessions.values()].map((session) => session.activity());
	}

	/** Pauses the goals that work, as `/goal pause` in each session. */
	pauseGoals(): void {
		for (const session of this.sessions.values()) {
			if (goalWorks(session.activity().goal)) this.goal(session.id, { kind: "pause" });
		}
	}

	/** The SDK session of an open session, for a problem report about it. */
	agentSession(id: string): AgentSession {
		return this.require(id).session;
	}

	isOpen(id: string): boolean {
		return this.sessions.has(id);
	}

	/** The stream of one open session. */
	stream(id: string): Stream<"session"> | undefined {
		return this.sessions.get(id)?.stream;
	}

	/**
	 * Starts a new session in a folder of a workspace, with `model` or the default model and in the approval mode
	 * `approval` picks (the default mode without one), and returns its id.
	 */
	async create(
		workspaceId: string,
		cwd: string,
		model: ModelRef | null = null,
		approval: StartApproval = { tier: null, plan: false },
	): Promise<string> {
		const remote = (await this.options.remote?.(workspaceId)) ?? null;
		// Refused before the session exists, so a refusal leaves none behind.
		if (approval.tier === "yolo" && (remote !== null || !this.options.trusted(cwd))) {
			throw new Error("Full access is for trusted projects only.");
		}
		const id = await this.start(workspaceId, cwd, SessionManager.create(cwd, remote?.sessionDir), remote);
		if (model) await this.setModel(id, model);
		if (approval.tier) this.setApprovalMode(id, approval.tier);
		if (approval.plan) this.setApprovalMode(id, "plan");
		return id;
	}

	/** Opens a session file, in `cwd` when given instead of the folder it was started in, and returns its id. */
	open(file: string, workspaceId: string, cwd?: string): Promise<string> {
		return this.adopt(workspaceId, SessionManager.open(file, undefined, cwd));
	}

	/** Opens the session a session manager holds, such as a fork, and returns its id. */
	async adopt(workspaceId: string, sessionManager: SessionManager): Promise<string> {
		const remote = (await this.options.remote?.(workspaceId)) ?? null;
		return this.start(workspaceId, sessionManager.getCwd(), sessionManager, remote);
	}

	/** Copies an exported session file into a workspace folder's sessions and opens it. */
	async importFile(file: string, workspaceId: string, cwd: string): Promise<string> {
		const id = await this.create(workspaceId, cwd);
		const session = this.require(id);
		await session.runtime.importFromJsonl(file, cwd);
		return session.id;
	}

	/** Sends a message: it starts a run, or steers the run that is going on. */
	prompt(id: string, text: string, images: ImageAttachment[] = []): void {
		this.require(id).send(text, images, "steer");
	}

	/** Sends a message for after the current run, or starts a run when none is going on. */
	followUp(id: string, text: string, images: ImageAttachment[] = []): void {
		this.require(id).send(text, images, "followUp");
	}

	/** Compacts a session's context; how it went shows in its transcript. */
	compact(id: string, instructions: string | null): void {
		// compaction_end reports a failure into the transcript; the rejection says the same.
		this.require(id)
			.session.compact(instructions ?? undefined)
			.catch(() => {});
	}

	/** Cancels a compaction, a branch summary or a retry the session waits for. */
	cancelActivity(id: string): void {
		const session = this.require(id).session;
		if (session.isCompacting) {
			session.abortCompaction();
			session.abortBranchSummary();
		}
		if (session.isRetrying) session.abortRetry();
	}

	/** The session file's tree, with the Tree view's starting filter and whether it asks about branch summaries. */
	tree(id: string): SessionTree {
		const session = this.require(id).session;
		return readTree(session.sessionManager, {
			filter: treeFilter(session.settingsManager.getTreeFilterMode()),
			skipSummaryQuestion: session.settingsManager.getBranchSummarySkipPrompt(),
		});
	}

	/** Labels an entry of the session's tree, or removes its label, as the CLI's tree does. */
	setLabel(id: string, entryId: string, label: string | null): void {
		this.require(id).session.sessionManager.appendLabelChange(entryId, label ?? undefined);
	}

	/** Moves the session to another point of its tree, as the CLI's `/tree` does. */
	navigateTree(id: string, entryId: string, summary: { instructions: string | null } | null): Promise<TreeNavigation> {
		return this.require(id).navigateTree(entryId, summary);
	}

	/** The whole text of an entry of the session's tree, for Copy. */
	entryText(id: string, entryId: string): string {
		const entry = this.require(id).session.sessionManager.getEntry(entryId);
		const text = entry ? entryCopyText(entry) : null;
		if (text === null) throw new Error("This entry has no text to copy.");
		return text;
	}

	/** What Esc twice on an empty message box does in the session. */
	doubleEscape(id: string): "tree" | "fork" | "none" {
		return this.require(id).session.settingsManager.getDoubleEscapeAction();
	}

	/** Runs a `/goal` command in the session. */
	goal(id: string, command: GoalCommand): void {
		this.require(id).send(goalMessage(command), [], "steer");
	}

	/** Hides a goal that is complete. */
	dismissGoal(id: string): void {
		this.require(id).dismissGoal();
	}

	/** The budgets the session's settings give new goals. */
	goalBudgets(id: string): GoalBudgets {
		return goalBudgets(this.require(id).session.settingsManager.getSettings().goals ?? {});
	}

	/** Starts a loop with `/loop`; the cron extension runs it now and then on its schedule. */
	loop(id: string, prompt: string, schedule: LoopSchedule): void {
		if (schedule.kind === "self-paced" && prompt.trim() === "")
			throw new Error("A loop Diffra paces needs a prompt.");
		this.require(id).send(loopMessage(prompt, schedule), [], "steer");
	}

	/** Lists the session's loops into its transcript, or cancels them all. */
	loopCommand(id: string, command: "list" | "clear"): void {
		this.require(id).send(`/loop ${command}`, [], "steer");
	}

	/** Whether an open session runs loops and has scheduled one; null for a session that is not open. */
	loops(id: string): LoopsState | null {
		return this.sessions.get(id)?.loopsState() ?? null;
	}

	/**
	 * Restores the files and the designs a turn changed, unless the SDK refuses or a later turn changed one of its
	 * designs; paths come back relative to the session's folder. The designs are checked first, so a refusal changes
	 * neither; they go back after the files, with a design-undo entry the replay skips the turn by.
	 */
	async undoTurn(id: string, turnId: string): Promise<UndoResult> {
		const hosted = this.require(id);
		const session = hosted.session;
		const replay = hosted.designs.current();
		const designs = replay.turns.get(turnId)?.size ?? 0;
		if (designs > 0) {
			if (session.isStreaming) return { kind: "refused", reason: "running", paths: [] };
			if (replay.undone.has(turnId)) return { kind: "refused", reason: "already-undone", paths: [] };
			const blockers = undoBlockers(replay, turnId);
			if (blockers.length > 0) return { kind: "refused", reason: "design-later-turn", paths: blockers };
		}
		const files = session.getTurnFileChanges().some((turn) => turn.turnId === turnId);
		if (files || designs === 0) {
			// The SDK restores files on this machine's disk; a remote session records no turns to undo (v1).
			if (hosted.remote) throw new Error("Undo works on this machine only.");
			const result = await session.undoTurn(turnId);
			if (result.kind === "refused") {
				const cwd = session.sessionManager.getCwd();
				return { kind: "refused", reason: result.reason, paths: result.paths.map((path) => shortPath(path, cwd)) };
			}
		}
		if (designs > 0) hosted.undoDesigns(turnId);
		return { kind: "undone" };
	}

	/**
	 * What undoing a turn would restore, what it cannot and why, and the commands whose changes it does not track,
	 * as far as the SDK tells before anything is written.
	 */
	undoPreview(id: string, turnId: string): UndoPreview {
		const hosted = this.require(id);
		const session = hosted.session;
		return undoPreview(
			session.getTurnFileChanges(),
			turnId,
			session.sessionManager.getBranch(),
			session.sessionManager.getCwd(),
			session.isStreaming,
			hosted.designs.current(),
		);
	}

	/** An image of a session's conversation, or of a design comment, by the id its item or comment carries. */
	image(id: string, imageId: string): ImageData {
		const image = this.require(id).image(imageId);
		if (!image) throw new Error(this.options.t("image.gone"));
		return image;
	}

	/**
	 * Takes messages off a session's queue and returns the texts that go back into the box: one to edit, remove or
	 * send now as steering, or all of them. The SDK clears its queue only as a whole, so one message comes off alone
	 * only while it is the only one waiting.
	 */
	takeQueue(id: string, action: QueueAction): string[] {
		return this.require(id).takeQueue(action);
	}

	/** The absolute path of a file a turn changed, given as the transcript shows it. */
	turnFile(id: string, turnId: string, path: string): string {
		const session = this.require(id).session;
		const cwd = session.sessionManager.getCwd();
		const file = session
			.getTurnFileChanges()
			.find((turn) => turn.turnId === turnId)
			?.files.find((changed) => shortPath(changed.path, cwd) === path);
		if (!file) throw new Error(`The turn changed no file ${path}.`);
		return file.path;
	}

	/**
	 * The file the SDK kept a step's whole output in, by the step's id, as the step's result named it. A session
	 * file from elsewhere can name any path there, so only the SDK's own output files are given.
	 */
	stepOutput(id: string, stepId: string): string {
		const file = this.require(id).fullOutput(stepId);
		if (file === undefined || !isOutputFile(file)) throw new Error("This step has no full output.");
		// The SDK writes them to the system's temporary folder, which the system clears.
		if (!existsSync(file)) throw new Error(this.options.t("step.fullOutputGone"));
		return file;
	}

	/** The files the latest turn that changed files (and was not undone) changed, as absolute paths. */
	lastTurnFiles(id: string): string[] {
		const turns = this.require(id).session.getTurnFileChanges();
		return turns.findLast((turn) => !turn.undone)?.files.map((file) => file.path) ?? [];
	}

	/** What the session's turns changed in the scope, for a folder without a repository. */
	turnChanges(id: string, scope: ChangeScope, turnId?: string): TurnChange[] {
		const session = this.require(id).session;
		const manager = session.sessionManager;
		const turns = scopedTurns(session.getTurnFileChanges(), manager.getBranch(), scope, turnId);
		return turnChanges(turns, manager.getCwd());
	}

	/** Drafts a commit message for a change with the session's fast model. */
	draftCommitMessage(id: string, change: ChangeForMessage): Promise<string> {
		const session = this.require(id).session;
		const model = fastModel(session);
		if (!model) throw new Error(this.options.t("commit.noModel"));
		return draftCommitMessage(session.modelRuntime, model, change);
	}

	/** Adds a review comment to the session's Changes pane. */
	addComment(id: string, comment: NewComment): void {
		this.require(id).changeComments((comments) => addComment(comments, comment));
	}

	/**
	 * Adds a comment on an element of a design's artboard, with up to 4 images, which the session keeps until the
	 * runtime moves to another session.
	 */
	addDesignComment(id: string, comment: NewDesignComment): void {
		const hosted = this.require(id);
		const design = hosted.designs.get(comment.design);
		if (!design) throw new Error(`There is no design ${comment.design}.`);
		const board: Artboard =
			comment.board.kind === "viewport"
				? { kind: "viewport", design: design.name, viewport: comment.board.viewport }
				: { kind: "slide", design: design.name, slide: comment.board.slide };
		if (!artboardsOf(summarize(design)).some((known) => artboardKey(known) === artboardKey(board))) {
			throw new Error(`${design.name} has no artboard ${artboardKey(board)}.`);
		}
		const images = comment.images.map((image) => hosted.keepCommentImage(image));
		hosted.changeComments((comments) =>
			addComment(comments, {
				kind: "design",
				design: design.name,
				board: comment.board,
				selector: comment.selector,
				html: comment.html,
				text: comment.text,
				images,
			}),
		);
	}

	/** Removes a review comment. */
	removeComment(id: string, commentId: string): void {
		this.require(id).changeComments((comments) => removeComment(comments, commentId));
	}

	/**
	 * Sends the review comments not sent yet as one user message (with the design comments' images, in order), after
	 * the run that goes on or right away, and marks them sent.
	 */
	sendComments(id: string): void {
		const hosted = this.require(id);
		const unsent = hosted.reviewComments().filter((comment) => !comment.sent);
		if (unsent.length === 0) throw new Error("There are no comments to send.");
		const images = unsent.flatMap((comment) => (comment.kind === "design" ? comment.images : []));
		hosted.send(reviewMessage(unsent, this.options.t), hosted.commentAttachments(images), "followUp");
		hosted.changeComments((comments) => comments.map((comment) => ({ ...comment, sent: true })));
	}

	/** The user messages of an open session's branch, which it can be forked before. */
	forkPoints(id: string): ForkPoint[] {
		return this.require(id).session.getUserMessagesForForking();
	}

	/** The `/` commands an open session has: its extensions' commands, prompt templates and skills. */
	commands(id: string): SlashCommand[] {
		const session = this.require(id).session;
		const skills = session.settingsManager.getEnableSkillCommands() ? session.resourceLoader.getSkills().skills : [];
		return [
			...session.extensionRunner.getRegisteredCommands().map(
				(command): SlashCommand => ({
					name: command.invocationName,
					description: command.description ?? null,
					source: "extension",
					hint: null,
				}),
			),
			...session.promptTemplates.map(
				(template): SlashCommand => ({
					name: template.name,
					description: template.description || null,
					source: "prompt",
					hint: template.argumentHint ?? null,
				}),
			),
			...skills.map(
				(skill): SlashCommand => ({
					name: `skill:${skill.name}`,
					description: skill.description || null,
					source: "skill",
					hint: null,
				}),
			),
		];
	}

	/** What the open sessions' extensions reported: of the sessions in `folder`, or of every session; each once. */
	issues(folder: string | null): ExtensionIssue[] {
		const inFolder = folder === null ? () => true : samePath(folder);
		const seen = new Set<string>();
		return [...this.sessions.values()]
			.filter((hosted) => inFolder(hosted.session.sessionManager.getCwd()))
			.flatMap((hosted) => hosted.issues())
			.filter((issue) => {
				const key = JSON.stringify(issue);
				if (seen.has(key)) return false;
				seen.add(key);
				return true;
			});
	}

	/** The open sessions in a folder, the most recently active first. */
	sessionsIn(folder: string): OpenSession[] {
		const inFolder = samePath(folder);
		return this.list()
			.filter((session) => inFolder(session.cwd))
			.sort((a, b) => b.active - a.active);
	}

	/**
	 * The tools a session's MCP servers registered (`mcp__<server>__...`) by namespace with their exposure, and whether
	 * codemode or tool search is active, through which tools that are not declared to the model are reached.
	 */
	mcpState(id: string): { tools: Array<{ namespace: string | undefined; exposure: string }>; indirect: boolean } {
		const session = this.require(id).session;
		const active = session.getActiveToolNames();
		return {
			tools: session
				.getAllTools()
				.filter((tool) => tool.namespace?.name.startsWith("mcp__"))
				.map((tool) => ({ namespace: tool.namespace?.name, exposure: tool.exposure })),
			indirect: active.includes("codemode") || active.includes("tool_search"),
		};
	}

	/** Runs the MCP extension's own `/mcp login|logout|reconnect <server>` in a session, as typing it there would. */
	mcpCommand(id: string, action: "login" | "logout" | "reconnect", server: string): void {
		this.require(id).send(`/mcp ${action} ${server}`, [], "steer");
	}

	/**
	 * Loads the open sessions' resources again (`/reload`), of a folder or all of them, after packages, resource
	 * switches or MCP servers changed. Idle sessions reload before this resolves; a session that runs or compacts
	 * reloads once it settles. Returns how many reloaded and how many wait.
	 */
	async reloadResources(folder: string | null): Promise<{ reloaded: number; busy: number }> {
		const inFolder = folder === null ? () => true : samePath(folder);
		const sessions = [...this.sessions.values()].filter((hosted) => inFolder(hosted.session.sessionManager.getCwd()));
		const busy = sessions.filter((hosted) => hosted.busy());
		for (const hosted of busy) {
			hosted.requestReload().catch((error: unknown) => {
				console.error(`Session ${hosted.id} could not reload its resources`, error);
			});
		}
		const idle = sessions.filter((hosted) => !busy.includes(hosted));
		await Promise.all(idle.map((hosted) => hosted.requestReload()));
		return { reloaded: idle.length, busy: busy.length };
	}

	/** Stops the current run and waits until the session is idle. */
	async abort(id: string): Promise<void> {
		await this.require(id).session.abort();
	}

	/** Names an open session. */
	rename(id: string, name: string): void {
		this.require(id).session.setSessionName(name);
	}

	/** Counts, tokens, costs and cache warming of an open session. */
	details(id: string): SessionDetails {
		const hosted = this.require(id);
		const { title, cwd, file } = hosted.describe();
		const session = hosted.session;
		return {
			id,
			title,
			// A remote session's folder is on its machine; `cwd` is the local folder that stands for it.
			cwd: hosted.remote?.paths.remoteCwd ?? cwd,
			file: file ?? null,
			...measureEntries(session.sessionManager.getEntries()),
			cacheWarming: { mode: session.settingsManager.getCacheWarmingMode(), state: cacheWarmingState(session) },
		};
	}

	/** Writes an open session to a file: HTML with the whole tree, or JSONL with the current branch. */
	async export(id: string, format: "html" | "jsonl", file: string): Promise<void> {
		const session = this.require(id).session;
		if (format === "html") await session.exportToHtml(file);
		else session.exportToJsonl(file);
	}

	/** The models a session can switch to: its runtime's, which may include providers its extensions added. */
	models(id: string): ModelSummary[] {
		const runtime = this.require(id).session.modelRuntime;
		return runtime.getAvailableSnapshot().map((model) => describeModel(model, runtime));
	}

	/** Refreshes a session's model catalogs over the network; this also reads models.json again. */
	refreshCatalogs(id: string): Promise<CatalogRefresh> {
		return refreshCatalogs(this.require(id).session.modelRuntime);
	}

	/** Switches a session to another model, with that model's thinking level. */
	async setModel(id: string, ref: ModelRef): Promise<void> {
		const hosted = this.require(id);
		const model = hosted.session.modelRuntime.getModel(ref.provider, ref.id);
		if (!model) throw new Error(`No model ${ref.provider}/${ref.id}.`);
		await hosted.session.setModel(model);
		hosted.publishModel();
	}

	/** Sets the session's thinking level when it uses `model`; the level is clamped to what the model supports. */
	applyThinking(id: string, model: ModelRef, level: ThinkingLevel): void {
		const hosted = this.require(id);
		const current = hosted.session.model;
		if (current?.provider !== model.provider || current.id !== model.id) return;
		hosted.session.setThinkingLevel(level);
		hosted.publishModel();
	}

	/**
	 * Makes every open session read credentials and models.json again, for the given providers or all of
	 * them, after a sign-in, a sign-out or a change to custom providers.
	 */
	async syncModels(providers?: string[]): Promise<void> {
		await Promise.all(
			[...this.sessions.values()].map(async (hosted) => {
				try {
					await hosted.session.modelRuntime.refresh({ allowNetwork: false, providers });
					hosted.publishModel();
				} catch (error) {
					console.error(`Session ${hosted.id} could not read the changed models`, error);
				}
			}),
		);
	}

	/** Makes every open session read the settings file again after the app changed it. */
	async reloadSettings(): Promise<void> {
		await Promise.all(
			[...this.sessions.values()].map(async (hosted) => {
				await hosted.session.settingsManager.reload();
				// A session that never changed its mode follows the default mode in the settings.
				hosted.publishApproval();
			}),
		);
	}

	/** Settles an open decision with a window's answer; throws when the answer does not fit it. */
	answerDecision(id: string, decisionId: string, answer: DecisionAnswer): void {
		this.require(id).decisions.answer(decisionId, answer);
	}

	/** Explains an open approval's tool call with the fast model, in the interface language. */
	explainDecision(id: string, decisionId: string): Promise<string> {
		return this.require(id).decisions.explain(decisionId, this.options.t("decision.explainLanguage"));
	}

	/** The HTML of a visual card, by the session and the card's id; undefined when either is not open. */
	visualHtml(id: string, itemId: string): string | undefined {
		return this.sessions.get(id)?.visualHtml(itemId);
	}

	/** A visual card's title and HTML, for Put on canvas; undefined when it is gone. */
	visual(id: string, itemId: string): { title: string; html: string } | undefined {
		return this.require(id).visual(itemId);
	}

	/**
	 * The open session whose designs' addresses carry `token`, and its folder for the files they link; undefined
	 * when no open session has it (trust boundary: any page can name a token).
	 */
	designSession(token: string): { designs: DesignStore; folder: DesignFolder } | undefined {
		if (token === "") return undefined;
		for (const hosted of this.sessions.values()) {
			if (hosted.designToken === token) return { designs: hosted.designs, folder: hosted.designFolder };
		}
		return undefined;
	}

	/** A session's design with its HTML, for export and Save to project. */
	design(id: string, name: string): Design {
		const design = this.require(id).designs.get(name);
		if (!design) throw new Error(`There is no design ${name}.`);
		return design;
	}

	/** Every design of a session with its HTML, and the artboards' places, for Save to project. */
	allDesigns(id: string): { designs: Design[]; places: Record<string, ArtboardPlace> } {
		const { designs, places } = this.require(id).designs.current();
		return { designs, places };
	}

	/** The token of a session's designs' addresses, for drawing them. */
	designToken(id: string): string {
		return this.require(id).designToken;
	}

	/** A session's folder as designs read and write it. */
	designFolder(id: string): DesignFolder {
		return this.require(id).designFolder;
	}

	/** The user dragged artboards, or Arrange dropped places (null): writes a layout entry. */
	placeArtboards(id: string, places: Record<string, ArtboardPlace | null>): void {
		this.require(id).placeArtboards(places);
	}

	/**
	 * Puts designs on a session's canvas at once (Import canvas…, Put on canvas): a snapshot entry, and a message
	 * that tells the agent which designs came in, for its next turn.
	 */
	putDesigns(id: string, designs: Design[], places: Record<string, ArtboardPlace>, note: string): void {
		this.require(id).putDesigns(designs, places, note);
	}

	/** The file a plan was saved to, by the plan's id (the call that presented it), as its approval named it. */
	planFile(id: string, planId: string): string {
		const file = this.require(id).planFile(planId);
		if (!file) throw new Error("This plan has no file.");
		return file;
	}

	/**
	 * The user opens a pane of a session's panel: the single tab of Files, Changes or Side task; the terminal
	 * shown last, or a new shell when the session has none; the page shown last, or a new tab.
	 */
	openPane(id: string, pane: BuiltPane): void {
		this.require(id).openPane(pane);
	}

	/** The user picks a tab of a session's panel. */
	selectTab(id: string, tab: PanelTab): void {
		this.require(id).selectTab(tab);
	}

	/** Opens a new browser tab at its start page and shows it; returns its id. */
	newBrowserTab(id: string): string {
		const tabId = this.browser(id).newTab();
		this.require(id).changePanel((panel) => openTab(panel, { kind: "browser", id: tabId }));
		return tabId;
	}

	/** A session's browser; throws for a session without one. */
	browser(id: string): BrowserService {
		const browser = this.require(id).browser;
		if (!browser) throw new Error("This session has no browser.");
		return browser;
	}

	/** A session's files, for the Files pane: its folder's tree, reading a file, search, the folder's watcher. */
	files(id: string): SessionFiles {
		return this.require(id).files;
	}

	/** The machine a session runs on besides this one; null for a session on this machine. */
	remote(id: string): RemoteTarget | null {
		return this.require(id).remote;
	}

	/** git for a remote session's Changes pane, with the remote folder it runs in; null for a session on this machine. */
	remoteGit(id: string): { git: GitService; cwd: string } | null {
		const hosted = this.require(id);
		return hosted.git && hosted.remote && { git: hosted.git, cwd: hosted.remote.paths.remoteCwd };
	}

	/** The stream of the changes on disk in a session's folder. */
	filesStream(id: string): Stream<"files"> | undefined {
		return this.sessions.get(id)?.filesStream();
	}

	/** The user opens a file (relative to the session's folder) in a tab of its own, at its lines. */
	openFile(id: string, path: string, lines: LineRange | null): void {
		this.require(id).openFile(path, lines);
	}

	openComparison(id: string, path: string, comparison: FileComparison, mode: NonNullable<FileTarget["mode"]>): void {
		this.require(id).openComparison(path, comparison, mode);
	}

	comparisonMode(id: string, path: string, mode: NonNullable<FileTarget["mode"]>): void {
		this.require(id).comparisonMode(path, mode);
	}

	comparison(id: string, path: string): FileComparison {
		return this.require(id).comparison(path);
	}

	sessionFile(id: string): string | undefined {
		return this.require(id).session.sessionManager.getSessionFile();
	}

	/** Opens a terminal editor in a Terminal tab of the session, with the file from the environment, and shows it. */
	openEditorTab(id: string, launch: Extract<EditorLaunch, { kind: "terminal" }>): void {
		this.require(id).openEditorTab(launch);
	}

	/**
	 * The user closes a tab: a terminal's shell ends, a page closes, a file leaves the open files, and closing the
	 * side task ends it; returns the panel.
	 */
	closeTab(id: string, tab: PanelTab): PanelState {
		return this.require(id).closeTab(tab);
	}

	/** Shows or hides a session's panel; returns the panel. */
	togglePanel(id: string): PanelState {
		return this.require(id).changePanel(togglePanel);
	}

	/** The user looked at a tab Diffra opened. */
	seeTab(id: string, tab: PanelTab): void {
		this.require(id).seeTab(tab);
	}

	/** A session's panel moved into its own window, or back; returns the panel, which stays docked without a pane. */
	setPoppedOut(id: string, poppedOut: boolean): PanelState | undefined {
		return this.sessions.get(id)?.changePanel((panel) => popPanel(panel, poppedOut));
	}

	/** Stops a background command that runs. */
	stopCommand(id: string, commandId: string): void {
		if (!this.require(id).session.stopBackgroundCommand(commandId)) throw new Error("The command is not running.");
	}

	/** The stream of a background command's output. */
	outputStream(id: string, commandId: string): Stream<"output"> | undefined {
		return this.sessions.get(id)?.outputStream(commandId);
	}

	/** The shells a session's terminal tabs can run, its own first. */
	terminalShells(id: string): ShellChoice[] {
		return this.require(id).terminals.choices();
	}

	/** Opens a terminal tab in the session's folder, with a shell or the session's own, and shows it. */
	openTerminal(id: string, shell: ShellKind | null): string {
		const hosted = this.require(id);
		// The shell windows ask for is this machine's (PowerShell on Windows); a remote session has its machine's only.
		const tab = hosted.terminals.open(hosted.remote ? null : shell, "user");
		hosted.showTerminalTab(tab.id);
		return tab.id;
	}

	/** Opens a new terminal tab that signs in to gh, and shows it. */
	signInGh(id: string): void {
		const hosted = this.require(id);
		hosted.showTerminalTab(hosted.terminals.openWith(this.options.ghSignIn ?? "gh auth login").id);
	}

	/** Types into a terminal tab. */
	writeTerminal(id: string, tabId: string, data: string): void {
		this.require(id).terminals.write(tabId, data);
	}

	/** Gives a terminal tab the size of the window that shows it. */
	resizeTerminal(id: string, tabId: string, cols: number, rows: number): void {
		this.require(id).terminals.resize(tabId, cols, rows);
	}

	/** Clears a terminal tab's screen. */
	clearTerminal(id: string, tabId: string): void {
		this.require(id).terminals.clear(tabId);
	}

	/** Opens or selects a read-only output tab for a command in this session. */
	showCommand(id: string, source: CommandSource): void {
		this.require(id).showCommand(source);
	}

	/** The stream of a terminal tab's output. */
	terminalStream(id: string, tabId: string): Stream<"terminal"> | undefined {
		return this.sessions.get(id)?.terminalStream(tabId);
	}

	/** The stream of a subagent's log. */
	subagentStream(id: string, agentId: string): Stream<"subagent"> | undefined {
		return this.sessions.get(id)?.subagents.stream(agentId);
	}

	/** Stops a subagent that runs in the background, as the agent's own `task_stop` does. */
	stopAgent(id: string, agentId: string): void {
		const hosted = this.require(id);
		const taskId = hosted.subagents.taskId(agentId);
		if (!taskId) throw new Error("Only a subagent that runs in the background can be stopped on its own.");
		// A stopper throws when its task already ended, and returns undefined for other extensions' tasks.
		for (const stop of hosted.session.extensionRunner.getTaskStoppers()) if (stop(taskId) !== undefined) return;
		throw new Error("The subagent is no longer running.");
	}

	/** The stream of a session's side task. */
	sideStream(id: string): Stream<"side"> | undefined {
		return this.sessions.get(id)?.sideTask().stream;
	}

	/** Asks a session's side task a question. */
	sideSend(id: string, text: string): Promise<void> {
		return this.require(id).sideTask().send(text);
	}

	/** Ends a session's side task. */
	sideClear(id: string): void {
		this.require(id).side?.clear();
	}

	/** Switches a session to a tier or to plan mode; Full access only in a trusted project. */
	setApprovalMode(id: string, mode: ApprovalTier | "plan"): void {
		const hosted = this.require(id);
		if (mode === "yolo" && !hosted.trusted()) throw new Error("Full access is for trusted projects only.");
		hosted.session.setApprovalMode(mode);
		hosted.publishApproval();
	}

	/** Ends plan mode, back to the mode before it, as `/plan exit` does. */
	leavePlanMode(id: string): void {
		const hosted = this.require(id);
		if (hosted.session.approvalMode !== "plan") return;
		hosted.session.setApprovalMode(hosted.allowed(hosted.session.prePlanApprovalMode ?? "default"));
		hosted.publishApproval();
	}

	/** Applies the cache-warming setting to every open session's warmer. */
	setCacheWarming(mode: CacheWarming): void {
		for (const hosted of this.sessions.values()) hosted.session.setCacheWarmingMode(mode);
	}

	/** Stops a session's runtime and forgets it; its file stays. */
	async close(id: string): Promise<void> {
		const session = this.sessions.get(id);
		if (!session) return;
		this.sessions.delete(id);
		this.options.onClosed?.(id);
		await session.dispose();
		this.options.onChange();
	}

	/** Stops every session; called before the app quits. */
	async dispose(): Promise<void> {
		const sessions = [...this.sessions.values()];
		this.sessions.clear();
		await Promise.all(sessions.map((session) => session.dispose()));
	}

	private async start(
		workspaceId: string,
		cwd: string,
		sessionManager: SessionManager,
		remote: RemoteTarget | null,
	): Promise<string> {
		const runtime = await createAgentSessionRuntime(this.runtimeFactory(remote), {
			cwd,
			agentDir: getAgentDir(),
			sessionManager,
		});
		// The terminal tabs name the machine's shell; a machine that cannot be reached now gets sh's name.
		const shell = remote
			? await remote.machine.facts().then(
					(facts) => facts.shell,
					() => "sh",
				)
			: null;
		const session = new HostedSession(workspaceId, runtime, this.options, remote, shell, (from, to) => {
			this.sessions.delete(from);
			this.sessions.set(to, session);
			this.options.onMoved?.(from, to);
		});
		await session.bind();
		session.reportDiagnostics();
		this.sessions.set(session.id, session);
		this.options.onChange();
		return session.id;
	}

	private require(id: string): HostedSession {
		const session = this.sessions.get(id);
		if (!session) throw new Error(`No open session ${id}.`);
		return session;
	}

	// Called for the first session of a runtime and again when the SDK replaces it (new, fork, switch, import). A
	// remote session's tools act on its machine (they replace the built-in ones by name; PowerShell is this machine's
	// own), its context files are the remote folder's, and the extensions that act on this machine stay off.
	private runtimeFactory(remote: RemoteTarget | null): CreateAgentSessionRuntimeFactory {
		return async ({ cwd, agentDir, sessionManager, sessionStartEvent }) => {
			const context = remote && (await this.remoteContext(remote));
			const created = await this.createRuntime(
				{ cwd, agentDir, sessionManager, sessionStartEvent },
				remote && {
					target: remote,
					files: context?.kind === "read" ? context.files : [],
				},
			);
			if (context?.kind !== "failed") return created;
			const message = this.options.t("remote.contextUnread", { name: remote?.name ?? "", error: context.error });
			return { ...created, diagnostics: [...created.diagnostics, { type: "warning", message }] };
		};
	}

	// The remote folder's context files; a machine that cannot be reached leaves them out and the session says so.
	private async remoteContext(
		remote: RemoteTarget,
	): Promise<{ kind: "read"; files: Array<{ path: string; content: string }> } | { kind: "failed"; error: string }> {
		try {
			return { kind: "read", files: await remoteContextFiles(remote.machine, remote.paths.remoteCwd) };
		} catch (error) {
			return { kind: "failed", error: error instanceof Error ? error.message : String(error) };
		}
	}

	private async createRuntime(
		{ cwd, agentDir, sessionManager, sessionStartEvent }: Parameters<CreateAgentSessionRuntimeFactory>[0],
		remote: { target: RemoteTarget; files: Array<{ path: string; content: string }> } | null,
	): ReturnType<CreateAgentSessionRuntimeFactory> {
		// Remote sessions are untrusted for project resources: the SDK would read them from this machine's disk.
		const settingsManager = SettingsManager.create(cwd, agentDir, {
			projectTrusted: remote === null && this.options.trusted(cwd),
		});
		const modelRuntimeSignal = AbortSignal.timeout(15_000);
		// Extra providers go in before the session's extensions add theirs: every credential check the runtime
		// runs from then on includes them, and none started earlier can overwrite them.
		let modelRuntime: ModelRuntime | undefined;
		if (this.options.registerProviders) {
			modelRuntime = await ModelRuntime.create({
				authPath: join(agentDir, "auth.json"),
				modelsPath: join(agentDir, "models.json"),
				signal: modelRuntimeSignal,
			});
			this.options.registerProviders(modelRuntime);
		}
		const services = await createAgentSessionServices({
			cwd,
			agentDir,
			settingsManager,
			modelRuntime,
			modelRuntimeSignal,
			resourceLoaderOptions: remote
				? {
						extensionFactories: [...this.extensionFactories, remoteFolderExtension(remote.target.paths)],
						disabledBuiltinExtensions: REMOTE_OFF,
						// The user's own AGENTS.md in the agent folder stays; the local folders' are the stand-in's.
						agentsFilesOverride: ({ agentsFiles }) => ({
							agentsFiles: [
								...agentsFiles.filter((file) => samePath(agentDir)(dirname(file.path))),
								...remote.files,
							],
						}),
					}
				: { extensionFactories: this.extensionFactories },
		});
		const created = await createAgentSessionFromServices({
			services,
			sessionManager,
			sessionStartEvent,
			...(remote
				? {
						customTools: remoteToolDefinitions({
							machine: remote.target.machine,
							paths: remote.target.paths,
							name: remote.target.name,
						}),
						excludeTools: ["powershell"],
					}
				: {}),
		});
		const extensionErrors = services.resourceLoader.getExtensions().errors.map(({ path, error }) => ({
			type: "error" as const,
			message: `Failed to load extension "${path}": ${error}`,
		}));
		return { ...created, services, diagnostics: [...services.diagnostics, ...extensionErrors] };
	}
}

/**
 * One open session: its runtime, its transcript snapshot and stream, its decisions, its sidebar title and state,
 * its panel, what the overview card shows, its subagents' logs and its side task.
 */
class HostedSession {
	id: string;
	stream: Stream<"session">;
	readonly runtime: AgentSessionRuntime;
	readonly decisions: DecisionQueue;
	// Terminal tabs stay with the runtime when it runs another session, as the panel does; the shells keep running.
	readonly terminals: TerminalService;
	// So do browser tabs and dev servers.
	readonly devServers: DevServers;
	readonly browser: BrowserService | undefined;
	subagents: SubagentLogs;
	side: SideTask | undefined;
	// The images of the session's conversation; another session the runtime moves to gets its own.
	images: ImageStore;
	private readonly workspaceId: string;
	private readonly options: SessionHostOptions;
	private readonly onMoved: (from: string, to: string) => void;
	private readonly displays = new ExtensionDisplays();
	// Errors extensions threw in their handlers and terminal-only UI they asked for, newest last, for the issues list.
	private problems: ExtensionIssue[] = [];
	// The output streams of background commands windows follow, by command id.
	private outputs = new Map<string, Stream<"output">>();
	// The output streams of terminal tabs windows follow, by tab id.
	private terminalOutputs = new Map<string, Stream<"terminal">>();
	// The Files pane's folder and its watcher stay with the runtime and follow its folder.
	readonly files: SessionFiles;
	// The SSH server the session runs on, and git there for its Changes pane; null on this machine.
	readonly remote: RemoteTarget | null;
	readonly git: GitService | null;
	// The folder's changes while windows follow them, and the files open in tabs, which belong to the session.
	private filesChanges: Stream<"files"> | undefined;
	private filesState: FilesState = { open: [] };
	private fileSeq = 0;
	// The panel stays with the runtime when it runs another session: it belongs to the windows that show it.
	private panel: PanelState = newPanel();
	// Review comments belong to the session: they go when the runtime moves to another one, and so do the images of
	// design comments, by the ids the comments carry.
	private comments: ReviewComment[] = [];
	private commentImages = new Map<string, ImageData>();
	// The session's designs, replayed from its branch, and the token of their addresses; another session the runtime
	// moves to gets its own of both.
	designs: DesignStore;
	designToken = newDesignToken();
	readonly designFolder: DesignFolder;
	// Where the run that goes on started: the entry the branch ended with when it began. A design made in the run
	// belongs to the turn the SDK names by the message that started it, which is the first message entry after that.
	private runStartedAfter: { entryId: string | null } | undefined;
	private mapper: TranscriptMapper;
	private snapshot: SessionSnapshot;
	private title: string | null;
	// The state of the last run; open decisions show over it.
	private runState: "idle" | "running" | "failed" = "idle";
	private active = Date.now();
	private unsubscribe: (() => void) | undefined;
	// The goal as its status line and this app run's own `/goal` commands tell it, and the objective this app run set.
	private goal: GoalState = NO_GOAL;
	private objective: string | null = null;
	// The objective of a `/goal set` or `/goal edit` that runs: it is the goal's once the extension updates its status.
	private pendingObjective: string | null = null;
	// Whether a loop was scheduled in the session this app run (`/loop`, `cron_create`, `loop_wakeup`) and not cleared.
	private scheduled = false;
	// A reload asked for and not yet started, and the loop that runs them one after another (requestReload).
	private reloadWanted = false;
	private reloading: Promise<void> | undefined;
	// Messages sent while the context is being compacted, oldest first.
	private readonly held: Array<{
		text: string;
		attachments: ImageAttachment[];
		streamingBehavior: "steer" | "followUp";
	}> = [];

	constructor(
		workspaceId: string,
		runtime: AgentSessionRuntime,
		options: SessionHostOptions,
		remote: RemoteTarget | null,
		shell: string | null,
		onMoved: (from: string, to: string) => void,
	) {
		this.workspaceId = workspaceId;
		this.runtime = runtime;
		this.options = options;
		this.remote = remote;
		this.onMoved = onMoved;
		this.id = runtime.session.sessionId;
		this.images = this.createImages();
		this.mapper = this.createMapper();
		this.designs = this.createDesigns();
		this.designFolder = remote
			? remoteDesignFolder(remote.machine, remote.paths.remoteCwd)
			: localDesignFolder(() => this.session.sessionManager.getCwd());
		this.subagents = new SubagentLogs(this.id, this.shownCwd());
		this.decisions = new DecisionQueue((change) => {
			this.publish(change);
			this.options.onChange();
			if (change.kind !== "decision_open") return;
			const decision = change.decision;
			if (decision.kind === "plan" && decision.planFile) {
				for (const event of this.mapper.planFile(decision.toolCallId, decision.planFile)) this.publish(event);
			}
			this.options.onDecision(this.id, decision);
		});
		this.terminals = new TerminalService({
			cwd: () => remote?.paths.remoteCwd ?? this.session.sessionManager.getCwd(),
			shells: () =>
				remote
					? [remoteShell(shell ?? "sh")]
					: findShells(process.platform, this.session.settingsManager.getShellPath()),
			spawn: remote
				? remoteSpawn(remote.machine, (error) => (error instanceof Error ? error.message : String(error)))
				: (options.spawnPty ?? spawnPty),
			env: { ...process.env, TERM: "xterm-256color", COLORTERM: "truecolor", ...options.terminalEnv },
			t: options.t,
			readCommand: (source) =>
				source.kind === "background"
					? this.session.readBackgroundOutput(source.id)
					: this.commandStep(source.id)?.output,
			watching: () => this.panel.shown && activeTab(this.panel)?.kind === "terminal",
			// Windows learn the tabs before the panel names them.
			onChange: (terminals) => {
				this.publish({ kind: "terminals", terminals });
				this.changePanel((panel) =>
					syncTabs(panel, "terminal", {
						ids: terminals.tabs.map((tab) => tab.id),
						active: terminals.active,
						unseen: terminals.unseen,
					}),
				);
			},
			onOutput: (tabId, output) => this.terminalOutputs.get(tabId)?.publish(output),
		});
		this.devServers = new DevServers({
			cwd: () => this.session.sessionManager.getCwd(),
			terminals: this.terminals,
			onChange: () => this.publish({ kind: "browser", browser: this.browserState() }),
		});
		this.browser = options.createBrowser?.({
			workspaceId,
			t: options.t,
			devServers: this.devServers,
			askSite: (url, site, signal) => this.decisions.ask(siteSpec(url, site), { signal }),
			showTab: (tabId) => this.changePanel((panel) => showTab(panel, { kind: "browser", id: tabId })),
			showTerminalTab: (tabId) => this.showTerminalTab(tabId),
			watching: () => this.panel.shown && activeTab(this.panel)?.kind === "browser",
			onChange: (browser) => {
				this.publish({ kind: "browser", browser });
				this.changePanel((panel) =>
					syncTabs(panel, "browser", {
						ids: browser.tabs.map((tab) => tab.id),
						active: browser.active,
						unseen: null,
					}),
				);
			},
		});
		const sources = options.files ?? unitTestFiles();
		this.git =
			remote && new GitService(machineToolRunner(remote.machine, remote.name), machineGitFiles(remote.machine));
		this.files = remote
			? new RemoteFiles({
					machine: remote.machine,
					folder: remote.paths.remoteCwd,
					treeStatus: () => this.git?.treeStatus(remote.paths.remoteCwd) ?? Promise.resolve(null),
					// Kept under the stand-in folder, which names this machine's folder in the file index's cache.
					search: (query, limit) =>
						sources.search(remote.paths.localCwd, query, limit, () =>
							listRemoteFiles(remote.machine, remote.paths.remoteCwd),
						),
				})
			: new FileService({
					cwd: () => this.session.sessionManager.getCwd(),
					treeStatus: sources.treeStatus,
					search: sources.search,
					onChange: (change) => this.filesChanges?.publish(change),
				});
		this.snapshot = this.read();
		this.title = this.titleFromSession();
		this.stream = new Stream("session", this.id, () => this.snapshot);
		runtime.setRebindSession(() => this.rebind());
	}

	get session(): AgentSession {
		return this.runtime.session;
	}

	describe(): OpenSession {
		return {
			id: this.id,
			workspaceId: this.workspaceId,
			cwd: this.session.sessionManager.getCwd(),
			file: this.session.sessionFile,
			title: this.title,
			state: this.state(),
			active: this.active,
			messageCount: this.session.sessionManager.getEntries().filter((entry) => entry.type === "message").length,
		};
	}

	/** What the session does, for the tray and the question before quitting. */
	activity(): SessionActivity {
		return {
			id: this.id,
			title: this.title,
			state: this.state(),
			goal: this.goal.kind === "goal" ? this.goal.status : null,
			loops: this.scheduled,
		};
	}

	/**
	 * Whether the session's folder is trusted: it loads the project's resources, and Full access is allowed. A remote
	 * session's never is: the SDK would read its project resources from this machine's disk.
	 */
	trusted(): boolean {
		return this.remote === null && this.options.trusted(this.session.sessionManager.getCwd());
	}

	/** `mode`, or Ask in its place when it is Full access and the folder is not trusted. */
	allowed<Mode extends ApprovalMode>(mode: Mode): Mode | "default" {
		return mode === "yolo" && !this.trusted() ? "default" : mode;
	}

	/** Subscribes to the current SDK session and binds the desktop's extension UI to it. */
	async bind(): Promise<void> {
		this.unsubscribe?.();
		// Subscribe before binding, so what session_start handlers add reaches the transcript.
		this.unsubscribe = this.session.subscribe((event) => this.onEvent(event));
		await this.session.bindExtensions({
			uiContext: createDesktopUIContext({
				ask: (spec, options) => this.decisions.ask(spec, options),
				notify: (message, level) => this.notice(level, message),
				trusted: () => this.trusted(),
				status: (key, text) => {
					this.publish(this.displays.setStatus(key, text));
					if (key === GOAL_STATUS) this.followGoal(this.snapshot.statuses.find((status) => status.key === key));
				},
				widget: (key, lines) => this.publish(this.displays.setWidget(key, lines)),
				unsupported: (what, key) => this.addProblem({ kind: "desktop", what, key }),
				decided: (decision) => this.decided(decision),
			}),
			mode: "desktop",
			commandContextActions: {
				waitForIdle: () => this.session.waitForIdle(),
				newSession: (options) => this.runtime.newSession(options),
				fork: async (entryId, options) => ({ cancelled: (await this.runtime.fork(entryId, options)).cancelled }),
				navigateTree: async (targetId, options) => ({
					cancelled: (await this.session.navigateTree(targetId, options)).cancelled,
				}),
				switchSession: (sessionPath, options) => this.runtime.switchSession(sessionPath, options),
				reload: () => this.session.reload(),
			},
			onError: (error) => {
				this.addProblem({
					kind: "runtime-error",
					path: error.extensionPath,
					event: error.event,
					error: error.error,
					stack: error.stack ?? null,
				});
				this.notice(
					"error",
					this.options.t("notice.extensionError", {
						path: error.extensionPath,
						event: error.event,
						error: error.error,
					}),
				);
			},
		});
		// The default mode the settings give (the CLI's is Full access) starts an untrusted or remote folder's session
		// in Ask: Full access is for trusted projects only, however a session would come to it. After the extensions
		// bind, since the approval extension sets the session's mode as it starts.
		if (this.allowed(this.session.approvalMode) !== this.session.approvalMode)
			this.session.setApprovalMode("default");
	}

	/**
	 * What the session's extensions reported: extensions that failed to load and the loader's warnings, skill and
	 * prompt template conflicts, errors in handlers and terminal-only UI they asked for.
	 */
	issues(): ExtensionIssue[] {
		const loader = this.session.resourceLoader;
		const extensions = loader.getExtensions();
		return [
			...extensions.errors.map(({ path, error }): ExtensionIssue => ({ kind: "load-error", path, error })),
			...(extensions.warnings ?? []).map(
				({ path, warning }): ExtensionIssue => ({ kind: "warning", text: `${path}: ${warning}` }),
			),
			...[...loader.getSkills().diagnostics, ...loader.getPrompts().diagnostics].map(
				(diagnostic): ExtensionIssue =>
					diagnostic.type === "collision"
						? { kind: "conflict", text: diagnostic.message }
						: {
								kind: "warning",
								text: diagnostic.path ? `${diagnostic.path}: ${diagnostic.message}` : diagnostic.message,
							},
			),
			...this.problems,
		];
	}

	/** Whether a run or a compaction goes on: the SDK refuses to reload until it ends. */
	busy(): boolean {
		return this.session.isStreaming || this.session.isCompacting;
	}

	/**
	 * Loads the resources again now, or once the session settles while it is busy. A request while a reload runs or
	 * waits asks for one more after it, never a second one at the same time; the promise ends with the last one.
	 */
	requestReload(): Promise<void> {
		this.reloadWanted = true;
		this.reloading ??= this.reloadWhileWanted();
		return this.reloading;
	}

	// The SDK resolves waitForIdle once runs, compactions, branch summaries and what waits for the run's end are over;
	// a held message may start another run right after, so busy is asked again.
	private async reloadWhileWanted(): Promise<void> {
		try {
			while (this.reloadWanted) {
				if (this.busy()) {
					await this.session.waitForIdle();
					continue;
				}
				this.reloadWanted = false;
				await this.reload();
			}
		} finally {
			this.reloading = undefined;
		}
	}

	/** Loads the session's resources again, as `/reload` does, and writes what that reported into the transcript. */
	private async reload(): Promise<void> {
		this.problems = [];
		await this.session.reload();
		this.reportDiagnostics();
	}

	/**
	 * Tells windows the session's model or thinking level when either changed. Once the conversation began, a line
	 * in it says what changed, as the entries the SDK wrote do when the session is read from its file.
	 */
	publishModel(): void {
		const { model, thinking } = this.modelState();
		const shown = this.snapshot.model;
		const before = this.snapshot.thinking;
		const sameModel = shown?.provider === model?.provider && shown?.id === model?.id;
		if (sameModel && before === thinking) return;
		this.publish({ kind: "model", model, thinking });
		if (this.snapshot.items.some((item) => item.kind === "user")) {
			if (!sameModel && shown && model) this.publish(this.mapper.modelChange(shown, model));
			if (before !== thinking) this.publish(this.mapper.thinkingChange(before, thinking));
		}
		this.publishUsage();
	}

	/**
	 * Changes the panel and tells windows; returns the new panel. The terminal or the page it shows now is the one
	 * the terminals or the browser show too: the browser draws that page, and Diffra's tools name it as shown.
	 */
	changePanel(change: (panel: PanelState) => PanelState): PanelState {
		const next = change(this.panel);
		if (next === this.panel) return next;
		this.panel = next;
		this.publish({ kind: "panel", panel: next });
		const tab = activeTab(next);
		if (tab?.kind === "terminal" && this.terminals.state().active !== tab.id) this.terminals.select(tab.id);
		if (tab?.kind === "browser" && this.browser && this.browser.state().active !== tab.id) {
			this.browser.select(tab.id);
		}
		return this.panel;
	}

	/** The user opens a pane: its single tab, or the terminal or the page shown last, or a new one. */
	openPane(pane: BuiltPane): void {
		switch (pane) {
			case "terminal": {
				const { tabs, active } = this.terminals.state();
				const shown = tabs.some((tab) => tab.kind === "shell") ? active : null;
				this.showTerminalTab(shown ?? this.terminals.open(null, "user").id);
				break;
			}
			case "browser": {
				if (!this.browser) throw new Error("This session has no browser.");
				const id = this.browser.state().active ?? this.browser.newTab();
				this.changePanel((panel) => openTab(panel, { kind: "browser", id }));
				break;
			}
			default:
				this.changePanel((panel) => openTab(panel, { kind: pane }));
		}
	}

	/** The user picks a tab of the panel. */
	selectTab(tab: PanelTab): void {
		this.requireTab(tab);
		if (tab.kind === "terminal") this.showTerminalTab(tab.id);
		else this.changePanel((panel) => openTab(panel, tab));
	}

	private commandStep(id: string) {
		const item = this.snapshot.items.find((item) => item.id === id);
		if (item?.kind !== "tool" || item.step.kind !== "command") return undefined;
		if (item.step.background && item.status !== "failed") return undefined;
		return item;
	}

	showCommand(source: CommandSource): void {
		if (source.kind === "background") {
			this.showTerminalTab(this.terminals.showCommand(source.id));
			return;
		}
		const item = this.commandStep(source.id);
		if (!item || item.step.kind !== "command") throw new Error(`No shell command ${source.id} on this branch.`);
		this.showTerminalTab(this.terminals.showStep(item.id, item.step.command));
	}

	/** The user opens or picks a terminal tab: it shows, with the panel, and loses the dot the terminals keep. */
	showTerminalTab(tabId: string): void {
		this.terminals.select(tabId);
		this.changePanel((panel) => openTab(panel, { kind: "terminal", id: tabId }));
	}

	/** The user closes a tab, which ends what it holds; returns the panel. */
	closeTab(tab: PanelTab): PanelState {
		this.requireTab(tab);
		// The strip picks the tab that shows next before the tab's owner drops it.
		this.changePanel((panel) => closeTab(panel, tab));
		switch (tab.kind) {
			case "terminal":
				this.terminals.close(tab.id);
				break;
			case "browser":
				this.browser?.close(tab.id);
				break;
			case "file":
				this.changeFiles({ open: this.filesState.open.filter((file) => file.path !== tab.path) });
				break;
			case "side-task":
				this.side?.clear();
				break;
			default:
		}
		return this.panel;
	}

	/** The user looked at a tab Diffra opened. */
	seeTab(tab: PanelTab): void {
		this.changePanel((panel) => seeTab(panel, tab));
		if (tab.kind === "terminal" && this.terminals.state().unseen.includes(tab.id)) this.terminals.select(tab.id);
	}

	/** The review comments, oldest first. */
	reviewComments(): ReviewComment[] {
		return this.comments;
	}

	/** An image of the conversation, or of a design comment. */
	image(imageId: string): ImageData | undefined {
		return this.commentImages.get(imageId) ?? this.images.get(imageId);
	}

	/** Keeps an image a design comment carries; returns what the comment says of it. */
	keepCommentImage(image: ImageAttachment): ImageRef {
		const id = `c:${randomBytes(9).toString("hex")}`;
		this.commentImages.set(id, image);
		return { id, mimeType: image.mimeType, bytes: imageBytes(image.data) };
	}

	/** The images of design comments, as a message attaches them. */
	commentAttachments(images: ImageRef[]): ImageAttachment[] {
		return images.flatMap((ref) => {
			const image = this.commentImages.get(ref.id);
			return image ? [{ mimeType: ref.mimeType as ImageAttachment["mimeType"], data: image.data }] : [];
		});
	}

	/** Changes the review comments and tells windows; a removed design comment's images go with it. */
	changeComments(change: (comments: ReviewComment[]) => ReviewComment[]): void {
		this.comments = change(this.comments);
		const kept = new Set(
			this.comments.flatMap((comment) => (comment.kind === "design" ? comment.images.map((ref) => ref.id) : [])),
		);
		for (const id of this.commentImages.keys()) if (!kept.has(id)) this.commentImages.delete(id);
		this.publish({ kind: "comments", comments: this.comments });
	}

	/**
	 * The entry id of the message that started the run that goes on, which the SDK names a turn by (turn-files.ts); a
	 * design tool puts it in its result, so replaying the branch gives the designs to the same turn as the files.
	 */
	designTurnId(): string | undefined {
		if (!this.runStartedAfter) return undefined;
		const branch = this.session.sessionManager.getBranch();
		const after = this.runStartedAfter.entryId;
		const at = after === null ? -1 : branch.findIndex((entry) => entry.id === after);
		if (at === -1 && after !== null) return undefined;
		return branch.slice(at + 1).find(startedRun)?.id;
	}

	/**
	 * Tells windows the designs when what they know of them changed; `byTool` says a design tool changed them, which
	 * opens the Design tab as `show_pane` does.
	 */
	designsChanged(byTool: boolean): void {
		const designs = this.designsState();
		if (JSON.stringify(designs) !== JSON.stringify(this.snapshot.designs)) this.publish({ kind: "designs", designs });
		if (byTool) this.showPane("design");
	}

	/** Writes artboards' places (null drops one) as a layout entry. */
	placeArtboards(places: Record<string, ArtboardPlace | null>): void {
		this.appendEntry(DESIGN_LAYOUT_ENTRY, { places });
		this.designsChanged(false);
	}

	/** Puts designs on the canvas at once, and tells the agent with a message for its next turn. */
	putDesigns(designs: Design[], places: Record<string, ArtboardPlace>, note: string): void {
		this.appendEntry(DESIGN_SNAPSHOT_ENTRY, { designs });
		if (Object.keys(places).length > 0) this.appendEntry(DESIGN_LAYOUT_ENTRY, { places });
		this.session
			.sendCustomMessage(
				{ customType: DESIGN_SNAPSHOT_ENTRY, content: note, display: false, details: undefined },
				{ deliverAs: "nextTurn" },
			)
			.catch((error: unknown) => console.error(`Session ${this.id} could not tell the agent of designs`, error));
		this.designsChanged(false);
		this.changePanel((panel) => openTab(panel, { kind: "design" }));
	}

	/** Takes a turn's designs back: a design-undo entry, which the replay skips the turn by. */
	undoDesigns(turnId: string): void {
		this.appendEntry(DESIGN_UNDO_ENTRY, { turnId });
		this.designsChanged(false);
	}

	// Appends an entry of the desktop's own to the branch, as the SDK's entries are announced.
	private appendEntry(customType: string, data: unknown): void {
		this.session.sessionManager.appendCustomEntry(customType, data);
	}

	private createDesigns(): DesignStore {
		return new DesignStore(() => this.session.sessionManager.getBranch());
	}

	private designsState(): DesignsState {
		const replay: DesignReplay = this.designs.current();
		const order = [...replay.turns.keys()];
		const undoTurn =
			order.findLast((turn) => !replay.undone.has(turn) && (replay.turns.get(turn)?.size ?? 0) > 0) ?? null;
		return {
			designs: replay.designs.map(summarize),
			places: replay.places,
			token: this.designToken,
			undoTurn,
		};
	}

	/**
	 * Diffra opened a pane with `show_pane`: its single tab, or the terminal or the page shown last (a new one when
	 * the session has none), behind the tab on screen and with a dot.
	 */
	showPane(pane: AgentPane): void {
		switch (pane) {
			case "terminal": {
				const id = this.terminals.state().active ?? this.terminals.open(null, "diffra").id;
				this.changePanel((panel) => showTab(panel, { kind: "terminal", id }));
				break;
			}
			case "browser": {
				if (!this.browser) throw new Error("This session has no browser.");
				const id = this.browser.state().active ?? this.browser.newTab();
				this.changePanel((panel) => showTab(panel, { kind: "browser", id }));
				break;
			}
			default:
				this.changePanel((panel) => showTab(panel, { kind: pane }));
		}
	}

	/** The file of a plan this app run asked to approve. */
	planFile(planId: string): string | undefined {
		return this.mapper.fileOfPlan(planId);
	}

	/** The HTML of a visual card in the conversation. */
	visualHtml(itemId: string): string | undefined {
		return this.mapper.visualHtml(itemId);
	}

	/** A visual card's title and HTML. */
	visual(itemId: string): { title: string; html: string } | undefined {
		const item = this.snapshot.items.find((each) => each.id === itemId);
		const html = this.mapper.visualHtml(itemId);
		return item?.kind === "visual" && html !== undefined ? { title: item.title, html } : undefined;
	}

	/** The file the SDK kept a step's whole output in. */
	fullOutput(stepId: string): string | undefined {
		return this.mapper.fullOutput(stepId);
	}

	/** The side task, created (not started) when a window first follows it or asks it something. */
	sideTask(): SideTask {
		this.side ??= new SideTask(this.id, this.session, this.options.t, this.images);
		return this.side;
	}

	/** The stream of a background command's output, for a command of this session. */
	outputStream(commandId: string): Stream<"output"> | undefined {
		const known = this.outputs.get(commandId);
		if (known) return known;
		if (!this.session.getBackgroundCommands().some((command) => command.id === commandId)) return undefined;
		const stream = new Stream("output", itemKey(this.id, commandId), () =>
			outputTail(this.session.readBackgroundOutput(commandId) ?? ""),
		);
		this.outputs.set(commandId, stream);
		return stream;
	}

	/** The stream of a shell tab's output. */
	terminalStream(tabId: string): Stream<"terminal"> | undefined {
		const known = this.terminalOutputs.get(tabId);
		if (known) return known;
		if (this.terminals.output(tabId) === undefined) return undefined;
		const stream = new Stream("terminal", itemKey(this.id, tabId), () => this.terminals.output(tabId) ?? "");
		this.terminalOutputs.set(tabId, stream);
		return stream;
	}

	/** The stream of the folder's changes on disk; the folder is watched while a window follows it. */
	filesStream(): Stream<"files"> {
		this.filesChanges ??= new Stream(
			"files",
			this.id,
			() => ({ folder: this.files.folder, watching: this.files.watching }),
			(followed) => (followed ? this.files.follow() : this.files.unfollow()),
		);
		return this.filesChanges;
	}

	/** The user opens a file: it shows in a tab of its own, at its lines; an open file shows in its tab. */
	openFile(path: string, lines: LineRange | null): void {
		const file = this.keepFile(path, lines);
		this.changePanel((panel) => openTab(panel, { kind: "file", path: file }));
	}

	openComparison(path: string, comparison: FileComparison, mode: NonNullable<FileTarget["mode"]>): void {
		let current = path;
		if (comparison.canOpenCurrent) {
			try {
				current = this.files.file(path).path;
			} catch {
				comparison = { ...comparison, canOpenCurrent: false };
			}
		}
		this.keepTarget({
			path: current,
			lines: null,
			seq: ++this.fileSeq,
			comparison,
			mode: comparison.canOpenCurrent ? mode : "comparison",
		});
		this.changePanel((panel) => openTab(panel, { kind: "file", path: current }));
	}

	comparisonMode(path: string, mode: NonNullable<FileTarget["mode"]>): void {
		const file = this.filesState.open.find((target) => target.path === path);
		if (!file?.comparison || (mode === "file" && !file.comparison.canOpenCurrent)) {
			throw new Error("This tab cannot switch to that mode.");
		}
		if (mode === "file") this.files.file(path);
		this.keepTarget({ ...file, mode, seq: ++this.fileSeq });
	}

	comparison(path: string): FileComparison {
		const comparison = this.filesState.open.find((file) => file.path === path)?.comparison;
		if (!comparison) throw new Error("This tab has no comparison.");
		return comparison;
	}

	/**
	 * Diffra shows a file with `show_pane`: in a tab of its own (the file's tab when it is open), behind the tab the
	 * user has on screen and with a dot. Returns the file's path in the folder.
	 */
	showFile(path: string, lines: LineRange | null): string {
		const file = this.keepFile(path, lines);
		this.changePanel((panel) => showTab(panel, { kind: "file", path: file }));
		return file;
	}

	/** Runs a terminal editor in a Terminal tab of its own, its shell reading the file from the environment. */
	openEditorTab(launch: Extract<EditorLaunch, { kind: "terminal" }>): void {
		const shell = this.terminals.shellKind();
		if (!shell) throw new Error("No shell was found for a terminal.");
		const tab = this.terminals.openCommand(launch.name, editorShellLine(launch, shell), "user", {
			[EDITOR_TARGET_VARIABLE]: launch.target,
		});
		this.showTerminalTab(tab.id);
	}

	/** Runs Diffra's command in a terminal tab (the one named, or a new one) and shows that tab. */
	runInTerminal(
		run: { command: string; tab: string | undefined; timeoutMs: number },
		signal: AbortSignal | undefined,
		onOutput: (tab: string, output: string) => void,
	): Promise<RunResult> {
		const tab = this.terminals.target(run.tab);
		this.changePanel((panel) => showTab(panel, { kind: "terminal", id: tab.id }));
		return this.terminals.run(tab.id, run.command, run.timeoutMs, signal, (output) => onOutput(tab.name, output));
	}

	/** Tells windows the session's approval mode when it, or whether Full access is allowed, changed. */
	publishApproval(): void {
		const approval = this.approvalState();
		const shown = this.snapshot.approval;
		const same =
			shown.mode === approval.mode &&
			shown.prePlanMode === approval.prePlanMode &&
			shown.trusted === approval.trusted;
		if (!same) this.publish({ kind: "approval", approval });
	}

	/** Writes the runtime's new diagnostics (settings warnings, extensions that failed to load) into the transcript. */
	reportDiagnostics(): void {
		for (const diagnostic of this.runtime.takeUnreportedDiagnostics())
			this.notice(diagnostic.type, diagnostic.message);
	}

	/**
	 * Starts a run, or queues the message the given way while one is going on. While the context is being
	 * compacted the SDK takes no message: it waits here, listed with the queue, until the compaction ends.
	 */
	send(text: string, attachments: ImageAttachment[], streamingBehavior: "steer" | "followUp"): void {
		if (this.session.isCompacting) {
			this.held.push({ text, attachments, streamingBehavior });
			this.publish({ kind: "queue", queue: this.queueState() });
			return;
		}
		const objective = attachments.length === 0 ? this.expectGoal(text) : null;
		if (attachments.length === 0) this.expectLoops(text);
		const images = attachments.map((image) => ({ type: "image" as const, ...image }));
		// prompt() resolves when the run ends; a refusal (no model) goes into the transcript.
		this.session
			.prompt(text, { streamingBehavior, images })
			.catch((error: unknown) => {
				this.notice("error", error instanceof Error ? error.message : String(error));
			})
			.finally(() => {
				if (objective !== null && this.pendingObjective === objective) this.pendingObjective = null;
			});
	}

	/** Takes messages off the queue and returns the texts that go back into the box (SessionHost.takeQueue). */
	takeQueue(action: QueueAction): string[] {
		const session = this.session;
		if (action.kind === "take-all") {
			const { steering, followUp } = session.clearQueue();
			const held = this.held.splice(0).map((message) => message.text);
			this.publish({ kind: "queue", queue: this.queueState() });
			return [...steering, ...followUp, ...held];
		}
		const steering = session.getSteeringMessages();
		const followUp = session.getFollowUpMessages();
		const alone = steering.length + followUp.length === 1 && this.held.length === 0;
		const waiting = steering[0] ?? followUp[0];
		if (!alone || waiting !== action.text || (steering.length === 1) !== action.steer) {
			throw new Error(this.options.t("queue.notAlone"));
		}
		session.clearQueue();
		if (action.kind === "send-now") this.send(action.text, [], "steer");
		return action.kind === "edit" ? [action.text] : [];
	}

	/** Moves the session to another point of its tree; a run that goes on stops first, as in the CLI. */
	async navigateTree(entryId: string, summary: { instructions: string | null } | null): Promise<TreeNavigation> {
		const session = this.session;
		if (entryId === session.sessionManager.getLeafId()) return { kind: "here" };
		if (session.isStreaming) await session.abort();
		if (session.isCompacting) throw new Error(this.options.t("tree.busy"));
		try {
			const result = await session.navigateTree(entryId, {
				summarize: summary !== null,
				customInstructions: summary?.instructions ?? undefined,
			});
			if (result.cancelled) return { kind: "cancelled" };
			this.publish({ kind: "reset", snapshot: this.read() });
			this.terminals.keepSteps(new Set(this.snapshot.items.map((item) => item.id)));
			this.title = this.titleFromSession();
			this.options.onChange();
			return { kind: "moved", text: result.editorText ?? null };
		} finally {
			// Messages sent while the branch was summarized waited for it, as for a compaction.
			this.sendHeld();
		}
	}

	/** Hides a complete goal. */
	dismissGoal(): void {
		if (this.goal.kind !== "goal" || this.goal.status !== "complete") return;
		this.objective = null;
		this.changeGoal(NO_GOAL);
	}

	/** Whether the session runs loops, as its settings and extensions say. */
	loopsState(): LoopsState {
		if (!this.session.extensionRunner.getCommand("loop")) return { kind: "off", reason: "extension" };
		const experimental = this.session.settingsManager.getSettings().experimental;
		if (experimental?.cron === false || process.env.DIFFRA_DISABLE_CRON) return { kind: "off", reason: "setting" };
		const maxAgeDays = loopMaxAgeDays(process.env.DIFFRA_CRON_MAX_AGE_DAYS, experimental?.cronRecurringMaxAgeDays);
		return { kind: "on", maxAgeDays, scheduled: this.scheduled };
	}

	async dispose(): Promise<void> {
		// A reload that waits for the run to end has nothing left to reload once the runtime stops it.
		this.reloadWanted = false;
		this.unsubscribe?.();
		this.decisions.dismissAll();
		this.side?.dispose();
		this.browser?.dispose();
		this.terminals.dispose();
		this.files.dispose();
		await this.runtime.dispose();
	}

	// The SDK replaced the session: the same one reloaded (tree navigation keeps the id) or another one. What
	// the replaced session's extensions asked and showed no longer matters, and its side task asked about a
	// conversation that is gone.
	private async rebind(): Promise<void> {
		this.decisions.dismissAll();
		this.displays.clear();
		// The replaced session's extensions are gone, and their loops with them; its goal shows again when its status does.
		this.goal = NO_GOAL;
		this.scheduled = false;
		if (this.session.sessionId !== this.id) this.objective = null;
		this.problems = [];
		this.side?.dispose();
		this.side = undefined;
		this.outputs = new Map();
		await this.bind();
		this.terminals.resetCommands(this.session.getBackgroundCommands().map(summarizeCommand));
		const id = this.session.sessionId;
		if (id === this.id) {
			this.publish({ kind: "reset", snapshot: this.read() });
		} else {
			const previous = this.stream;
			const from = this.id;
			this.id = id;
			this.images = this.createImages();
			this.mapper = this.createMapper();
			this.subagents = new SubagentLogs(id, this.shownCwd());
			this.comments = [];
			this.commentImages = new Map();
			this.designs = this.createDesigns();
			this.designToken = newDesignToken();
			this.terminalOutputs = new Map();
			this.filesChanges = undefined;
			// The open files belonged to the session the runtime left; their tabs go with them.
			for (const file of this.filesState.open) this.panel = closeTab(this.panel, { kind: "file", path: file.path });
			this.filesState = { open: [] };
			this.files.moved();
			this.snapshot = this.read();
			this.stream = new Stream("session", id, () => this.snapshot);
			this.onMoved(from, id);
			previous.publish({ kind: "moved", sessionId: id });
		}
		this.title = this.titleFromSession();
		this.options.onChange();
		this.reportDiagnostics();
	}

	// Sends what waited for a compaction or a branch summary to end.
	private sendHeld(): void {
		if (this.held.length === 0 || this.session.isCompacting) return;
		const held = this.held.splice(0);
		for (const message of held) this.send(message.text, message.attachments, message.streamingBehavior);
		this.publish({ kind: "queue", queue: this.queueState() });
	}

	// A `/goal` message: a set or edit names the objective the goal will have, a clear ends the goal here at once (the
	// status line going away after a clear is no completion). Returns the objective it waits for.
	private expectGoal(text: string): string | null {
		const command = readGoalCommand(text);
		if (command?.kind === "clear") {
			this.objective = null;
			this.changeGoal(NO_GOAL);
		}
		if (command?.kind !== "set" && command?.kind !== "edit") return null;
		this.pendingObjective = command.objective;
		return command.objective;
	}

	private expectLoops(text: string): void {
		const command = readLoopCommand(text);
		if (command?.kind === "schedule") this.setScheduled(true);
		if (command?.kind === "clear") this.setScheduled(false);
	}

	private setScheduled(scheduled: boolean): void {
		if (this.scheduled === scheduled) return;
		this.scheduled = scheduled;
		this.publish({ kind: "loops", loops: this.loopsState() });
		this.options.onChange();
	}

	// The goal extension changed its status line: a set or edit this app run sent made the objective the goal's, and a
	// goal that appears without one (restored when the session opened, or set by a plan's approval) has none known.
	private followGoal(status: { text: string } | undefined): void {
		if (status !== undefined && this.pendingObjective !== null) {
			this.objective = this.pendingObjective;
			this.pendingObjective = null;
		} else if (status !== undefined && (this.goal.kind === "none" || this.goal.status === "complete")) {
			this.objective = null;
		}
		const goal = goalFromStatus(status?.text ?? null, this.goal, this.objective);
		if (goal.kind === "none") this.objective = null;
		this.changeGoal(goal);
	}

	private changeGoal(goal: GoalState): void {
		if (JSON.stringify(goal) === JSON.stringify(this.goal)) return;
		const worked = this.goal.kind === "goal" && goalWorks(this.goal.status);
		this.goal = goal;
		this.publish({ kind: "goal", goal });
		this.options.onChange();
		// A goal the user cleared ends without a word; one that completes or stops on its own is news.
		if (worked && goal.kind === "goal" && !goalWorks(goal.status)) {
			this.options.onRunEnd?.(this.id, goal.status === "complete" ? "goal-complete" : "goal-stopped");
		}
	}

	private notice(level: NoticeLevel, text: string): void {
		this.publish(this.mapper.notice(level, text));
	}

	// What the user decided goes into the session file, so the line is there when the session opens again, and into
	// the conversation now. A failed write loses the line for later only: the decision itself went through.
	private decided(decision: DecisionData): void {
		try {
			this.session.sessionManager.appendCustomEntry(DECISION_ENTRY, decision);
		} catch (error) {
			console.error(`Session ${this.id} could not record a decision`, error);
		}
		for (const event of this.mapper.decided(decision)) this.publish(event);
	}

	private createImages(): ImageStore {
		return new ImageStore(IMAGE_LIMIT, () => this.session.sessionManager.getEntries());
	}

	// The same problem twice is listed once; at most PROBLEM_LIMIT are kept.
	private addProblem(problem: ExtensionIssue): void {
		const key = JSON.stringify(problem);
		if (this.problems.some((known) => JSON.stringify(known) === key)) return;
		this.problems = [...this.problems, problem].slice(-PROBLEM_LIMIT);
	}

	// The folder the transcript names paths from: the remote folder for a remote session, whose tools take its paths.
	private shownCwd(): string {
		return this.remote?.paths.remoteCwd ?? this.session.sessionManager.getCwd();
	}

	private createMapper(): TranscriptMapper {
		return new TranscriptMapper({
			t: this.options.t,
			cwd: this.shownCwd(),
			images: this.images,
			lastReply: () => {
				const branch = this.session.sessionManager.getBranch();
				for (let index = branch.length - 1; index >= 0; index -= 1) {
					const entry = branch[index];
					if (entry?.type === "message" && entry.message.role === "assistant") {
						return { entryId: entry.id, at: entry.message.timestamp };
					}
				}
				return undefined;
			},
		});
	}

	private onEvent(event: AgentSessionEvent): void {
		for (const change of this.mapper.map(event)) {
			this.publish(change.kind === "queue" ? { kind: "queue", queue: this.queueState() } : change);
			// A call that ended names what it read; the list grows by that one step.
			const source = change.kind === "item_changed" ? itemSource(change.item) : null;
			if (source) this.publish({ kind: "source", source });
		}
		this.subagents.map(event);
		this.followOverview(event);
		// The SDK takes messages again once compaction_end is out (it clears its state before the event).
		if (event.type === "compaction_end") this.sendHeld();
		// The cron extension's tools schedule loops for the model.
		if (event.type === "tool_execution_end" && !event.isError && LOOP_TOOLS.has(event.toolName))
			this.setScheduled(true);
		// Extensions and commands can switch the model too; the SDK sends no event for that.
		if (event.type === "thinking_level_changed" || event.type === "agent_start" || event.type === "agent_settled") {
			this.publishModel();
		}
		// A mode change is an entry on the branch (approval-mode.ts in the SDK).
		if (event.type === "entry_appended") this.publishApproval();
		// A design tool's result reaching the branch, or the run's end, settles what its calls changed.
		if (event.type === "agent_settled") this.designs.settled();
		if ((event.type === "message_end" && event.message.role === "toolResult") || event.type === "agent_settled") {
			this.designsChanged(false);
		}
		if (event.type === "agent_start") {
			// The run's starting message is appended after this event; its turn is what designs made in the run belong to.
			this.runStartedAfter = { entryId: this.session.sessionManager.getBranch().at(-1)?.id ?? null };
			this.setRunState("running");
		}
		if (event.type === "agent_settled") this.runStartedAfter = undefined;
		if (event.type === "agent_settled") {
			this.browser?.runEnded();
			this.setRunState(this.lastRunFailed() ? "failed" : "idle");
			if (!this.stream.hasSubscribers) this.options.onUnseenRun(this.id);
			this.reportRunEnd();
		}
		if (event.type === "session_info_changed" && event.name) this.setTitle(event.name);
	}

	// Background commands, and context use and cost: what they change is what the overview card shows.
	private followOverview(event: AgentSessionEvent): void {
		switch (event.type) {
			case "background_command_start":
			case "background_command_end": {
				const command = summarizeCommand(event.command);
				this.publish({ kind: "command", command });
				this.terminals.followCommand(command);
				return;
			}
			case "background_command_output":
				this.outputs.get(event.id)?.publish(event.chunk);
				return;
			case "message_end":
				if (event.message.role === "assistant") this.publishUsage();
				return;
			case "agent_settled":
			case "compaction_end":
				this.publishUsage();
				return;
			case "entry_appended":
				// Cache warming records what each refresh cost.
				if (event.entry.type === "usage") this.publishUsage();
				return;
		}
	}

	private publishUsage(): void {
		const usage = sessionUsage(this.session);
		if (JSON.stringify(usage) !== JSON.stringify(this.snapshot.usage)) this.publish({ kind: "usage", usage });
	}

	private publish(event: SessionEvent): void {
		this.snapshot = applySessionEvent(this.snapshot, event);
		this.stream.publish(event);
		if (this.title === null && event.kind === "item_added" && event.item.kind === "user" && event.item.text !== "") {
			this.setTitle(event.item.text);
		}
	}

	private read(): SessionSnapshot {
		const session = this.session;
		const branch = session.sessionManager.getBranch();
		this.subagents.read(branch);
		const items = this.mapper.itemsFor(branch, session.getTurnFileChanges(), session.isStreaming);
		return {
			items,
			running: session.isStreaming,
			activity: { kind: session.isCompacting ? "compacting" : "idle" },
			// The mapper starts over with the items; the run's next event says what it does.
			runActivity: { kind: "none" },
			queue: this.queueState(),
			...this.modelState(),
			decisions: this.decisions.list(),
			approval: this.approvalState(),
			movedTo: null,
			panel: this.panel,
			statuses: this.displays.statusList(),
			widgets: this.displays.widgetList(),
			commands: session.getBackgroundCommands().map(summarizeCommand),
			usage: sessionUsage(session),
			comments: this.comments,
			terminals: this.terminals.state(),
			browser: this.browserState(),
			files: this.filesState,
			goal: this.goal,
			loops: this.loopsState(),
			designs: this.designsState(),
			sources: sourcesOf(items),
		};
	}

	private changeFiles(files: FilesState): void {
		this.filesState = files;
		this.publish({ kind: "files", files });
	}

	// Keeps a file among the open ones, at these lines; windows learn it before the panel names its tab.
	private keepFile(path: string, lines: LineRange | null): string {
		const file = { path: this.files.file(path).path, lines, seq: ++this.fileSeq };
		this.keepTarget(file);
		return file.path;
	}

	private keepTarget(file: FileTarget): void {
		this.changeFiles({ open: [...this.filesState.open.filter((open) => open.path !== file.path), file] });
	}

	// Trust boundary: a window names a tab of the strip, which must be one the panel has.
	private requireTab(tab: PanelTab): void {
		const key = tabKey(tab);
		if (!this.panel.tabs.some((other) => tabKey(other) === key)) throw new Error(`The panel has no tab ${key}.`);
	}

	// The browser's state; a session without a browser has its dev servers only.
	private browserState(): BrowserState {
		return (
			this.browser?.state() ?? {
				tabs: [],
				active: null,
				servers: this.devServers.list(),
				launch: this.devServers.file(),
			}
		);
	}

	// The SDK's queue, and after it the messages that wait for a compaction to end.
	private queueState(): SessionQueue {
		const session = this.session;
		return {
			steering: [...session.getSteeringMessages()],
			followUp: [...session.getFollowUpMessages(), ...this.held.map((message) => message.text)],
		};
	}

	private approvalState(): ApprovalState {
		const { approvalMode, prePlanApprovalMode } = this.session;
		return { mode: approvalMode, prePlanMode: prePlanApprovalMode ?? null, trusted: this.trusted() };
	}

	private modelState(): { model: ModelSummary | null; thinking: ThinkingLevel } {
		const { model, modelRuntime, thinkingLevel } = this.session;
		return { model: model ? describeModel(model, modelRuntime) : null, thinking: thinkingLevel };
	}

	private titleFromSession(): string | null {
		const firstUser = this.snapshot.items.find((item) => item.kind === "user");
		return this.session.sessionName ?? (firstUser ? firstLine(firstUser.text) : null);
	}

	// A run the user stopped is no news, and a goal's runs end one after another while it works.
	private reportRunEnd(): void {
		const stopReason = this.session.messages.findLast((message) => message.role === "assistant")?.stopReason;
		if (stopReason === "aborted" || (this.goal.kind === "goal" && goalWorks(this.goal.status))) return;
		this.options.onRunEnd?.(this.id, stopReason === "error" ? "failed" : "done");
	}

	private lastRunFailed(): boolean {
		const last = this.session.messages.findLast((message) => message.role === "assistant");
		return last?.stopReason === "error";
	}

	private setTitle(text: string): void {
		this.title = firstLine(text);
		this.options.onChange();
	}

	// The sidebar shows a session waiting for the user over the state of its run.
	private state(): SessionState {
		const first = this.decisions.list()[0];
		if (!first) return this.runState;
		return first.kind === "questions" ? "question" : "waiting";
	}

	private setRunState(state: "idle" | "running" | "failed"): void {
		this.runState = state;
		this.active = Date.now();
		this.options.onChange();
	}
}

// The token of a session's designs' addresses: random, so a page of one session cannot guess another's.
function newDesignToken(): string {
	return randomBytes(18).toString("base64url");
}

// Handler errors and unsupported UI calls one session keeps for the issues list.
const PROBLEM_LIMIT = 20;
// The images of a session's conversation kept in memory, in base64 characters; older ones are read again when asked.
const IMAGE_LIMIT = 48 * 1024 * 1024;

// The goals extension's status key, and the cron extension's tools that schedule loops.
const GOAL_STATUS = "goal";
const LOOP_TOOLS = new Set(["cron_create", "loop_wakeup"]);

// Diffra wants to open a page of a site the workspace does not allow: Deny, Always for the site, or Allow once.
function siteSpec(url: string, site: string): DecisionSpec<"once" | "always" | "deny"> {
	return {
		request: { kind: "site", url, site },
		dismissed: "deny",
		settle: (answer) => {
			if (answer.kind !== "site") throw new Error(`This answer (${answer.kind}) does not fit the decision.`);
			return answer.choice;
		},
	};
}

// Without the app's git service and file index (unit tests): no statuses, and a file index of the session's own.
function unitTestFiles(): FilesSources {
	const index = new FileIndex();
	return {
		treeStatus: async () => null,
		search: (folder, query, limit, list) => index.search(folder, query, limit, list),
	};
}

// The end of a background command's output, as much as the output view keeps.
function outputTail(text: string): string {
	return text.length > COMMAND_OUTPUT_LIMIT ? text.slice(-COMMAND_OUTPUT_LIMIT) : text;
}

// Whether an entry starts a run: a user message, or a custom message a loop or an extension started one with. The
// SDK's run picks the first of these after where the run began, and names the turn by it.
function startedRun(entry: SessionEntry): boolean {
	return (entry.type === "message" && entry.message.role === "user") || entry.type === "custom_message";
}
