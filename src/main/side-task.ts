// A session's side task: questions asked next to the run without touching it. The first question starts a
// second SDK session in the same folder from a copy of the session's branch, in memory (nothing is saved), with
// read-only tools, no extensions and the fast model, without thinking; later questions continue it. Clear ends
// it. Its transcript streams to the Side task pane through the same mapper as a session's.
import {
	type AgentSession,
	createAgentSession,
	DefaultResourceLoader,
	getAgentDir,
	SessionManager,
	SettingsManager,
} from "@diffra-ai/cli";
import { applySideTaskEvent, type SideTaskEvent, type SideTaskSnapshot } from "../shared/session.ts";
import type { StringKey } from "../shared/strings.ts";
import type { ImageStore } from "./image-store.ts";
import { Stream } from "./streams.ts";
import { TranscriptMapper } from "./transcript.ts";

type Model = NonNullable<AgentSession["model"]>;

/** The tools a side task may use: reading and searching the session's folder. */
export const SIDE_TASK_TOOLS = ["read", "grep", "find", "ls"];

const SIDE_TASK_PROMPT =
	"You are answering a quick question on the side of the conversation above. The conversation goes on without you: you cannot change files, run commands or continue its work, and nothing you say reaches it unless the user sends it there. Answer briefly and directly.";

/** One session's side task. */
export class SideTask {
	readonly stream: Stream<"side">;
	private readonly parent: AgentSession;
	private readonly t: (key: StringKey, values?: Record<string, string>) => string;
	// The images of what the side task read go with the session's, which windows ask for them.
	private readonly images: ImageStore;
	private snapshot: SideTaskSnapshot;
	// The side session once the first question started it; replaced with a new one after Clear.
	private session: Promise<AgentSession> | undefined;
	private mapper: TranscriptMapper | undefined;
	private generation = 0;

	constructor(
		sessionId: string,
		parent: AgentSession,
		t: (key: StringKey, values?: Record<string, string>) => string,
		images: ImageStore,
	) {
		this.parent = parent;
		this.t = t;
		this.images = images;
		this.snapshot = this.empty();
		this.stream = new Stream("side", sessionId, () => this.snapshot);
	}

	/**
	 * Asks a question and resolves once it is asked; the answer streams to the pane, and a failed answer shows as
	 * an error line. Rejects when the side task cannot start (no model).
	 */
	async send(text: string): Promise<void> {
		if (this.snapshot.running) throw new Error("The side task is still answering.");
		const starting = this.session ?? this.start();
		this.session = starting;
		const generation = this.generation;
		let session: AgentSession;
		try {
			session = await starting;
		} catch (error) {
			// The next question tries again, after the user picked a model or signed in.
			if (this.session === starting) this.session = undefined;
			throw error;
		}
		if (generation !== this.generation) return;
		// prompt() resolves when the answer ends; the question is asked once the side session started.
		session.prompt(text).catch((error: unknown) => {
			const message = error instanceof Error ? error.message : String(error);
			if (this.mapper && generation === this.generation) this.publish(this.mapper.notice("error", message));
		});
	}

	/** Ends the side task: what was asked and answered is forgotten. */
	clear(): void {
		this.generation += 1;
		this.dispose();
		this.snapshot = this.empty();
		this.stream.publish({ kind: "reset", snapshot: this.snapshot });
	}

	/** Stops the side session, if it started. */
	dispose(): void {
		const session = this.session;
		this.session = undefined;
		this.mapper = undefined;
		// A side session that failed to start has nothing to stop; its failure went to the window that asked.
		session?.then((started) => started.dispose()).catch(() => {});
	}

	private empty(): SideTaskSnapshot {
		return { items: [], running: false, model: fastModel(this.parent)?.id ?? null };
	}

	private async start(): Promise<AgentSession> {
		const generation = this.generation;
		const parent = this.parent;
		const cwd = parent.sessionManager.getCwd();
		const agentDir = getAgentDir();
		const model = fastModel(parent);
		if (!model) throw new Error(this.t("side.noModel"));
		// Settings in memory: a side task never writes them, and never warms the cache of its model.
		const settingsManager = SettingsManager.inMemory(
			{ ...parent.settingsManager.getSettings(), cacheWarming: "off" },
			{ projectTrusted: parent.settingsManager.isProjectTrusted() },
		);
		const resourceLoader = new DefaultResourceLoader({
			cwd,
			agentDir,
			settingsManager,
			noExtensions: true,
			noSkills: true,
			noPromptTemplates: true,
			noThemes: true,
			appendSystemPrompt: [SIDE_TASK_PROMPT],
		});
		await resourceLoader.reload();
		// A copy of the branch without its header: the side session gets an id of its own.
		const branch = structuredClone(parent.sessionManager.getBranch());
		const { session } = await createAgentSession({
			cwd,
			agentDir,
			modelRuntime: parent.modelRuntime,
			model,
			thinkingLevel: "off",
			tools: SIDE_TASK_TOOLS,
			sessionManager: SessionManager.inMemory(cwd, undefined, branch),
			settingsManager,
			resourceLoader,
		});
		const mapper = new TranscriptMapper({
			t: this.t,
			cwd,
			images: this.images,
			lastReply: () => {
				const last = session.sessionManager.getLeafEntry();
				return last?.type === "message" && last.message.role === "assistant"
					? { entryId: last.id, at: last.message.timestamp }
					: undefined;
			},
		});
		if (generation === this.generation) this.mapper = mapper;
		session.subscribe((event) => {
			if (this.mapper !== mapper) return;
			for (const change of mapper.map(event)) {
				switch (change.kind) {
					case "item_added":
					case "item_changed":
					case "text_delta":
					case "run":
						this.publish(change);
				}
			}
		});
		return session;
	}

	private publish(event: SideTaskEvent): void {
		this.snapshot = applySideTaskEvent(this.snapshot, event);
		this.stream.publish(event);
	}
}

/**
 * The model of side requests, as the SDK's `resolveFastModel` picks it (which it does not export): the
 * `fastModel` setting when it names a known model as `provider/id` or by its id alone, otherwise the session's.
 */
export function fastModel(session: AgentSession): Model | undefined {
	const reference = session.settingsManager.getSettings().fastModel?.trim();
	if (!reference) return session.model;
	const runtime = session.modelRuntime;
	const slash = reference.indexOf("/");
	const exact = slash > 0 ? runtime.getModel(reference.slice(0, slash), reference.slice(slash + 1)) : undefined;
	if (exact) return exact;
	const byId = runtime.getModels().filter((model) => model.id === reference);
	return byId.length === 1 ? byId[0] : session.model;
}
