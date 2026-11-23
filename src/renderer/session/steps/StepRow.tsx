// The rows of a timeline group: a tool call (its status mark, label, tags, arguments and what its result adds),
// which opens in place to its output or an edit's diff; a thought, as one faint line at the Normal detail
// level; and, at the Thinking and Verbose levels, a thought as a block of its own with its text.
import { memo, useState } from "react";
import type { TranscriptItem } from "../../../shared/session.ts";
import { useT } from "../../i18n.tsx";
import { duration } from "../../time.ts";
import { Diff } from "../../ui/Diff.tsx";
import { stepText } from "./step-text.ts";

type ToolItem = Extract<TranscriptItem, { kind: "tool" }>;
type ThinkingItem = Extract<TranscriptItem, { kind: "thinking" }>;

/** A tool call's row; `opened` opens it from the start (the Verbose level). */
export const StepRow = memo(function StepRow({ tool, opened }: { tool: ToolItem; opened: boolean }) {
	const t = useT();
	// null follows the detail level, which can change while the row is on screen.
	const [choice, setOpen] = useState<boolean | null>(null);
	const open = choice ?? opened;
	const text = stepText(tool, t);
	const change = tool.step.kind === "edit" ? tool.step.change : null;
	const body = tool.output !== "" || change !== null;
	return (
		<div className="tli-wrap" data-status={tool.status}>
			<button
				type="button"
				className="tli"
				aria-expanded={body ? open : undefined}
				onClick={() => setOpen(!open)}
				disabled={!body}
			>
				<StatusMark status={tool.status} warning={text.warning} />
				<span className="tli-name">{text.label}</span>
				{text.tags.map((tag) => (
					<span key={tag} className="tag">
						{tag}
					</span>
				))}
				{text.arg && <span className="arg">{text.arg}</span>}
				{text.error && <span className="arg err">{text.error}</span>}
				{text.facts.map((fact) => (
					<span key={fact.text} className={`xs fact ${fact.tone}`}>
						{fact.text}
					</span>
				))}
			</button>
			{open && change && tool.status === "done" && (
				<div className="tli-diff">
					<Diff diff={change.diff} />
				</div>
			)}
			{open && tool.output !== "" && (change === null || tool.status !== "done") && (
				<pre className="tli-out">{tool.output}</pre>
			)}
		</div>
	);
});

/** A thought inside a group at the Normal level: its first line, faint. */
export const ThoughtRow = memo(function ThoughtRow({ thought }: { thought: ThinkingItem }) {
	const t = useT();
	const line = thought.text.trim().split("\n")[0] ?? "";
	return (
		<div className="tli thought">
			<span className="ic faint" aria-hidden="true">
				◇
			</span>
			<span className="muted ell">
				{t("step.thought")}
				{line && ` · ${line}`}
			</span>
		</div>
	);
});

/**
 * A thought as a block of its own: "Thought for 6s" over its text. At the Thinking level it shows the start
 * of the text until opened; at Verbose, all of it.
 */
export const ThinkingBlock = memo(function ThinkingBlock({
	thought,
	live,
	opened,
}: {
	thought: ThinkingItem;
	/** It is still streaming. */
	live: boolean;
	opened: boolean;
}) {
	const t = useT();
	const [choice, setOpen] = useState<boolean | null>(null);
	const open = choice ?? opened;
	const title = live
		? t("transcript.thinking")
		: thought.durationMs !== null
			? t("transcript.thoughtFor", { time: duration(thought.durationMs, t) })
			: t("transcript.thought");
	return (
		<div className="think-block">
			<button type="button" className="tlg-h" aria-expanded={open} onClick={() => setOpen(!open)}>
				{live ? <span className="spin" aria-hidden="true" /> : <span aria-hidden="true">{open ? "⌄" : "›"}</span>}
				{title}
			</button>
			{thought.text.trim() !== "" && <div className={open ? "think-b" : "think-b clamp"}>{thought.text}</div>}
		</div>
	);
});

/** A step's status: a spinner while it runs, then ✓, ✕ or ! for one that ran out of time. */
export function StatusMark({ status, warning }: { status: ToolItem["status"]; warning: boolean }) {
	if (status === "running") return <span className="spin" aria-hidden="true" />;
	if (warning) {
		return (
			<span className="ic warn" aria-hidden="true">
				!
			</span>
		);
	}
	return (
		<span className={status === "failed" ? "ic err" : "ic ok"} aria-hidden="true">
			{status === "failed" ? "✕" : "✓"}
		</span>
	);
}
