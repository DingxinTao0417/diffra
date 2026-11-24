// The rows of a timeline group: a tool call (its status mark, label, tags, arguments and what its result adds),
// which opens in place to its output, its images or an edit's diff, and whose file (what Read, Write or Edit worked
// on) opens in the Files pane at its lines; consecutive edits of one file as one row that opens to each diff; a
// thought, as one faint line at the Normal detail level; and, at the Thinking and Verbose levels, a thought as a block
// of its own with its text. An output that is not all of it says so above it, and what the user decided about a
// call's approval is a quiet line under its row.
import { Check, ChevronRight, Lightbulb, ShieldCheck, ShieldX, TriangleAlert, X } from "lucide-react";
import { memo, type ReactNode, useContext, useState } from "react";
import { approvalLine } from "../../../shared/decisions.ts";
import { stepFile } from "../../../shared/files.ts";
import type { OutputCut, TranscriptItem } from "../../../shared/session.ts";
import { useT } from "../../i18n.tsx";
import { duration } from "../../time.ts";
import { Diff } from "../../ui/Diff.tsx";
import { FileLinks } from "../file-links.ts";
import { StepImages, sizeText } from "../Images.tsx";
import { StepOutputs } from "../step-outputs.ts";
import { stepText } from "./step-text.ts";

type ToolItem = Extract<TranscriptItem, { kind: "tool" }>;
type ThinkingItem = Extract<TranscriptItem, { kind: "thinking" }>;

/** A tool call's row; `opened` opens it from the start (the Verbose level). */
export const StepRow = memo(function StepRow({ tool, opened }: { tool: ToolItem; opened: boolean }) {
	const t = useT();
	const openFile = useContext(FileLinks);
	// null follows the detail level, which can change while the row is on screen.
	const [choice, setOpen] = useState<boolean | null>(null);
	const open = choice ?? opened;
	const text = stepText(tool, t);
	const change = tool.step.kind === "edit" ? tool.step.change : null;
	const body = tool.output !== "" || change !== null || tool.images.length > 0;
	const file = openFile ? stepFile(tool.step) : null;
	// A failed call's output is its error: open, the output under the row says it in full, so the row does not repeat
	// its first line.
	const errorBelow = open && tool.output !== "";
	const rest: ReactNode = (
		<>
			{text.arg && <span className="arg">{text.arg}</span>}
			{text.error && !errorBelow && <span className="arg err">{text.error}</span>}
			{text.facts.map((fact) => (
				<span key={fact.text} className={`xs fact ${fact.tone}`}>
					{fact.text}
				</span>
			))}
		</>
	);
	const mark = (
		<>
			<StatusMark status={tool.status} warning={text.warning} />
			<span className="tli-name">{text.label}</span>
		</>
	);
	return (
		<div className="tli-wrap" data-status={tool.status}>
			{openFile && file ? (
				// The file is a link of its own, so the row's toggle is its mark and label; a button holds no button.
				<div className="tli">
					<button
						type="button"
						className="tli-toggle"
						// Named after the whole row, as the row's button is for other steps.
						aria-label={[text.label, ...text.tags, text.arg, text.error, ...text.facts.map((fact) => fact.text)]
							.filter(Boolean)
							.join(" ")}
						aria-expanded={body ? open : undefined}
						onClick={() => setOpen(!open)}
						disabled={!body}
					>
						{mark}
					</button>
					{text.tags.map((tag) => (
						<button
							key={tag}
							type="button"
							className="tag tag-link"
							title={t("files.openAt", { file: file.path })}
							onClick={() => openFile(file)}
						>
							{tag}
						</button>
					))}
					{rest}
				</div>
			) : (
				<button
					type="button"
					className="tli"
					aria-expanded={body ? open : undefined}
					onClick={() => setOpen(!open)}
					disabled={!body}
				>
					{mark}
					{text.tags.map((tag) => (
						<span key={tag} className="tag">
							{tag}
						</span>
					))}
					{rest}
				</button>
			)}
			{tool.approval && <ApprovalLine tool={tool} />}
			{open && change && tool.status === "done" && (
				<div className="tli-diff">
					<Diff diff={change.diff} />
				</div>
			)}
			{open && tool.output !== "" && (change === null || tool.status !== "done") && (
				<>
					{tool.cut && <CutNote tool={tool} cut={tool.cut} />}
					<pre className="tli-out">{tool.output}</pre>
				</>
			)}
			{open && <StepImages images={tool.images} />}
		</div>
	);
});

/**
 * Consecutive edits of one file as one row: "Edit a.ts ×3 +12 −4" with the lines added and removed summed; it opens
 * to each edit's diff, one under another, with its own counts. Only edits that went through are merged.
 */
export const EditsRow = memo(function EditsRow({ tools, opened }: { tools: ToolItem[]; opened: boolean }) {
	const t = useT();
	const openFile = useContext(FileLinks);
	const [choice, setOpen] = useState<boolean | null>(null);
	const open = choice ?? opened;
	const first = tools[0];
	if (!first) return null;
	const text = stepText(first, t);
	const changes = tools.map((tool) => (tool.step.kind === "edit" ? tool.step.change : null));
	const added = changes.reduce((sum, change) => sum + (change?.added ?? 0), 0);
	const removed = changes.reduce((sum, change) => sum + (change?.removed ?? 0), 0);
	const took = tools.reduce((sum, tool) => sum + (tool.durationMs ?? 0), 0);
	const file = openFile ? stepFile(first.step) : null;
	const facts = (
		<>
			<span className="xs fact faint">{t("step.times", { count: String(tools.length) })}</span>
			<span className="xs fact ok">+{added}</span>
			<span className="xs fact err">−{removed}</span>
			{took >= 1000 && <span className="xs fact faint">{duration(took, t)}</span>}
		</>
	);
	const mark = (
		<>
			<StatusMark status="done" warning={false} />
			<span className="tli-name">{text.label}</span>
		</>
	);
	const name = [
		text.label,
		...text.tags,
		t("step.times", { count: String(tools.length) }),
		`+${added}`,
		`−${removed}`,
	];
	return (
		<div className="tli-wrap" data-status="done">
			{openFile && file ? (
				<div className="tli">
					<button
						type="button"
						className="tli-toggle"
						aria-label={name.join(" ")}
						aria-expanded={open}
						onClick={() => setOpen(!open)}
					>
						{mark}
					</button>
					{text.tags.map((tag) => (
						<button
							key={tag}
							type="button"
							className="tag tag-link"
							title={t("files.openAt", { file: file.path })}
							onClick={() => openFile(file)}
						>
							{tag}
						</button>
					))}
					{facts}
				</div>
			) : (
				<button type="button" className="tli" aria-expanded={open} onClick={() => setOpen(!open)}>
					{mark}
					{text.tags.map((tag) => (
						<span key={tag} className="tag">
							{tag}
						</span>
					))}
					{facts}
				</button>
			)}
			{tools.map((tool) => tool.approval && <ApprovalLine key={tool.id} tool={tool} />)}
			{open &&
				tools.map((tool, index) => {
					const change = changes[index];
					return (
						<div key={tool.id} className="tli-edit">
							<div className="tli-edit-h xs">
								<span className="faint">{t("step.editNumber", { index: String(index + 1) })}</span>
								{change && (
									<>
										<span className="ok">+{change.added}</span>
										<span className="err">−{change.removed}</span>
									</>
								)}
							</div>
							{change ? (
								<div className="tli-diff">
									<Diff diff={change.diff} />
								</div>
							) : (
								<pre className="tli-out">{tool.output}</pre>
							)}
						</div>
					);
				})}
		</div>
	);
});

// The quiet line under a call that needed the user's approval: what was asked and what was decided.
function ApprovalLine({ tool }: { tool: ToolItem }) {
	const t = useT();
	const record = tool.approval;
	if (!record) return null;
	const allowed = record.answer.kind === "once" || record.answer.kind === "always";
	const Icon = allowed ? ShieldCheck : ShieldX;
	return (
		<div className="tli-approval">
			<Icon size={12} strokeWidth={1.8} aria-hidden="true" />
			<span className="ell">{approvalLine(record, t)}</span>
		</div>
	);
}

// The line over an output that is not all of it: how much the tool and the row left out, and, once the call ended
// and the SDK kept the whole output in a file, a button that opens it. Main finds the file by the step's id.
function CutNote({ tool, cut }: { tool: ToolItem; cut: OutputCut }) {
	const t = useT();
	const openOutput = useContext(StepOutputs);
	const amount = (value: number) => value.toLocaleString("en-US");
	const parts: string[] = [];
	if (cut.tool?.unit === "lines") {
		parts.push(t("step.cutLines", { hidden: amount(cut.tool.hidden), total: amount(cut.tool.total) }));
	}
	if (cut.tool?.unit === "bytes") {
		parts.push(t("step.cutBytes", { hidden: sizeText(cut.tool.hidden), total: sizeText(cut.tool.total) }));
	}
	if (cut.characters > 0) parts.push(t("step.cutCharacters", { hidden: amount(cut.characters) }));
	return (
		<div className="tli-cut">
			<span className="grow">{parts.length > 0 ? parts.join(" ") : t("step.cutSome")}</span>
			{cut.full && tool.status !== "running" && openOutput && (
				<button type="button" className="btn ghost sm" onClick={() => openOutput(tool.id)}>
					{t("step.openFull")}
				</button>
			)}
		</div>
	);
}

/** A thought inside a group at the Normal level: its first line, faint. */
export const ThoughtRow = memo(function ThoughtRow({ thought }: { thought: ThinkingItem }) {
	const t = useT();
	const line = thought.text.trim().split("\n")[0] ?? "";
	return (
		<div className="tli thought">
			<span className="ic faint" aria-hidden="true">
				<Lightbulb size={14} strokeWidth={2} />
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
				{live ? (
					<span className="spin" aria-hidden="true" />
				) : (
					<ChevronRight className="caret" size={16} aria-hidden="true" />
				)}
				{title}
			</button>
			{thought.text.trim() !== "" && <div className={open ? "think-b" : "think-b clamp"}>{thought.text}</div>}
		</div>
	);
});

/** A step's status: a spinner while it runs, then a check, a cross, or a warning for one that ran out of time. */
export function StatusMark({ status, warning }: { status: ToolItem["status"]; warning: boolean }) {
	if (status === "running") return <span className="spin" aria-hidden="true" />;
	if (warning) {
		return (
			<span className="ic warn" aria-hidden="true">
				<TriangleAlert size={14} strokeWidth={2.2} />
			</span>
		);
	}
	return (
		<span className={status === "failed" ? "ic err" : "ic ok"} aria-hidden="true">
			{status === "failed" ? <X size={15} strokeWidth={2.6} /> : <Check size={15} strokeWidth={2.6} />}
		</span>
	);
}
