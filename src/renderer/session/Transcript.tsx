// The transcript: user messages, the assistant's text, and its tool calls grouped into timeline groups. A
// group is open while it is the live end of a run ("Working · 39s") and collapses to a one-line summary when
// done. The detail level decides the rest: Normal shows thoughts as one line inside groups, Thinking shows
// them as blocks of their own, and Verbose also opens every group and step. Subagents, the agent's questions
// and plans, the files a turn edited, summaries and system lines stand between groups.
import { memo, useState } from "react";
import type { TranscriptDetail } from "../../shared/ipc.ts";
import type { SessionSnapshot, TranscriptItem } from "../../shared/session.ts";
import { useT } from "../i18n.tsx";
import { contextText } from "../models/model-text.ts";
import { duration, useNow } from "../time.ts";
import { AgentRow } from "./AgentRow.tsx";
import { Markdown } from "./Markdown.tsx";
import { MessageActions } from "./MessageActions.tsx";
import { PlanCard } from "./PlanCard.tsx";
import { QuestionsCard } from "./QuestionsCard.tsx";
import { StepRow, ThinkingBlock, ThoughtRow } from "./steps/StepRow.tsx";
import { TurnFilesCard } from "./TurnFilesCard.tsx";

type ToolItem = Extract<TranscriptItem, { kind: "tool" }>;
type ThinkingItem = Extract<TranscriptItem, { kind: "thinking" }>;
type Step = ToolItem | ThinkingItem;
type Block =
	| { kind: "item"; item: Exclude<TranscriptItem, ToolItem | { kind: "actions" }> }
	| { kind: "group"; steps: Step[] }
	/** The reply's text goes with its actions, for Copy. */
	| { kind: "actions"; item: Extract<TranscriptItem, { kind: "actions" }>; reply: string };

export function Transcript({
	sessionId,
	snapshot,
	detail,
}: {
	sessionId: string;
	snapshot: SessionSnapshot;
	detail: TranscriptDetail;
}) {
	const t = useT();
	const blocks = toBlocks(snapshot.items, detail);
	const live = (index: number) => snapshot.running && index === blocks.length - 1;
	const ticking = snapshot.items.some(
		(item) => (item.kind === "tool" || item.kind === "agent") && item.status === "running",
	);
	const now = useNow(ticking || snapshot.running);
	const latestTurn = snapshot.items.findLast((item) => item.kind === "turn_files" && !item.undone)?.id;
	return (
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
						return (
							<TurnFilesCard key={item.id} sessionId={sessionId} item={item} latest={item.id === latestTurn} />
						);
					default:
						return <Item key={item.id} item={item} />;
				}
			})}
		</div>
	);
}

// Consecutive steps form one group; at the Normal level thoughts are steps too, and a group of thoughts
// alone is left out. Everything else stands between groups.
function toBlocks(items: TranscriptItem[], detail: TranscriptDetail): Block[] {
	const blocks: Block[] = [];
	let reply: string[] = [];
	for (const item of items) {
		const last = blocks.at(-1);
		if (item.kind === "tool" || (item.kind === "thinking" && detail === "normal")) {
			if (last?.kind === "group") last.steps.push(item);
			else blocks.push({ kind: "group", steps: [item] });
			continue;
		}
		if (item.kind === "user") reply = [];
		if (item.kind === "text") reply.push(item.text);
		if (item.kind === "actions") blocks.push({ kind: "actions", item, reply: reply.join("\n\n") });
		else blocks.push({ kind: "item", item });
	}
	return blocks.filter((block) => block.kind !== "group" || block.steps.some((step) => step.kind === "tool"));
}

// Unchanged items keep their identity across events, so only the item that changed renders again.
const Item = memo(function Item({
	item,
}: {
	item: Extract<TranscriptItem, { kind: "user" | "text" | "notice" | "summary" | "custom" }>;
}) {
	const t = useT();
	switch (item.kind) {
		case "user":
			if (item.skill !== null) {
				return (
					<div className="boxed row sm">
						<span className="badge b-acc">{t("transcript.skill")}</span>
						<span className="b">{item.skill}</span>
						<span className="muted grow">{item.text}</span>
					</div>
				);
			}
			return (
				<div className="umsg">
					{(item.images > 0 || item.files.length > 0) && (
						<div className="row wrap umsg-files">
							{Array.from({ length: item.images }, (_, index) => (
								// Images have no names of their own in the message; their place is their identity.
								// biome-ignore lint/suspicious/noArrayIndexKey: see above
								<span key={index} className="thumb" role="img" aria-label={t("transcript.image")} />
							))}
							{item.files.map((file) => (
								<span key={file} className="xs faint">
									{file}
								</span>
							))}
						</div>
					)}
					{item.text}
				</div>
			);
		case "text":
			return item.text.trim() === "" ? null : (
				<div className="narr">
					<Markdown text={item.text} />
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

/** Steps in a row as one group: open while live or at the Verbose level, a one-line summary when done. */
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
	// null follows the default: open while live or at the Verbose level, closed when done.
	const [open, setOpen] = useState<boolean | null>(null);
	const expanded = open ?? (live || detail === "verbose");
	const tools = steps.filter((step) => step.kind === "tool");
	const failed = tools.filter((tool) => tool.status === "failed").length;
	const started = Math.min(...tools.map((tool) => tool.startedAt));
	const ended = Math.max(...tools.map((tool) => tool.startedAt + (tool.durationMs ?? 0)));
	const ran = tools.length === 1 ? t("transcript.ranOne") : t("transcript.ranMany", { count: String(tools.length) });
	const done = failed > 0 ? t("transcript.someFailed", { summary: ran, failed: String(failed) }) : ran;
	const summary = live
		? t("transcript.workingFor", { time: duration(now - started, t) })
		: detail === "verbose"
			? t("transcript.took", { summary: done, time: duration(ended - started, t) })
			: done;
	return (
		<div className="tlg">
			<button type="button" className="tlg-h" aria-expanded={expanded} onClick={() => setOpen(!expanded)}>
				<span aria-hidden="true">{expanded ? "⌄" : "›"}</span>
				{summary}
			</button>
			{expanded && (
				<div className="tlg-b">
					{steps.map((step) =>
						step.kind === "tool" ? (
							<StepRow key={step.id} tool={step} opened={detail === "verbose"} />
						) : (
							<ThoughtRow key={step.id} thought={step} />
						),
					)}
				</div>
			)}
		</div>
	);
}
