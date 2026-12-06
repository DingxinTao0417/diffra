// What a window shows of a session: its transcript items, run state, queue, model and thinking level, the
// decisions it waits for, its approval mode, what it is busy with besides runs (compacting, retrying), what a run
// does while it writes nothing into the conversation, its right panel, what the overview card shows (extension statuses and widgets, background commands, context and cost,
// what the agent read), the review comments the Changes pane keeps until they are sent, the Terminal pane's tabs, the Browser pane's tabs
// and dev servers, the files open in its panel, its goal and its loops.
// Main keeps the snapshot a window starts from; main and renderer apply the same events with the same reducer.
// A subagent's calls and a session's side task have streams of their own, with their own reducers here.
import type { BrowserState } from "./browser.ts";
import type { ReviewComment } from "./changes.ts";
import type { ApprovalMode, ApprovalRecord, ApprovalState, Decision, Question, QuestionAnswer } from "./decisions.ts";
import type { DesignsState } from "./design.ts";
import type { DiffLines } from "./diff.ts";
import type { FilesState } from "./files.ts";
import type { GoalState } from "./goal.ts";
import type { LoopsState } from "./loops.ts";
import type { CacheWarming, ModelSummary, ThinkingLevel } from "./models.ts";
import type { PanelState } from "./panes.ts";
import type { TerminalsState } from "./terminals.ts";

/** Where a tool call stands. */
export type ToolStatus = "running" | "done" | "failed";

/** A system line's mark: a dot in the color of how something went. */
export type NoticeLevel = "info" | "success" | "warning" | "error";

/**
 * Where the agent's questions stand: waiting for the user, answered, or dismissed without answers. `timedOut` is the
 * countdown's seconds when nobody answered and the recommended options were taken; null when the user answered.
 */
export type QuestionsStatus =
	| { kind: "waiting" }
	| { kind: "answered"; answers: QuestionAnswer[]; timedOut: number | null }
	| { kind: "dismissed" };

/**
 * An image in the conversation: one a tool returned or the user attached. Its bytes stay in main, which gives them
 * by `id` (session.image); `bytes` is its size.
 */
export interface ImageRef {
	id: string;
	mimeType: string;
	bytes: number;
}

/** Where a plan stands: waiting for approval, approved to run in a mode (as a goal or not), or kept planning. */
export type PlanStatus =
	| { kind: "waiting" }
	| { kind: "approved"; mode: ApprovalMode; goal: boolean }
	| { kind: "kept" };

/** How a shell command ended, when its result says so. */
export type CommandOutcome = { kind: "exit"; code: number } | { kind: "timed-out"; seconds: number };

/** The lines an edit added and removed, and the start of its diff. */
export interface EditDiff {
	added: number;
	removed: number;
	diff: DiffLines;
}

/**
 * What a tool call works on, as its step row names it ("Read sdk.ts:1-120", "Command npm test"). Main reads
 * it from the call's arguments and result; paths inside the session's folder are relative to it. Tools the
 * desktop has no step for are `other`, with their name.
 */
export type ToolStep =
	| { kind: "read"; path: string; lines: string | null }
	| { kind: "skill"; name: string }
	| { kind: "write"; path: string }
	| { kind: "edit"; path: string; change: EditDiff | null }
	| {
			kind: "command";
			shell: "bash" | "powershell";
			command: string;
			outcome: CommandOutcome | null;
			/** The call launches a separate command tracked by the SDK. */
			background?: true;
	  }
	| { kind: "search"; pattern: string }
	| { kind: "find"; pattern: string }
	| { kind: "list"; path: string }
	| { kind: "fetch"; url: string }
	| { kind: "web-search"; query: string }
	| { kind: "mcp"; server: string; tool: string; input: string }
	| { kind: "script"; summary: string }
	/** A task list the agent wrote: how many tasks stand where, and the tasks in its order. */
	| { kind: "tasks"; inProgress: number; pending: number; done: number; tasks: Task[] }
	| { kind: "code"; operation: string; subject: string }
	/** Diffra Desktop's `terminal_read`: a tab's last lines, or the list of tabs when `tab` is null. */
	| { kind: "terminal-read"; tab: string | null; lines: number }
	/** Diffra Desktop's `terminal_run`: a command typed into a tab; null until the tab is known (a new one). */
	| { kind: "terminal-run"; tab: string | null; command: string }
	/**
	 * One of Diffra Desktop's browser tools: what it acts on (a URL, the element as the page names it, a field) and
	 * what it gives (the text typed, the keys, the options, what a wait waits for, the code, the files, the size);
	 * `target` is what the call's arguments name until its result names the element.
	 */
	| { kind: "browser"; action: BrowserAction; target: string | null; text: string | null }
	/** `browser_open` with a dev server of launch.json: its name, then its command and port once it answered. */
	| { kind: "dev-server"; name: string; command: string | null; port: number | null }
	/**
	 * One of Diffra Desktop's design tools: what it does and the design it names (empty for a list or a bundled
	 * resource, which `resource` names).
	 */
	| { kind: "design"; action: DesignAction; name: string; resource: string | null }
	| { kind: "other"; name: string; summary: string };

/** What a design step did. */
export type DesignAction = "write" | "edit" | "read" | "screenshot";

/**
 * What a step's row leaves out of its output, for the line above it. `tool` is what the tool cut before it answered
 * (the SDK's truncation details): whole lines, or bytes of one over-long line. `characters` is how much of the
 * tool's answer the row drops; it keeps the end. `full` says the SDK kept the whole output in a file, which main
 * opens by the step's id.
 */
export interface OutputCut {
	tool: { unit: "lines" | "bytes"; hidden: number; total: number } | null;
	characters: number;
	full: boolean;
}

/** One task of the agent's task list, as its first line. */
export interface Task {
	text: string;
	status: "done" | "in-progress" | "pending";
}

/** What a browser tool does with a tab. */
export type BrowserAction =
	| "open"
	| "read"
	| "click"
	| "type"
	| "screenshot"
	| "console"
	| "network"
	| "back"
	| "forward"
	| "reload"
	| "hover"
	| "press"
	| "select"
	| "wait"
	| "evaluate"
	| "upload"
	| "drag"
	| "resize"
	| "resize-back";

/** Where a subagent stands; `background` runs on after its call returned. */
export type AgentStatus = "running" | "background" | "done" | "failed" | "cancelled";

/** One of a running subagent's latest tool calls. */
export interface AgentCall {
	name: string;
	summary: string;
	status: ToolStatus;
}

/** A model that answered in a run: how often, and the thinking level it was asked for (null when the SDK does not say). */
export interface RunModel {
	provider: string;
	id: string;
	thinking: ThinkingLevel | null;
	requests: number;
}

/** The tokens and the cost of a run, summed over its requests. */
export interface RunTokens {
	/** Prompt tokens neither read from the cache nor written to it. */
	input: number;
	cacheRead: number;
	cacheWrite: number;
	output: number;
	/** The part of `output` that was reasoning; null when no request reported it. */
	reasoning: number | null;
	total: number;
	/** In USD. */
	cost: number;
	/** Whether the provider reported every request's cost; false when any is an estimate from the price list. */
	costReported: boolean;
}

/**
 * What a run used, from the user's message to its end, added up from its assistant messages as they ended. A sum
 * that would be partial is null: `tokens` when a request reported no usage, `modelMs` when a request has no
 * duration, `wallMs` when a session file does not say when the run ended.
 */
export interface RunUsage {
	wallMs: number | null;
	/** The models that answered, the one that answered last at the end. */
	models: RunModel[];
	tokens: RunTokens | null;
	/** How long the model took for its answers. */
	modelMs: number | null;
	/** How long the run's tool calls took, added up. */
	toolMs: number;
	/** From the first request to its first token; known for runs this app run streamed. */
	firstTokenMs: number | null;
}

/** A file one turn changed; the path is relative to the session's folder when it is inside it. */
export interface TurnFile {
	path: string;
	kind: "added" | "modified" | "deleted";
	/** Both 0 for binary files and files over 1 MiB. */
	additions: number;
	deletions: number;
	/** False when the file was too large to snapshot. */
	undoable: boolean;
}

/**
 * One row of the transcript. Thinking shows as much as the transcript detail setting says. The agent's
 * questions and plans are cards of their own, keyed by their tool call; a failed call is a tool row.
 * `turn_files` closes a turn that edited files, `actions` the reply a run ended with (copy, fork from here).
 */
export type TranscriptItem =
	/**
	 * `files` names the files attached to it; `skill` the skill it invoked, with `text` as the skill's arguments;
	 * `at` is when it was sent.
	 */
	| { kind: "user"; id: string; text: string; images: ImageRef[]; files: string[]; skill: string | null; at: number }
	| { kind: "text"; id: string; text: string }
	/** `durationMs` is known for thinking that streamed in this app run. */
	| { kind: "thinking"; id: string; text: string; durationMs: number | null }
	| {
			kind: "tool";
			id: string;
			step: ToolStep;
			status: ToolStatus;
			output: string;
			/** What `output` leaves out; null when it is all of it. */
			cut: OutputCut | null;
			/** The images the tool returned with its output. */
			images: ImageRef[];
			/** What the user decided when the call needed their approval; null when it needed none. */
			approval: ApprovalRecord | null;
			/** Milliseconds since the epoch. */
			startedAt: number;
			durationMs: number | null;
	  }
	| {
			kind: "agent";
			id: string;
			agentType: string;
			description: string;
			status: AgentStatus;
			calls: AgentCall[];
			startedAt: number;
			durationMs: number | null;
	  }
	| { kind: "questions"; id: string; questions: Question[]; status: QuestionsStatus }
	/** `file` is the plan file the SDK saved, known for plans this app run asked to approve. */
	| { kind: "plan"; id: string; plan: string; status: PlanStatus; file: string | null }
	/**
	 * A page the agent wrote with `show_visual` (a diagram, an animation, an interactive explanation), shown in a
	 * sandboxed frame; main serves its HTML at `visualUrl` (shared/visual.ts), so the item carries only its title.
	 */
	| { kind: "visual"; id: string; title: string }
	/**
	 * A call that added, changed or deleted one of the user's todos (shared/todos.ts). `todoId` is null until an add
	 * returns; `title` is the todo's title when the call returned (the card shows the live one while the todo exists).
	 */
	| {
			kind: "todo";
			id: string;
			action: "add" | "update" | "delete";
			todoId: string | null;
			title: string;
			status: "running" | "done";
	  }
	| { kind: "turn_files"; id: string; turnId: string; files: TurnFile[]; undone: boolean }
	/** The session entry of the reply, which "fork from here" forks at, when it was written, and what the run used. */
	| { kind: "actions"; id: string; entryId: string; at: number; usage: RunUsage }
	/** `read` and `modified` are the files the summarized messages read and changed. */
	| {
			kind: "summary";
			id: string;
			source: "compaction" | "branch";
			text: string;
			tokensBefore: number | null;
			read: string[];
			modified: string[];
	  }
	/** A message an extension added to the conversation for the user to see. */
	| { kind: "custom"; id: string; customType: string; text: string }
	| { kind: "notice"; id: string; level: NoticeLevel; text: string };

export interface SessionQueue {
	steering: string[];
	followUp: string[];
}

/** What a session does besides runs: compacting its context, or waiting to retry a failed request. */
export type SessionActivity =
	| { kind: "idle" }
	| { kind: "compacting" }
	/** `at` is when the next attempt starts, in milliseconds since the epoch. */
	| { kind: "retrying"; attempt: number; maxAttempts: number; at: number; error: string };

/**
 * What a run does while it writes nothing into the conversation: it waits for the model's first token, the model
 * thinks, the model writes a tool call's arguments (the tool's name, and what it works on once the arguments say),
 * or the context is compacted. `since` is when the quiet stretch began, in milliseconds since the epoch.
 */
export type RunActivity =
	| { kind: "none" }
	| { kind: "waiting"; since: number }
	| { kind: "thinking"; since: number }
	| { kind: "writing"; since: number; tool: string; target: string }
	| { kind: "compacting"; since: number };

/** A shell command the session started in the background, as the overview card lists it. */
export interface BackgroundCommandSummary {
	id: string;
	command: string;
	shell: "bash" | "powershell";
	status: "running" | "exited" | "stopped" | "failed";
	/** Set once it exited by itself. */
	exitCode: number | null;
	/** Milliseconds since the epoch. */
	startedAt: number;
	endedAt: number | null;
	/** Why it failed. */
	error: string | null;
}

/** How much of the end of a background command's output its view keeps, in characters. */
export const COMMAND_OUTPUT_LIMIT = 64 * 1024;

/** The line an extension shows with `setStatus`, without terminal colors. */
export interface ExtensionStatus {
	key: string;
	text: string;
}

/** The lines an extension shows with `setWidget`, without terminal colors. */
export interface ExtensionWidget {
	key: string;
	lines: string[];
}

/** What cache warming does now: nothing (with why, when known), a refresh due at a time, or a refresh under way. */
export type CacheWarmingState =
	| { kind: "inactive"; reason: string | null }
	| { kind: "scheduled"; at: number; savings: number | null }
	| { kind: "refreshing"; savings: number | null };

/** A session's context use and cost, for the overview card's Context & cost. */
export interface SessionUsage {
	/** Tokens in the context; null while unknown, after a compaction until the next answer. */
	contextTokens: number | null;
	/** The model's context window; 0 when unknown. */
	contextWindow: number;
	/** How full the context may get before it is compacted, in tokens; null when automatic compaction is off. */
	compactAt: number | null;
	/** Everything the session cost so far in USD: replies, subagents, summaries, cache warming. */
	cost: number;
	/** The share of the latest request's prompt read from the cache, in percent; null without cache activity. */
	cacheHits: number | null;
	cacheWarming: { mode: CacheWarming; state: CacheWarmingState };
}

/**
 * Something the agent read: a file (relative to the session's folder when inside it), a page it opened or fetched
 * (its address without the scheme, as steps name it), an MCP server whose tools it called, or a skill it loaded.
 */
export type Source =
	| { kind: "file"; path: string }
	| { kind: "page"; address: string }
	| { kind: "mcp"; server: string }
	| { kind: "skill"; name: string };

/** A session keeps this many sources, the newest. */
export const SOURCE_LIMIT = 200;

/** The sources after the agent read `source`: it comes first, once, and the oldest go beyond the limit. */
export function addSource(sources: Source[], source: Source): Source[] {
	const key = JSON.stringify(source);
	return [source, ...sources.filter((known) => JSON.stringify(known) !== key)].slice(0, SOURCE_LIMIT);
}

export interface SessionSnapshot {
	items: TranscriptItem[];
	running: boolean;
	activity: SessionActivity;
	runActivity: RunActivity;
	queue: SessionQueue;
	model: ModelSummary | null;
	thinking: ThinkingLevel;
	/** Open decisions, oldest first; the decision area shows the first. */
	decisions: Decision[];
	approval: ApprovalState;
	/** The session this one became (a new session or another file opened in its runtime); windows follow it. */
	movedTo: string | null;
	panel: PanelState;
	/** Extensions' statuses, by key. */
	statuses: ExtensionStatus[];
	/** Extensions' widgets, in the order they were first set. */
	widgets: ExtensionWidget[];
	/** Background commands, oldest first. */
	commands: BackgroundCommandSummary[];
	/** Null until the session has a model. */
	usage: SessionUsage | null;
	/** Review comments on the Changes pane's diffs, oldest first, sent or not. */
	comments: ReviewComment[];
	terminals: TerminalsState;
	browser: BrowserState;
	files: FilesState;
	goal: GoalState;
	loops: LoopsState;
	/** The Design tab's designs and places, without their HTML. */
	designs: DesignsState;
	/** What the agent read, newest first, each once. */
	sources: Source[];
}

/**
 * A change to a session's snapshot. `text_delta` streams into a text or thinking item. `run_activity` replaces what
 * the run does while it writes nothing. `reset` replaces the
 * snapshot, after the SDK replaced the session in place; `moved` says the runtime now runs another session,
 * which has its own stream. A null status text or widget removes it; `command` adds or replaces a command;
 * `comments` is the new list of review comments, `terminals` the Terminal pane's new tabs, `browser` the Browser
 * pane's new tabs and dev servers, `files` the files open in the panel, `goal` the session's goal, `loops`
 * whether it runs loops, `designs` the Design tab's designs, and `source` something the agent read just now.
 */
export type SessionEvent =
	| { kind: "item_added"; item: TranscriptItem }
	| { kind: "item_changed"; item: TranscriptItem }
	| { kind: "text_delta"; id: string; delta: string }
	| { kind: "run"; running: boolean }
	| { kind: "activity"; activity: SessionActivity }
	| { kind: "run_activity"; activity: RunActivity }
	| { kind: "queue"; queue: SessionQueue }
	| { kind: "model"; model: ModelSummary | null; thinking: ThinkingLevel }
	| { kind: "decision_open"; decision: Decision }
	| { kind: "decision_closed"; id: string }
	| { kind: "approval"; approval: ApprovalState }
	| { kind: "reset"; snapshot: SessionSnapshot }
	| { kind: "moved"; sessionId: string }
	| { kind: "panel"; panel: PanelState }
	| { kind: "status"; key: string; text: string | null }
	| { kind: "widget"; key: string; lines: string[] | null }
	| { kind: "command"; command: BackgroundCommandSummary }
	| { kind: "usage"; usage: SessionUsage | null }
	| { kind: "comments"; comments: ReviewComment[] }
	| { kind: "terminals"; terminals: TerminalsState }
	| { kind: "browser"; browser: BrowserState }
	| { kind: "files"; files: FilesState }
	| { kind: "goal"; goal: GoalState }
	| { kind: "loops"; loops: LoopsState }
	| { kind: "designs"; designs: DesignsState }
	| { kind: "source"; source: Source };

/** The events that change transcript items, which side tasks stream too. */
export type ItemEvent = Extract<SessionEvent, { kind: "item_added" | "item_changed" | "text_delta" }>;

/** Returns the snapshot after `event`; never changes the snapshot it is given. */
export function applySessionEvent(snapshot: SessionSnapshot, event: SessionEvent): SessionSnapshot {
	switch (event.kind) {
		case "item_added":
		case "item_changed":
		case "text_delta":
			return { ...snapshot, items: applyItemEvent(snapshot.items, event) };
		case "run":
			return { ...snapshot, running: event.running };
		case "activity":
			return { ...snapshot, activity: event.activity };
		case "run_activity":
			return { ...snapshot, runActivity: event.activity };
		case "queue":
			return { ...snapshot, queue: event.queue };
		case "model":
			return { ...snapshot, model: event.model, thinking: event.thinking };
		case "decision_open":
			return { ...snapshot, decisions: [...snapshot.decisions, event.decision] };
		case "decision_closed":
			return { ...snapshot, decisions: snapshot.decisions.filter((decision) => decision.id !== event.id) };
		case "approval":
			return { ...snapshot, approval: event.approval };
		case "reset":
			return event.snapshot;
		case "moved":
			return { ...snapshot, movedTo: event.sessionId };
		case "panel":
			return { ...snapshot, panel: event.panel };
		case "status": {
			const others = snapshot.statuses.filter((status) => status.key !== event.key);
			const statuses = event.text === null ? others : [...others, { key: event.key, text: event.text }];
			return { ...snapshot, statuses: statuses.sort((a, b) => a.key.localeCompare(b.key)) };
		}
		case "widget":
			return { ...snapshot, widgets: upsert(snapshot.widgets, event.key, event.lines) };
		case "command":
			return {
				...snapshot,
				commands: snapshot.commands.some((command) => command.id === event.command.id)
					? snapshot.commands.map((command) => (command.id === event.command.id ? event.command : command))
					: [...snapshot.commands, event.command],
			};
		case "usage":
			return { ...snapshot, usage: event.usage };
		case "comments":
			return { ...snapshot, comments: event.comments };
		case "terminals":
			return { ...snapshot, terminals: event.terminals };
		case "browser":
			return { ...snapshot, browser: event.browser };
		case "files":
			return { ...snapshot, files: event.files };
		case "goal":
			return { ...snapshot, goal: event.goal };
		case "loops":
			return { ...snapshot, loops: event.loops };
		case "designs":
			return { ...snapshot, designs: event.designs };
		case "source":
			return { ...snapshot, sources: addSource(snapshot.sources, event.source) };
	}
}

/** The items after an item was added or changed, or text streamed into one. */
export function applyItemEvent(items: TranscriptItem[], event: ItemEvent): TranscriptItem[] {
	switch (event.kind) {
		case "item_added":
			return [...items, event.item];
		case "item_changed":
			return items.map((item) => (item.id === event.item.id ? event.item : item));
		case "text_delta":
			return items.map((item) =>
				item.id === event.id && (item.kind === "text" || item.kind === "thinking")
					? { ...item, text: item.text + event.delta }
					: item,
			);
	}
}

// A widget replaced in place keeps its place; a new one goes last; null lines remove it.
function upsert(widgets: ExtensionWidget[], key: string, lines: string[] | null): ExtensionWidget[] {
	if (lines === null) return widgets.filter((widget) => widget.key !== key);
	if (!widgets.some((widget) => widget.key === key)) return [...widgets, { key, lines }];
	return widgets.map((widget) => (widget.key === key ? { key, lines } : widget));
}

type ToolItem = Extract<TranscriptItem, { kind: "tool" }>;

/** The key of a stream about one thing in a session, such as a subagent or a background command. */
export function itemKey(sessionId: string, id: string): string {
	return JSON.stringify([sessionId, id]);
}

/**
 * What a subagent did besides what its transcript row shows: the task the parent gave it, its own tool calls
 * (oldest first) and its final answer, once known.
 */
export interface SubagentLog {
	task: string;
	calls: ToolItem[];
	answer: string | null;
}

/** A change to a subagent's log: a call added or changed (by id), its answer, or a new log after a reload. */
export type SubagentEvent =
	| { kind: "call"; item: ToolItem }
	| { kind: "answer"; text: string }
	| { kind: "reset"; log: SubagentLog };

/** Returns the log after `event`. */
export function applySubagentEvent(log: SubagentLog, event: SubagentEvent): SubagentLog {
	switch (event.kind) {
		case "call":
			return {
				...log,
				calls: log.calls.some((call) => call.id === event.item.id)
					? log.calls.map((call) => (call.id === event.item.id ? event.item : call))
					: [...log.calls, event.item],
			};
		case "answer":
			return { ...log, answer: event.text };
		case "reset":
			return event.log;
	}
}

/** A side task: the questions asked on the side and their answers, whether one is being answered, and its model. */
export interface SideTaskSnapshot {
	items: TranscriptItem[];
	running: boolean;
	/** The model that answers (the fast model); null when there is none. */
	model: string | null;
}

/** A change to a side task; `reset` starts it over (Clear). */
export type SideTaskEvent =
	| ItemEvent
	| Extract<SessionEvent, { kind: "run" }>
	| { kind: "reset"; snapshot: SideTaskSnapshot };

/** Returns the side task after `event`. */
export function applySideTaskEvent(snapshot: SideTaskSnapshot, event: SideTaskEvent): SideTaskSnapshot {
	switch (event.kind) {
		case "item_added":
		case "item_changed":
		case "text_delta":
			return { ...snapshot, items: applyItemEvent(snapshot.items, event) };
		case "run":
			return { ...snapshot, running: event.running };
		case "reset":
			return event.snapshot;
	}
}
