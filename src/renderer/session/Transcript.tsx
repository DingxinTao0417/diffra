// The transcript: user messages, the assistant's text, and its tool calls grouped into timeline groups. A
// group is open while it is the live end of a run ("Working · 39s") and collapses to a one-line summary of what
// it did when done; one with a failed step stays open at that step. The detail level decides the rest: Normal shows
// thoughts as one line inside groups, Thinking shows them as blocks of their own, and Verbose also opens every
// group and step. Subagents, the agent's questions, plans, visuals and todos, the files a turn edited, summaries and system lines
// stand between groups. While a run goes on and writes nothing, the last line says what it does. Images show as
// thumbnails in the user's message and under a collapsed group's line, and consecutive edits of one file as one row.
// A group with more rows than fit its box scrolls inside that box instead of pushing the conversation down: a long
// run keeps one height, and while it runs it shows its newest rows.
import { ChevronRight } from "lucide-react";
import { type CSSProperties, memo, useLayoutEffect, useRef, useState } from "react";
import type { TranscriptDetail } from "../../shared/ipc.ts";
import type { SessionSnapshot, TranscriptItem } from "../../shared/session.ts";
import { messageParts, titleText } from "../../shared/todos.ts";
import { useActions } from "../actions.tsx";
import { useT } from "../i18n.tsx";
import { contextText } from "../models/model-text.ts";
import { useTodos } from "../streams.ts";
import { clock, duration, useNow } from "../time.ts";
import { CopyButton } from "../ui/CopyButton.tsx";
import { ActivityLine } from "./ActivityLine.tsx";
import { AgentRow } from "./AgentRow.tsx";
import { ConversationImages, Thumbnails } from "./Images.tsx";
import { Markdown } from "./Markdown.tsx";
import { MessageActions } from "./MessageActions.tsx";
import { PlanCard } from "./PlanCard.tsx";
import { QuestionsCard } from "./QuestionsCard.tsx";
import { EditsRow, StepRow, ThinkingBlock, ThoughtRow } from "./steps/StepRow.tsx";
import { groupSummary } from "./steps/step-text.ts";
import { TodoCard } from "./TodoCard.tsx";
import { TurnFilesCard } from "./TurnFilesCard.tsx";
import { VisualCard } from "./VisualCard.tsx";

type ToolItem = Extract<TranscriptItem, { kind: "tool" }>;
type ThinkingItem = Extract<TranscriptItem, { kind: "thinking" }>;
type Step = ToolItem | ThinkingItem;
type Block =
	| { kind: "item"; item: Exclude<TranscriptItem, ToolItem | { kind: "actions" }> }
	| { kind: "group"; steps: Step[] }
	/** The reply's text goes with its actions, for Copy. */
	| { kind: "actions"; item: Extract<TranscriptItem, { kind: "actions" }>; reply: string };

/** `onBlocks` hears how many blocks of content the transcript shows, as that changes. */
export function Transcript({
	sessionId,
	snapshot,
	detail,
	onBlocks,
}: {
	sessionId: string;
	snapshot: SessionSnapshot;
	detail: TranscriptDetail;
	onBlocks?: (count: number) => void;
}) {
	const t = useT();
	const { blocks, content, runFrom } = toBlocks(snapshot.items, detail);
	const live = (index: number) => snapshot.running && index === blocks.length - 1;
	const ticking = snapshot.items.some(
		(item) => (item.kind === "tool" || item.kind === "agent") && item.status === "running",
	);
	const now = useNow(ticking || snapshot.running || snapshot.runActivity.kind !== "none");
	useLayoutEffect(() => {
		onBlocks?.(content);
	}, [onBlocks, content]);
	return (
		<ConversationImages.Provider value={sessionId}>
			<div className="tx" role="log" aria-label={t("transcript.label")}>
				{blocks.map((block, index) => {
					if (block.kind === "group") {
						const running =
							live(index) || block.steps.some((step) => step.kind === "tool" && step.status === "running");
						// A group is named after its first step, which never changes.
						return (
							<StepGroup key={block.steps[0]?.id} steps={block.steps} live={running} detail={detail} now={now} />
						);
					}
					if (block.kind === "actions") {
						return (
							<MessageActions key={block.item.id} sessionId={sessionId} item={block.item} reply={block.reply} />
						);
					}
					const item = block.item;
					switch (item.kind) {
						case "plan":
							return <PlanCard key={item.id} sessionId={sessionId} item={item} />;
						case "questions":
							return <QuestionsCard key={item.id} item={item} />;
						case "visual":
							return <VisualCard key={item.id} sessionId={sessionId} item={item} />;
						case "todo":
							return <TodoCard key={item.id} item={item} />;
						case "thinking":
							return (
								<ThinkingBlock
									key={item.id}
									thought={item}
									live={live(index) && item.durationMs === null}
									opened={detail === "verbose"}
								/>
							);
						case "agent":
							return <AgentRow key={item.id} sessionId={sessionId} agent={item} now={now} />;
						case "turn_files":
							return <TurnFilesCard key={item.id} sessionId={sessionId} item={item} />;
						default:
							// The text of the run that goes on may still grow.
							return <Item key={item.id} item={item} growing={snapshot.running && index >= runFrom} />;
					}
				})}
				<ActivityLine activity={snapshot.runActivity} detail={detail} now={now} />
			</div>
		</ConversationImages.Provider>
	);
}

// Consecutive steps form one group; at the Normal level thoughts are steps too, and a group of thoughts
// alone is left out. Everything else stands between groups. `content` counts the blocks but the rows under
// replies, and `runFrom` is where the blocks after the last finished run begin; both come from the one pass.
function toBlocks(
	items: TranscriptItem[],
	detail: TranscriptDetail,
): { blocks: Block[]; content: number; runFrom: number } {
	const blocks: Block[] = [];
	let reply: string[] = [];
	let rows = 0;
	let runFrom = 0;
	// A group is complete once something else follows it, or at the end.
	const endGroup = () => {
		const last = blocks.at(-1);
		if (last?.kind === "group" && !last.steps.some((step) => step.kind === "tool")) blocks.pop();
	};
	for (const item of items) {
		const last = blocks.at(-1);
		if (item.kind === "tool" || (item.kind === "thinking" && detail === "normal")) {
			if (last?.kind === "group") last.steps.push(item);
			else blocks.push({ kind: "group", steps: [item] });
			continue;
		}
		endGroup();
		if (item.kind === "user") reply = [];
		if (item.kind === "text") reply.push(item.text);
		if (item.kind !== "actions") {
			blocks.push({ kind: "item", item });
			continue;
		}
		blocks.push({ kind: "actions", item, reply: reply.join("\n\n") });
		rows += 1;
		runFrom = blocks.length;
	}
	endGroup();
	return { blocks, content: blocks.length - rows, runFrom };
}

// Unchanged items keep their identity across events, so only the item that changed renders again.
const Item = memo(function Item({
	item,
	growing,
}: {
	item: Extract<TranscriptItem, { kind: "user" | "text" | "notice" | "summary" | "custom" }>;
	growing: boolean;
}) {
	const t = useT();
	switch (item.kind) {
		case "user":
			// `data-prompt` marks the user's messages for the line that pins the one the view is under.
			if (item.skill !== null) {
				return (
					<div className="boxed row sm" data-prompt={item.id}>
						<span className="badge b-acc">{t("transcript.skill")}</span>
						<span className="b">{item.skill}</span>
						<span className="muted grow">{item.text}</span>
					</div>
				);
			}
			return (
				<div className="umsg-wrap" data-prompt={item.id}>
					<div className="umsg">
						{(item.images.length > 0 || item.files.length > 0) && (
							<div className="row wrap umsg-files">
								<Thumbnails images={item.images} label={t("image.attached")} />
								{item.files.map((file) => (
									<span key={file} className="xs faint">
										{file}
									</span>
								))}
							</div>
						)}
						<MessageText text={item.text} />
					</div>
					<div className="umsg-act">
						{item.text !== "" && <CopyButton text={item.text} label={t("actions.copyMessage")} />}
						<span>{clock(item.at)}</span>
					</div>
				</div>
			);
		case "text":
			return item.text.trim() === "" ? null : (
				<div className="narr">
					<Markdown text={item.text} growing={growing} />
				</div>
			);
		case "notice":
			return (
				<div
					className={`sysline ${NOTICE_CLASSES[item.level]}`}
					role={item.level === "error" ? "alert" : undefined}
				>
					{item.level !== "info" && <span className={`dot ${DOT_CLASSES[item.level]}`} aria-hidden="true" />}
					{item.text}
				</div>
			);
		case "summary":
			return <Summary item={item} />;
		case "custom":
			return (
				<div className="boxed col g4">
					<span className="badge">{item.customType}</span>
					<Markdown text={item.text} />
				</div>
			);
	}
});

// A user message's text, its todo references (`[todo:<id>]`, which Send puts in) as links to the todo.
function MessageText({ text }: { text: string }) {
	const t = useT();
	const actions = useActions();
	const todos = useTodos();
	const parts = messageParts(text);
	if (parts.every((part) => part.kind === "text")) return text;
	return parts.map((part, index) => {
		const key = `${index}`;
		if (part.kind === "text") return <span key={key}>{part.text}</span>;
		const todo = todos?.todos.find(({ id }) => id === part.id);
		return (
			<button
				key={key}
				type="button"
				className="todo-ref"
				disabled={todos !== null && todo === undefined}
				title={todo ? t("todos.cardOpen", { title: titleText(todo.title) }) : t("todos.deleted")}
				onClick={() => actions.navigate({ kind: "todos", todoId: part.id })}
			>
				{todo ? titleText(todo.title) : t("todos.ref")}
			</button>
		);
	});
}

const NOTICE_CLASSES = { info: "faint", success: "", warning: "warn", error: "err" } as const;
const DOT_CLASSES = { info: "", success: "ok", warning: "warn", error: "err" } as const;

function Summary({ item }: { item: Extract<TranscriptItem, { kind: "summary" }> }) {
	const t = useT();
	const [open, setOpen] = useState(false);
	const compaction = item.source === "compaction";
	return (
		<div className="boxed col">
			<div className="row sm">
				<span className="badge">{t(compaction ? "transcript.compactionBadge" : "transcript.branchBadge")}</span>
				<span className="grow">
					{compaction && item.tokensBefore !== null
						? t("transcript.compacted", { tokens: contextText(item.tokensBefore) })
						: t(compaction ? "transcript.compactedShort" : "transcript.branchSummary")}
				</span>
				<button type="button" className="btn ghost sm" aria-expanded={open} onClick={() => setOpen(!open)}>
					{open ? t("transcript.hideSummary") : t("transcript.showSummary")}
				</button>
			</div>
			{open && (
				<>
					<Markdown text={item.text} />
					<SummaryFiles label={t("transcript.filesRead")} files={item.read} />
					<SummaryFiles label={t("transcript.filesModified")} files={item.modified} />
				</>
			)}
		</div>
	);
}

// The files a summary's messages read or changed, which the SDK lists after the summary.
function SummaryFiles({ label, files }: { label: string; files: string[] }) {
	if (files.length === 0) return null;
	return (
		<div className="col g4">
			<span className="xs faint">
				{label} · {files.length}
			</span>
			<div className="row wrap g4">
				{files.map((file) => (
					<span key={file} className="tag" title={file}>
						{file.split("/").at(-1)}
					</span>
				))}
			</div>
		</div>
	);
}

/**
 * Steps in a row as one group: open while live, at the Verbose level, or when one of its steps failed (that step
 * open too); otherwise one line that says what the group did and, once that is a second, how long it took.
 */
type Row = { kind: "step"; step: Step } | { kind: "edits"; tools: ToolItem[] };

// How many rows of a group stay in view; the rest scroll inside the group.
const ROWS_IN_VIEW = 8;
// A group's rows: consecutive edits of one file that went through are one row; a failed edit keeps its own.
function groupRows(steps: Step[]): Row[] {
	const rows: Row[] = [];
	for (const step of steps) {
		const last = rows.at(-1);
		const previous = last?.kind === "edits" ? last.tools[0] : last?.step;
		if (step.kind === "tool" && mergesWith(step, previous)) {
			if (last?.kind === "edits") last.tools.push(step);
			else if (previous?.kind === "tool") rows[rows.length - 1] = { kind: "edits", tools: [previous, step] };
			continue;
		}
		rows.push({ kind: "step", step });
	}
	return rows;
}

function mergesWith(step: ToolItem, previous: Step | undefined): boolean {
	return (
		previous?.kind === "tool" &&
		step.step.kind === "edit" &&
		previous.step.kind === "edit" &&
		step.status === "done" &&
		previous.status === "done" &&
		step.step.path === previous.step.path
	);
}

export function StepGroup({
	steps,
	live,
	detail,
	now,
}: {
	steps: Step[];
	live: boolean;
	detail: TranscriptDetail;
	now: number;
}) {
	const t = useT();
	const tools = steps.filter((step) => step.kind === "tool");
	const failed = tools.filter((tool) => tool.status === "failed").length;
	// null follows the default: open while live, at the Verbose level or with a failed step, closed when done.
	const [open, setOpen] = useState<boolean | null>(null);
	const expanded = open ?? (live || detail === "verbose" || failed > 0);
	const started = Math.min(...tools.map((tool) => tool.startedAt));
	const ended = Math.max(...tools.map((tool) => tool.startedAt + (tool.durationMs ?? 0)));
	const did = groupSummary(tools, t);
	const done = failed > 0 ? t("transcript.someFailed", { summary: did, failed: String(failed) }) : did;
	const rows = groupRows(steps);
	// At the Verbose level every step is open anyway, so its rows keep their height; the other levels keep a group of
	// a long run to the box, which the wheel scrolls, and on into the conversation once the box ends.
	const clipped = detail !== "verbose" && rows.length > ROWS_IN_VIEW;
	const body = useRef<HTMLDivElement>(null);
	// Whether the box shows its last row: a running group keeps its newest step in view until the user scrolls up.
	const atEnd = useRef(true);
	// Whether it is scrolled away from its first row: its top rows then fade out instead of being cut.
	const [scrolled, setScrolled] = useState(false);
	// `expanded` and rows.length are the triggers: the box appears when the group opens, and each new row belongs at
	// its end while the group runs.
	// biome-ignore lint/correctness/useExhaustiveDependencies: see above
	useLayoutEffect(() => {
		const element = body.current;
		if (!element || !clipped || !live || !atEnd.current) return;
		element.scrollTop = element.scrollHeight;
	}, [clipped, live, expanded, rows.length]);
	// A box drawn anew when the group opens starts at its first row: its top rows are whole, not faded. The scroll
	// events that follow say the rest.
	// biome-ignore lint/correctness/useExhaustiveDependencies: `expanded` is the trigger: the box is drawn anew.
	useLayoutEffect(() => {
		setScrolled(Boolean(body.current?.scrollTop));
	}, [expanded]);
	// A group left open by a failed step shows that step, not only its first rows.
	useLayoutEffect(() => {
		const element = body.current;
		if (!element || !clipped || !expanded || live || failed === 0) return;
		const target = element.querySelector<HTMLElement>('[data-status="failed"]');
		if (target) element.scrollTop += target.getBoundingClientRect().top - element.getBoundingClientRect().top;
	}, [clipped, expanded, live, failed]);
	// Scrolling inside the box: from its end it follows the run again, as the conversation itself does.
	const onScroll = () => {
		const element = body.current;
		if (!element) return;
		atEnd.current = element.scrollHeight - element.scrollTop - element.clientHeight < 8;
		setScrolled(element.scrollTop > 0);
	};
	// The Verbose level gives every group's time, as it always did; the others leave out what rounds to nothing.
	// Steps of a session file from before the SDK timed calls have no durations to add up.
	const timed = detail === "verbose" || (ended - started >= 1000 && tools.some((tool) => tool.durationMs !== null));
	const images = tools.flatMap((tool) => tool.images);
	const summary = live
		? t("transcript.workingFor", { time: duration(now - started, t) })
		: timed
			? t("transcript.took", { summary: done, time: duration(ended - started, t) })
			: done;
	return (
		<div className="tlg">
			<button type="button" className="tlg-h" aria-expanded={expanded} onClick={() => setOpen(!expanded)}>
				<ChevronRight className="caret" size={16} aria-hidden="true" />
				{summary}
			</button>
			{!expanded && images.length > 0 && (
				<div className="tlg-thumbs">
					<Thumbnails images={images} label={t("image.ofGroup")} />
				</div>
			)}
			{expanded && (
				<div
					className={clipped ? (scrolled ? "tlg-b clip scrolled" : "tlg-b clip") : "tlg-b"}
					ref={body}
					// The box's height in the stylesheet counts these rows.
					style={clipped ? ({ "--tlg-rows": ROWS_IN_VIEW } as CSSProperties) : undefined}
					onScroll={clipped ? onScroll : undefined}
				>
					{rows.map((row) =>
						row.kind === "edits" ? (
							<EditsRow key={row.tools[0]?.id} tools={row.tools} opened={detail === "verbose"} />
						) : row.step.kind === "tool" ? (
							<StepRow
								key={row.step.id}
								tool={row.step}
								opened={detail === "verbose" || row.step.status === "failed"}
							/>
						) : (
							<ThoughtRow key={row.step.id} thought={row.step} />
						),
					)}
				</div>
			)}
		</div>
	);
}
