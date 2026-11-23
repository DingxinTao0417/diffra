// The transcript: user messages, the assistant's text, and its tool calls grouped into timeline groups.
// A group is open while it is the live end of a run and collapses to a one-line summary when done. The
// agent's questions and plans are cards between them.
import { memo, useState } from "react";
import type { SessionSnapshot, TranscriptItem } from "../../shared/session.ts";
import { useT } from "../i18n.tsx";
import { Markdown } from "./Markdown.tsx";
import { PlanCard } from "./PlanCard.tsx";
import { QuestionsCard } from "./QuestionsCard.tsx";

type ToolItem = Extract<TranscriptItem, { kind: "tool" }>;
type Block = { kind: "item"; item: Exclude<TranscriptItem, ToolItem> } | { kind: "group"; tools: ToolItem[] };

export function Transcript({ snapshot }: { snapshot: SessionSnapshot }) {
	const t = useT();
	const blocks = toBlocks(snapshot.items);
	return (
		<div className="tx" role="log" aria-label={t("transcript.label")}>
			{blocks.map((block, index) => {
				if (block.kind === "group") {
					const live =
						(snapshot.running && index === blocks.length - 1) ||
						block.tools.some((tool) => tool.status === "running");
					// A group is named after its first tool call, which never changes.
					return <StepGroup key={block.tools[0]?.id} tools={block.tools} live={live} />;
				}
				const item = block.item;
				if (item.kind === "plan") {
					const approval = snapshot.decisions.find(
						(decision) => decision.kind === "plan" && decision.toolCallId === item.id,
					);
					const file = approval?.kind === "plan" ? approval.planFile : null;
					return <PlanCard key={item.id} item={item} file={file} />;
				}
				if (item.kind === "questions") return <QuestionsCard key={item.id} item={item} />;
				return <Item key={item.id} item={item} />;
			})}
		</div>
	);
}

// Consecutive tool calls form one group; text, user messages and notices stand between groups.
function toBlocks(items: TranscriptItem[]): Block[] {
	const blocks: Block[] = [];
	for (const item of items) {
		const last = blocks.at(-1);
		if (item.kind !== "tool") blocks.push({ kind: "item", item });
		else if (last?.kind === "group") last.tools.push(item);
		else blocks.push({ kind: "group", tools: [item] });
	}
	return blocks;
}

// Unchanged items keep their identity across events, so only the item that changed renders again.
const Item = memo(function Item({ item }: { item: Extract<TranscriptItem, { kind: "user" | "text" | "notice" }> }) {
	const t = useT();
	switch (item.kind) {
		case "user":
			return (
				<div className="umsg">
					{item.text}
					{item.images > 0 && (
						<span className="xs muted"> · {t("transcript.images", { count: String(item.images) })}</span>
					)}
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
				<div className={`notice ${item.level}`} role={item.level === "error" ? "alert" : undefined}>
					{item.text}
				</div>
			);
	}
});

function StepGroup({ tools, live }: { tools: ToolItem[]; live: boolean }) {
	const t = useT();
	// null follows the default: open while live, closed when done.
	const [open, setOpen] = useState<boolean | null>(null);
	const expanded = open ?? live;
	const failed = tools.filter((tool) => tool.status === "failed").length;
	const ran = tools.length === 1 ? t("transcript.ranOne") : t("transcript.ranMany", { count: String(tools.length) });
	const summary = live
		? t("transcript.working")
		: failed > 0
			? t("transcript.someFailed", { summary: ran, failed: String(failed) })
			: ran;
	return (
		<div className="tlg">
			<button type="button" className="tlg-h" aria-expanded={expanded} onClick={() => setOpen(!expanded)}>
				<span aria-hidden="true">{expanded ? "⌄" : "›"}</span>
				{summary}
			</button>
			{expanded && (
				<div className="tlg-b">
					{tools.map((tool) => (
						<ToolRow key={tool.id} tool={tool} />
					))}
				</div>
			)}
		</div>
	);
}

function ToolRow({ tool }: { tool: ToolItem }) {
	const [open, setOpen] = useState(false);
	const mark =
		tool.status === "running" ? (
			<span className="spin" aria-hidden="true" />
		) : (
			<span className={tool.status === "failed" ? "ic err" : "ic ok"} aria-hidden="true">
				{tool.status === "failed" ? "✕" : "✓"}
			</span>
		);
	return (
		<div className="tli-wrap" data-status={tool.status}>
			<button
				type="button"
				className="tli"
				aria-expanded={tool.output ? open : undefined}
				onClick={() => setOpen(!open)}
				disabled={!tool.output}
			>
				{mark}
				<span className="tli-name">{tool.name}</span>
				{tool.summary && <span className="arg">{tool.summary}</span>}
			</button>
			{open && tool.output && <pre className="tli-out">{tool.output}</pre>}
		</div>
	);
}
