// Runs the open sessions in the main process: one SDK runtime each, bound to the desktop's extension UI,
// with a `session` stream windows subscribe to. Sessions outlive the windows that show them. A session is
// known by its SDK session id; when its runtime switches to another session, its windows follow. Each
// runtime keeps its own copy of credentials, models.json and settings: after the app changes them, the
// host makes every open session read them again. What extensions ask the user waits in each session's
// decision queue until a window answers it.
import { join } from "node:path";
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
	SessionManager,
	SettingsManager,
} from "@diffra-ai/cli";
import type { ApprovalState, ApprovalTier, Decision } from "../shared/decisions.ts";
import type {
	DecisionAnswer,
	ForkPoint,
	ImageAttachment,
	SessionDetails,
	SessionState,
	SlashCommand,
	UndoResult,
} from "../shared/ipc.ts";
import type { CacheWarming, CatalogRefresh, ModelRef, ModelSummary, ThinkingLevel } from "../shared/models.ts";
import {
	applySessionEvent,
	type NoticeLevel,
	type SessionEvent,
	type SessionQueue,
	type SessionSnapshot,
} from "../shared/session.ts";
import type { StringKey } from "../shared/strings.ts";
import { DecisionQueue } from "./decisions.ts";
import { describeModel, refreshCatalogs } from "./model-catalog.ts";
import { firstLine } from "./session-catalog.ts";
import { measureMessages } from "./session-details.ts";
import { Stream } from "./streams.ts";
import { TranscriptMapper } from "./transcript.ts";
import { shortPath } from "./transcript-steps.ts";
import { createDesktopUIContext } from "./ui-bridge.ts";

export interface SessionHostOptions {
	/** Looks up the strings main writes into transcripts, in the interface language. */
	t: (key: StringKey, values?: Record<string, string>) => string;
	/** Called when a session opens or closes, or a session's title or state changes. */
	onChange: () => void;
	/** A run ended while no window showed the session. */
	onUnseenRun: (id: string) => void;
	/** A session opened a decision; the app tells the user when no window shows it. */
	onDecision: (id: string, decision: Decision) => void;
	/** Whether sessions in a folder load its project resources. */
	trusted: (cwd: string) => boolean;
	/** The extensions every session loads; the CLI's built-in ones unless a test passes its own. */
	extensionFactories?: InlineExtension[];
	/** Registers extra providers in each session's model runtime; the end-to-end entry adds its fake providers. */
	registerProviders?: (modelRuntime: ModelRuntime) => void;
}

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
}

/** The sessions open in this app, by SDK session id. */
export class SessionHost {
	private readonly options: SessionHostOptions;
	private readonly extensionFactories: InlineExtension[];
	private readonly sessions = new Map<string, HostedSession>();

	constructor(options: SessionHostOptions) {
		this.options = options;
		this.extensionFactories = options.extensionFactories ?? builtInExtensions;
		// Extensions read ctx.ui.theme; the SDK's theme must exist before the first session binds.
		initTheme();
	}

	/** The open sessions, in the order they were opened. */
	list(): OpenSession[] {
		return [...this.sessions.values()].map((session) => session.describe());
	}

	isOpen(id: string): boolean {
		return this.sessions.has(id);
	}

	/** The stream of one open session. */
	stream(id: string): Stream<"session"> | undefined {
		return this.sessions.get(id)?.stream;
	}

	/** Starts a new session in a folder of a workspace, with `model` or the default model, and returns its id. */
	async create(workspaceId: string, cwd: string, model: ModelRef | null = null): Promise<string> {
		const id = await this.start(workspaceId, cwd, SessionManager.create(cwd));
		if (model) await this.setModel(id, model);
		return id;
	}

	/** Opens a session file, in `cwd` when given instead of the folder it was started in, and returns its id. */
	open(file: string, workspaceId: string, cwd?: string): Promise<string> {
		return this.adopt(workspaceId, SessionManager.open(file, undefined, cwd));
	}

	/** Opens the session a session manager holds, such as a fork, and returns its id. */
	adopt(workspaceId: string, sessionManager: SessionManager): Promise<string> {
		return this.start(workspaceId, sessionManager.getCwd(), sessionManager);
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

	/** Cancels a compaction or a retry the session waits for. */
	cancelActivity(id: string): void {
		const session = this.require(id).session;
		if (session.isCompacting) session.abortCompaction();
		if (session.isRetrying) session.abortRetry();
	}

	/** Restores the files a turn changed, unless the SDK refuses; paths come back relative to the session's folder. */
	async undoTurn(id: string, turnId: string): Promise<UndoResult> {
		const session = this.require(id).session;
		const result = await session.undoTurn(turnId);
		if (result.kind === "undone") return { kind: "undone" };
		const cwd = session.sessionManager.getCwd();
		return { kind: "refused", reason: result.reason, paths: result.paths.map((path) => shortPath(path, cwd)) };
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

	/** Stops the current run and waits until the session is idle. */
	async abort(id: string): Promise<void> {
		await this.require(id).session.abort();
	}

	/** Names an open session. */
	rename(id: string, name: string): void {
		this.require(id).session.setSessionName(name);
	}

	/** Counts, tokens and costs of an open session. */
	details(id: string): SessionDetails {
		const hosted = this.require(id);
		const { title, cwd, file } = hosted.describe();
		return { id, title, cwd, file: file ?? null, ...measureMessages(hosted.session.messages) };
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

	/** The plan file of an open plan approval. */
	planFile(id: string, decisionId: string): string {
		const decision = this.require(id).decisions.get(decisionId);
		if (decision.kind !== "plan" || !decision.planFile) throw new Error("This decision has no plan file.");
		return decision.planFile;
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
		hosted.session.setApprovalMode(hosted.session.prePlanApprovalMode ?? "default");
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
		await session.dispose();
		this.options.onChange();
	}

	/** Stops every session; called before the app quits. */
	async dispose(): Promise<void> {
		const sessions = [...this.sessions.values()];
		this.sessions.clear();
		await Promise.all(sessions.map((session) => session.dispose()));
	}

	private async start(workspaceId: string, cwd: string, sessionManager: SessionManager): Promise<string> {
		const runtime = await createAgentSessionRuntime(this.createRuntime, {
			cwd,
			agentDir: getAgentDir(),
			sessionManager,
		});
		const session = new HostedSession(workspaceId, runtime, this.options, (from, to) => {
			this.sessions.delete(from);
			this.sessions.set(to, session);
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

	// Called for the first session of a runtime and again when the SDK replaces it (new, fork, switch, import).
	private readonly createRuntime: CreateAgentSessionRuntimeFactory = async ({
		cwd,
		agentDir,
		sessionManager,
		sessionStartEvent,
	}) => {
		const settingsManager = SettingsManager.create(cwd, agentDir, { projectTrusted: this.options.trusted(cwd) });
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
			resourceLoaderOptions: { extensionFactories: this.extensionFactories },
		});
		const created = await createAgentSessionFromServices({ services, sessionManager, sessionStartEvent });
		const extensionErrors = services.resourceLoader.getExtensions().errors.map(({ path, error }) => ({
			type: "error" as const,
			message: `Failed to load extension "${path}": ${error}`,
		}));
		return { ...created, services, diagnostics: [...services.diagnostics, ...extensionErrors] };
	};
}

/** One open session: its runtime, its transcript snapshot and stream, its decisions, and its sidebar title and state. */
class HostedSession {
	id: string;
	stream: Stream<"session">;
	readonly runtime: AgentSessionRuntime;
	readonly decisions: DecisionQueue;
	private readonly workspaceId: string;
	private readonly options: SessionHostOptions;
	private readonly onMoved: (from: string, to: string) => void;
	private mapper: TranscriptMapper;
	private snapshot: SessionSnapshot;
	private title: string | null;
	// The state of the last run; open decisions show over it.
	private runState: "idle" | "running" | "failed" = "idle";
	private active = Date.now();
	private unsubscribe: (() => void) | undefined;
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
		onMoved: (from: string, to: string) => void,
	) {
		this.workspaceId = workspaceId;
		this.runtime = runtime;
		this.options = options;
		this.onMoved = onMoved;
		this.id = runtime.session.sessionId;
		this.mapper = this.createMapper();
		this.decisions = new DecisionQueue((change) => {
			this.publish(change);
			this.options.onChange();
			if (change.kind === "decision_open") this.options.onDecision(this.id, change.decision);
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
		};
	}

	/** Whether the session's folder is trusted: it loads the project's resources, and Full access is allowed. */
	trusted(): boolean {
		return this.options.trusted(this.session.sessionManager.getCwd());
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
			onError: (error) =>
				this.notice(
					"error",
					this.options.t("notice.extensionError", {
						path: error.extensionPath,
						event: error.event,
						error: error.error,
					}),
				),
		});
	}

	/** Tells windows the session's model or thinking level when either changed. */
	publishModel(): void {
		const { model, thinking } = this.modelState();
		const shown = this.snapshot.model;
		if (shown?.provider === model?.provider && shown?.id === model?.id && this.snapshot.thinking === thinking) return;
		this.publish({ kind: "model", model, thinking });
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
		const images = attachments.map((image) => ({ type: "image" as const, ...image }));
		// prompt() resolves when the run ends; a refusal (no model) goes into the transcript.
		this.session.prompt(text, { streamingBehavior, images }).catch((error: unknown) => {
			this.notice("error", error instanceof Error ? error.message : String(error));
		});
	}

	async dispose(): Promise<void> {
		this.unsubscribe?.();
		this.decisions.dismissAll();
		await this.runtime.dispose();
	}

	// The SDK replaced the session: the same one reloaded (tree navigation keeps the id) or another one. What
	// the replaced session's extensions asked no longer matters.
	private async rebind(): Promise<void> {
		this.decisions.dismissAll();
		await this.bind();
		const id = this.session.sessionId;
		if (id === this.id) {
			this.publish({ kind: "reset", snapshot: this.read() });
		} else {
			const previous = this.stream;
			const from = this.id;
			this.id = id;
			this.mapper = this.createMapper();
			this.snapshot = this.read();
			this.stream = new Stream("session", id, () => this.snapshot);
			this.onMoved(from, id);
			previous.publish({ kind: "moved", sessionId: id });
		}
		this.title = this.titleFromSession();
		this.options.onChange();
		this.reportDiagnostics();
	}

	private notice(level: NoticeLevel, text: string): void {
		this.publish(this.mapper.notice(level, text));
	}

	private createMapper(): TranscriptMapper {
		return new TranscriptMapper({
			t: this.options.t,
			cwd: this.session.sessionManager.getCwd(),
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
		}
		// The SDK takes messages again once compaction_end is out (it clears its state before the event).
		if (event.type === "compaction_end" && this.held.length > 0) {
			const held = this.held.splice(0);
			for (const message of held) this.send(message.text, message.attachments, message.streamingBehavior);
			this.publish({ kind: "queue", queue: this.queueState() });
		}
		// Extensions and commands can switch the model too; the SDK sends no event for that.
		if (event.type === "thinking_level_changed" || event.type === "agent_start" || event.type === "agent_settled") {
			this.publishModel();
		}
		// A mode change is an entry on the branch (approval-mode.ts in the SDK).
		if (event.type === "entry_appended") this.publishApproval();
		if (event.type === "agent_start") this.setRunState("running");
		if (event.type === "agent_settled") {
			this.setRunState(this.lastRunFailed() ? "failed" : "idle");
			if (!this.stream.hasSubscribers) this.options.onUnseenRun(this.id);
		}
		if (event.type === "session_info_changed" && event.name) this.setTitle(event.name);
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
		return {
			items: this.mapper.itemsFor(
				session.sessionManager.getBranch(),
				session.getTurnFileChanges(),
				session.isStreaming,
			),
			running: session.isStreaming,
			activity: { kind: session.isCompacting ? "compacting" : "idle" },
			queue: this.queueState(),
			...this.modelState(),
			decisions: this.decisions.list(),
			approval: this.approvalState(),
			movedTo: null,
		};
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
