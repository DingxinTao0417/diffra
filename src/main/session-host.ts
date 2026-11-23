// Runs the open sessions in the main process: one SDK runtime each, bound to the desktop's extension UI,
// with a `session` stream windows subscribe to. Sessions outlive the windows that show them.
import { randomUUID } from "node:crypto";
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
import type { SessionState, SessionSummary } from "../shared/ipc.ts";
import { applySessionEvent, type NoticeLevel, type SessionEvent, type SessionSnapshot } from "../shared/session.ts";
import type { StringKey } from "../shared/strings.ts";
import { projectTrusted } from "./project-trust.ts";
import type { StoredWorkspace } from "./store.ts";
import { Stream } from "./streams.ts";
import { TranscriptMapper } from "./transcript.ts";
import { createDesktopUIContext } from "./ui-bridge.ts";

export interface SessionHostOptions {
	/** Looks up the strings main writes into transcripts, in the interface language. */
	t: (key: StringKey, values?: Record<string, string>) => string;
	/** Called when a session opens, or a session's title or state changes. */
	onChange: () => void;
	/** The extensions every session loads; the CLI's built-in ones unless a test passes its own. */
	extensionFactories?: InlineExtension[];
	/** Registers extra providers and returns the model sessions start with; the end-to-end entry uses it for the faux model. */
	prepareModels?: (modelRuntime: ModelRuntime) => Model<Api> | undefined;
}

/** The sessions open in this app, by the id the desktop gives them. */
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
	summaries(): SessionSummary[] {
		return [...this.sessions.values()].map((session) => session.summary());
	}

	/** The stream of one open session. */
	stream(id: string): Stream<"session"> | undefined {
		return this.sessions.get(id)?.stream;
	}

	/** Starts a new session in a workspace's folder and returns its id. */
	async create(workspace: StoredWorkspace): Promise<string> {
		const runtime = await createAgentSessionRuntime(this.createRuntime, {
			cwd: workspace.folder,
			agentDir: getAgentDir(),
			sessionManager: SessionManager.create(workspace.folder),
		});
		const session = new HostedSession(randomUUID(), workspace.id, runtime, this.options);
		await session.bind();
		session.reportDiagnostics();
		this.sessions.set(session.id, session);
		this.options.onChange();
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

	/** Stops every session; called before the app quits. */
	async dispose(): Promise<void> {
		const sessions = [...this.sessions.values()];
		this.sessions.clear();
		await Promise.all(sessions.map((session) => session.dispose()));
	}

	private require(id: string): HostedSession {
		const session = this.sessions.get(id);
		if (!session) throw new Error(`No open session ${id}.`);
		return session;
	}

	// Called for the first session of a runtime and again when the SDK replaces it (new, fork, switch).
	private readonly createRuntime: CreateAgentSessionRuntimeFactory = async ({
		cwd,
		agentDir,
		sessionManager,
		sessionStartEvent,
	}) => {
		const settingsManager = SettingsManager.create(cwd, agentDir, { projectTrusted: projectTrusted(cwd, agentDir) });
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

// The interface caps the title; the sidebar shows one line.
const TITLE_LIMIT = 80;

/** One open session: its runtime, its transcript snapshot and stream, and its sidebar title and state. */
class HostedSession {
	readonly id: string;
	readonly stream: Stream<"session">;
	private readonly workspaceId: string;
	private readonly runtime: AgentSessionRuntime;
	private readonly options: SessionHostOptions;
	private readonly mapper: TranscriptMapper;
	private snapshot: SessionSnapshot;
	private title: string | null = null;
	private state: SessionState = "idle";
	private unsubscribe: (() => void) | undefined;

	constructor(id: string, workspaceId: string, runtime: AgentSessionRuntime, options: SessionHostOptions) {
		this.id = id;
		this.workspaceId = workspaceId;
		this.runtime = runtime;
		this.options = options;
		this.mapper = new TranscriptMapper(options.t("notice.stopped"));
		this.snapshot = this.read();
		this.title = this.titleFromSession();
		this.stream = new Stream("session", id, () => this.snapshot);
		runtime.setRebindSession(async () => {
			await this.bind();
			this.publish({ kind: "reset", snapshot: this.read() });
			this.title = this.titleFromSession();
			this.options.onChange();
			this.reportDiagnostics();
		});
	}

	get session(): AgentSession {
		return this.runtime.session;
	}

	summary(): SessionSummary {
		return { id: this.id, workspaceId: this.workspaceId, title: this.title, state: this.state };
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

	private notice(level: NoticeLevel, text: string): void {
		this.publish(this.mapper.notice(level, text));
	}

	private onEvent(event: AgentSessionEvent): void {
		for (const change of this.mapper.map(event)) this.publish(change);
		if (event.type === "agent_start") this.setState("running");
		if (event.type === "agent_settled") this.setState(this.lastRunFailed() ? "failed" : "idle");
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
		this.options.onChange();
	}
}

function firstLine(text: string): string {
	const line = text.trim().split("\n")[0] ?? "";
	return line.length > TITLE_LIMIT ? `${line.slice(0, TITLE_LIMIT)}…` : line;
}
