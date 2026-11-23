// Runs the open sessions in the main process: one SDK runtime each, bound to the desktop's extension UI,
// with a `session` stream windows subscribe to. Sessions outlive the windows that show them. A session is
// known by its SDK session id; when its runtime switches to another session, its windows follow.
import type { Api, Model } from "@diffra-ai/ai";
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
	type ModelRuntime,
	SessionManager,
	SettingsManager,
} from "@diffra-ai/cli";
import type { SessionDetails, SessionState } from "../shared/ipc.ts";
import { applySessionEvent, type NoticeLevel, type SessionEvent, type SessionSnapshot } from "../shared/session.ts";
import type { StringKey } from "../shared/strings.ts";
import { firstLine } from "./session-catalog.ts";
import { measureMessages } from "./session-details.ts";
import { Stream } from "./streams.ts";
import { TranscriptMapper } from "./transcript.ts";
import { createDesktopUIContext } from "./ui-bridge.ts";

export interface SessionHostOptions {
	/** Looks up the strings main writes into transcripts, in the interface language. */
	t: (key: StringKey, values?: Record<string, string>) => string;
	/** Called when a session opens or closes, or a session's title or state changes. */
	onChange: () => void;
	/** A run ended while no window showed the session. */
	onUnseenRun: (id: string) => void;
	/** Whether sessions in a folder load its project resources. */
	trusted: (cwd: string) => boolean;
	/** The extensions every session loads; the CLI's built-in ones unless a test passes its own. */
	extensionFactories?: InlineExtension[];
	/** Registers extra providers and returns the model sessions start with; the end-to-end entry uses it for the faux model. */
	prepareModels?: (modelRuntime: ModelRuntime) => Model<Api> | undefined;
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

	/** Starts a new session in a folder of a workspace and returns its id. */
	create(workspaceId: string, cwd: string): Promise<string> {
		return this.start(workspaceId, cwd, SessionManager.create(cwd));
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
	prompt(id: string, text: string): void {
		this.require(id).send(text, "steer");
	}

	/** Sends a message for after the current run, or starts a run when none is going on. */
	followUp(id: string, text: string): void {
		this.require(id).send(text, "followUp");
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
		const services = await createAgentSessionServices({
			cwd,
			agentDir,
			settingsManager,
			modelRuntimeSignal: AbortSignal.timeout(15_000),
			resourceLoaderOptions: { extensionFactories: this.extensionFactories },
		});
		const model = this.options.prepareModels?.(services.modelRuntime);
		const created = await createAgentSessionFromServices({ services, sessionManager, sessionStartEvent, model });
		const extensionErrors = services.resourceLoader.getExtensions().errors.map(({ path, error }) => ({
			type: "error" as const,
			message: `Failed to load extension "${path}": ${error}`,
		}));
		return { ...created, services, diagnostics: [...services.diagnostics, ...extensionErrors] };
	};
}

/** One open session: its runtime, its transcript snapshot and stream, and its sidebar title and state. */
class HostedSession {
	id: string;
	stream: Stream<"session">;
	readonly runtime: AgentSessionRuntime;
	private readonly workspaceId: string;
	private readonly options: SessionHostOptions;
	private readonly onMoved: (from: string, to: string) => void;
	private mapper: TranscriptMapper;
	private snapshot: SessionSnapshot;
	private title: string | null;
	private state: SessionState = "idle";
	private active = Date.now();
	private unsubscribe: (() => void) | undefined;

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
		this.mapper = new TranscriptMapper(options.t("notice.stopped"));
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
			state: this.state,
			active: this.active,
		};
	}

	/** Subscribes to the current SDK session and binds the desktop's extension UI to it. */
	async bind(): Promise<void> {
		this.unsubscribe?.();
		// Subscribe before binding, so what session_start handlers add reaches the transcript.
		this.unsubscribe = this.session.subscribe((event) => this.onEvent(event));
		await this.session.bindExtensions({
			uiContext: createDesktopUIContext({
				cancelled: (title) => this.notice("warning", this.options.t("notice.uiRequestCancelled", { title })),
				notify: (message, level) => this.notice(level, message),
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

	/** Writes the runtime's new diagnostics (settings warnings, extensions that failed to load) into the transcript. */
	reportDiagnostics(): void {
		for (const diagnostic of this.runtime.takeUnreportedDiagnostics())
			this.notice(diagnostic.type, diagnostic.message);
	}

	/** Starts a run, or queues the text the given way while one is going on. */
	send(text: string, streamingBehavior: "steer" | "followUp"): void {
		// prompt() resolves when the run ends; a refusal (no model, compaction running) goes into the transcript.
		this.session.prompt(text, { streamingBehavior }).catch((error: unknown) => {
			this.notice("error", error instanceof Error ? error.message : String(error));
		});
	}

	async dispose(): Promise<void> {
		this.unsubscribe?.();
		await this.runtime.dispose();
	}

	// The SDK replaced the session: the same one reloaded (tree navigation keeps the id) or another one.
	private async rebind(): Promise<void> {
		await this.bind();
		const id = this.session.sessionId;
		if (id === this.id) {
			this.publish({ kind: "reset", snapshot: this.read() });
		} else {
			const previous = this.stream;
			const from = this.id;
			this.id = id;
			this.mapper = new TranscriptMapper(this.options.t("notice.stopped"));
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

	private onEvent(event: AgentSessionEvent): void {
		for (const change of this.mapper.map(event)) this.publish(change);
		if (event.type === "agent_start") this.setState("running");
		if (event.type === "agent_settled") {
			this.setState(this.lastRunFailed() ? "failed" : "idle");
			if (!this.stream.hasSubscribers) this.options.onUnseenRun(this.id);
		}
		if (event.type === "session_info_changed" && event.name) this.setTitle(event.name);
	}

	private publish(event: SessionEvent): void {
		this.snapshot = applySessionEvent(this.snapshot, event);
		this.stream.publish(event);
		if (this.title === null && event.kind === "item_added" && event.item.kind === "user") {
			this.setTitle(event.item.text);
		}
	}

	private read(): SessionSnapshot {
		const session = this.session;
		const model = session.model;
		return {
			items: this.mapper.itemsFor(session.messages),
			running: session.isStreaming,
			queue: { steering: [...session.getSteeringMessages()], followUp: [...session.getFollowUpMessages()] },
			model: model ? { provider: model.provider, id: model.id, name: model.name } : null,
			movedTo: null,
		};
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

	private setState(state: SessionState): void {
		this.state = state;
		this.active = Date.now();
		this.options.onChange();
	}
}
