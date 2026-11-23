// The session tree, in the transcript's place: every entry of the session file with the CLI's `/tree` filters, search,
// labels and folded branches, the entry picked with what can be done there (move the session to it, fork from it,
// copy it, label it), the question about summarizing the branch the session leaves, and the summary while it is
// written. Moving to a user message puts its text back in the message box; moving to another entry goes on after it.
import { type KeyboardEvent, useEffect, useMemo, useRef, useState } from "react";
import type { TreeNavigation } from "../../shared/ipc.ts";
import {
	branchStart,
	labelTime,
	type SessionTree,
	TREE_FILTERS,
	type TreeEntry,
	type TreeFilter,
	type TreeRow,
	treeRows,
} from "../../shared/session-tree.ts";
import type { StringKey } from "../../shared/strings.ts";
import { useActions } from "../actions.tsx";
import { useT } from "../i18n.tsx";
import { request } from "../request.ts";
import { useSession } from "../streams.ts";
import { leaveDraft } from "./drafts.ts";

type Translate = ReturnType<typeof useT>;

const FILTER_KEYS: Record<TreeFilter, StringKey> = {
	default: "tree.filterDefault",
	"no-tools": "tree.filterNoTools",
	user: "tree.filterUser",
	labeled: "tree.filterLabeled",
	all: "tree.filterAll",
};

/** The title bar's text and Back for the tree of the session titled `sessionTitle`. */
export function TreeTitle({ sessionTitle, onBack }: { sessionTitle: string; onBack: () => void }) {
	const t = useT();
	return (
		<>
			<div className="titlebar-text">
				<div className="row">
					<button type="button" className="link muted sm ell" onClick={onBack}>
						{sessionTitle}
					</button>
					<span className="faint" aria-hidden="true">
						›
					</span>
					<h2 className="h2 ell">{t("tree.title")}</h2>
				</div>
				<span className="xs muted">{t("tree.subtitle")}</span>
			</div>
			<span className="sp" />
			<button type="button" className="btn ghost sm" onClick={onBack}>
				{t("tree.back")}
			</button>
		</>
	);
}

/** The branch summary question, once the user picked an entry to move to. */
type Question = { entryId: string; choice: "none" | "summarize" | "instructions"; instructions: string };

/** The tree; `onLeave` returns to the session, with a user message's text for its box when the session moved there. */
export function TreeView({ sessionId, onLeave }: { sessionId: string; onLeave: (text: string | null) => void }) {
	const t = useT();
	const actions = useActions();
	const snapshot = useSession(sessionId);
	const [tree, setTree] = useState<SessionTree | null>(null);
	const [filter, setFilter] = useState<TreeFilter | null>(null);
	const [search, setSearch] = useState("");
	const [folded, setFolded] = useState<ReadonlySet<string>>(new Set());
	const [selected, setSelected] = useState<string | null>(null);
	const [labelTimes, setLabelTimes] = useState(false);
	const [labeling, setLabeling] = useState<string | null>(null);
	const [question, setQuestion] = useState<Question | null>(null);
	const [moving, setMoving] = useState<"none" | "summarize" | null>(null);
	const [note, setNote] = useState<string | null>(null);
	const list = useRef<HTMLDivElement>(null);
	const count = snapshot?.items.length ?? 0;
	const running = snapshot?.running ?? false;

	// The tree changes as the session goes on; it is read again when the transcript does.
	// biome-ignore lint/correctness/useExhaustiveDependencies: `count` and `running` are the triggers
	useEffect(() => {
		let current = true;
		request("session.tree", { sessionId })
			.then((read) => {
				if (current) setTree(read);
			})
			.catch(actions.report);
		return () => {
			current = false;
		};
	}, [sessionId, count, running, actions]);

	const shownFilter = filter ?? tree?.filter ?? "default";
	const rows = useMemo(
		() => (tree ? treeRows(tree, { filter: shownFilter, search, folded }) : []),
		[tree, shownFilter, search, folded],
	);
	const total = tree?.entries.filter((entry) => entry.kind !== "usage").length ?? 0;
	const current =
		rows.find((row) => row.entry.id === selected) ?? nearest(rows, tree, selected ?? tree?.leafId ?? null);
	const entry = current?.entry ?? null;

	// The entries take the keyboard when the tree opens: from the session menu, a shortcut or Esc twice.
	useEffect(() => list.current?.focus(), []);

	const shownId = current?.entry.id;
	// biome-ignore lint/correctness/useExhaustiveDependencies: the row to keep in view changes with `shownId`
	useEffect(() => {
		list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
	}, [shownId]);

	const reread = () => request("session.tree", { sessionId }).then(setTree).catch(actions.report);
	const choose = (target: TreeEntry) => {
		if (!tree) return;
		setNote(null);
		if (target.id === tree.leafId) {
			setNote(t("tree.here"));
			return;
		}
		if (tree.skipSummaryQuestion) move(target.id, { kind: "none" });
		else setQuestion({ entryId: target.id, choice: "summarize", instructions: "" });
	};
	const move = (entryId: string, summary: { kind: "none" } | { kind: "summarize"; instructions: string | null }) => {
		setMoving(summary.kind);
		request("session.navigateTree", { sessionId, entryId, summary })
			.then((result: TreeNavigation) => {
				setMoving(null);
				setQuestion(null);
				if (result.kind === "moved") onLeave(result.text);
				else setNote(t(result.kind === "here" ? "tree.here" : "tree.cancelled"));
			})
			.catch((error: unknown) => {
				setMoving(null);
				actions.report(error);
			});
	};
	const fork = (target: TreeEntry) => {
		const position = target.kind === "user" ? "before" : "at";
		request("session.fork", { sessionId, entryId: target.id, position })
			.then(({ sessionId: forked, text }) => {
				if (text) leaveDraft(forked, text);
				actions.openSession(forked);
			})
			.catch(actions.report);
	};
	const copy = (target: TreeEntry) => {
		request("session.copyEntry", { sessionId, entryId: target.id })
			.then(() => setNote(t("tree.copied")))
			.catch(actions.report);
	};
	const saveLabel = (target: TreeEntry, label: string) => {
		setLabeling(null);
		request("session.setLabel", { sessionId, entryId: target.id, label: label.trim() || null })
			.then(reread)
			.catch(actions.report);
	};
	const toggleFold = (row: TreeRow, fold: boolean) => {
		const next = new Set(folded);
		if (fold) next.add(row.entry.id);
		else next.delete(row.entry.id);
		setFolded(next);
	};

	const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
		if (!current || question || labeling !== null) return;
		const index = rows.indexOf(current);
		const mod = window.diffra.platform === "darwin" ? event.metaKey : event.ctrlKey;
		const select = (row: TreeRow | undefined) => {
			event.preventDefault();
			if (row) setSelected(row.entry.id);
		};
		if (event.key === "ArrowUp" && !mod) select(rows[(index - 1 + rows.length) % rows.length]);
		else if (event.key === "ArrowDown" && !mod) select(rows[(index + 1) % rows.length]);
		else if (event.key === "ArrowLeft" && mod) {
			event.preventDefault();
			if (current.foldable && !current.folded) toggleFold(current, true);
			else setSelected(branchStart(rows, current.entry.id, "up"));
		} else if (event.key === "ArrowRight" && mod) {
			event.preventDefault();
			if (current.folded) toggleFold(current, false);
			else setSelected(branchStart(rows, current.entry.id, "down"));
		} else if (event.key === "Enter") {
			event.preventDefault();
			choose(current.entry);
		} else if (event.key === "L" && event.shiftKey && !mod) {
			event.preventDefault();
			setLabeling(current.entry.label ?? "");
		} else if (event.key.toLowerCase() === "x" && mod) {
			event.preventDefault();
			copy(current.entry);
		}
	};
	// Esc closes the question first, then clears the search, then returns to the session.
	const onEscape = (event: KeyboardEvent<HTMLDivElement>) => {
		if (event.key !== "Escape" || event.defaultPrevented || moving) return;
		event.preventDefault();
		if (question) setQuestion(null);
		else if (labeling !== null) setLabeling(null);
		else if (search !== "") setSearch("");
		else onLeave(null);
	};

	return (
		// biome-ignore lint/a11y/noStaticElementInteractions: Esc anywhere in the view goes back, as in the CLI's tree
		<div className="tree-view" onKeyDown={onEscape}>
			<section className="tcard tree-card" aria-label={t("tree.label")}>
				<div className="tcard-h">
					<input
						className="input"
						aria-label={t("tree.search")}
						placeholder={t("tree.searchPlaceholder")}
						value={search}
						onChange={(event) => setSearch(event.target.value)}
					/>
					<fieldset className="seg" aria-label={t("tree.filter")}>
						{TREE_FILTERS.map((value) => (
							<button
								key={value}
								type="button"
								aria-pressed={shownFilter === value}
								onClick={() => {
									setFilter(value);
									setFolded(new Set());
								}}
							>
								{t(FILTER_KEYS[value])}
							</button>
						))}
					</fieldset>
					<span className="sp" />
					<button
						type="button"
						className={labelTimes ? "chip accent" : "chip"}
						aria-pressed={labelTimes}
						onClick={() => setLabelTimes((on) => !on)}
					>
						{t("tree.labelTimes")}
					</button>
				</div>
				<div
					ref={list}
					className="tree-rows mono xs"
					role="listbox"
					tabIndex={0}
					aria-label={t("tree.entries")}
					aria-activedescendant={current ? `tree-${current.entry.id}` : undefined}
					onKeyDown={onKeyDown}
				>
					{tree === null && <p className="muted sm tree-empty">{t("tree.loading")}</p>}
					{tree !== null && rows.length === 0 && <p className="muted sm tree-empty">{t("tree.none")}</p>}
					{rows.map((row) => (
						<TreeLine
							key={row.entry.id}
							row={row}
							selected={row === current}
							leaf={row.entry.id === tree?.leafId}
							labelTimes={labelTimes}
							onSelect={() => setSelected(row.entry.id)}
							onChoose={() => choose(row.entry)}
							onFold={() => toggleFold(row, !row.folded)}
						/>
					))}
				</div>
				<div className="tool-f">
					<span>{t("tree.shown", { shown: String(rows.length), total: String(total) })}</span>
					<span>{t("tree.legendPath")}</span>
					<span>{t(window.diffra.platform === "darwin" ? "tree.legendFoldMac" : "tree.legendFold")}</span>
					<span>{t(window.diffra.platform === "darwin" ? "tree.legendKeysMac" : "tree.legendKeys")}</span>
				</div>
			</section>
			<div className="tree-side">
				{entry && tree && (
					<SelectedCard
						entry={entry}
						leaf={entry.id === tree.leafId}
						labeling={labeling}
						busy={moving !== null}
						onChoose={() => choose(entry)}
						onFork={() => fork(entry)}
						onCopy={() => copy(entry)}
						onLabel={() => setLabeling(entry.label ?? "")}
						onLabelChange={setLabeling}
						onLabelSave={(label) => saveLabel(entry, label)}
					/>
				)}
				{question && moving === null && (
					<SummaryQuestion
						question={question}
						onChange={setQuestion}
						onContinue={() =>
							move(
								question.entryId,
								question.choice === "none"
									? { kind: "none" }
									: {
											kind: "summarize",
											instructions:
												question.choice === "instructions" && question.instructions.trim() !== ""
													? question.instructions
													: null,
										},
							)
						}
						onBack={() => {
							setQuestion(null);
							list.current?.focus();
						}}
					/>
				)}
				{moving === "summarize" && (
					<output className="note info row">
						<span className="spin" aria-hidden="true" />
						<span className="grow">{t("tree.summarizing")}</span>
						<button
							type="button"
							className="btn ghost sm"
							onClick={() => request("session.cancelActivity", { sessionId }).catch(actions.report)}
						>
							{t("common.cancel")}
						</button>
					</output>
				)}
				{note && <output className="xs muted tree-note">{note}</output>}
			</div>
		</div>
	);
}

function TreeLine({
	row,
	selected,
	leaf,
	labelTimes,
	onSelect,
	onChoose,
	onFold,
}: {
	row: TreeRow;
	selected: boolean;
	leaf: boolean;
	labelTimes: boolean;
	onSelect: () => void;
	onChoose: () => void;
	onFold: () => void;
}) {
	const t = useT();
	const { role, text, quiet } = rowText(row.entry, t);
	const { label, labelAt } = row.entry;
	return (
		// biome-ignore lint/a11y/useKeyWithClickEvents: the list box takes the keys and names the row it is at
		<div
			id={`tree-${row.entry.id}`}
			role="option"
			tabIndex={-1}
			aria-selected={selected}
			className={selected ? "fi tree-row on" : "fi tree-row"}
			onClick={onSelect}
			onDoubleClick={onChoose}
		>
			{(row.foldable || row.folded) && row.prefix !== "" ? (
				<button
					type="button"
					className="tree-prefix tree-fold faint"
					tabIndex={-1}
					aria-label={t(row.folded ? "tree.unfold" : "tree.fold")}
					onClick={(event) => {
						event.stopPropagation();
						onFold();
					}}
				>
					{row.prefix}
				</button>
			) : (
				<span className="faint tree-prefix" aria-hidden="true">
					{row.prefix}
				</span>
			)}
			<span className={selected || row.onPath ? "accent tree-mark" : "faint tree-mark"} aria-hidden="true">
				{selected ? "›" : row.onPath ? "•" : ""}
			</span>
			{role && <span className={row.entry.kind === "user" ? "b" : undefined}>{role}</span>}
			<span className={quiet ? "grow ell muted" : "grow ell"}>{text}</span>
			{label && <span className="badge b-warn">[{label}]</span>}
			{labelTimes && label && labelAt !== null && <span className="faint">{labelTime(labelAt, Date.now())}</span>}
			{leaf && <span className="badge b-acc">{t("tree.current")}</span>}
		</div>
	);
}

function SelectedCard({
	entry,
	leaf,
	labeling,
	busy,
	onChoose,
	onFork,
	onCopy,
	onLabel,
	onLabelChange,
	onLabelSave,
}: {
	entry: TreeEntry;
	leaf: boolean;
	labeling: string | null;
	busy: boolean;
	onChoose: () => void;
	onFork: () => void;
	onCopy: () => void;
	onLabel: () => void;
	onLabelChange: (label: string | null) => void;
	onLabelSave: (label: string) => void;
}) {
	const t = useT();
	const { role, text } = rowText(entry, t);
	const user = entry.kind === "user";
	return (
		<section className="tcard" aria-label={t("tree.selected")}>
			<div className="tcard-h">
				<span className="h3">{t("tree.selectedKind", { kind: t(KIND_KEYS[entry.kind]) })}</span>
				<span className="sp" />
				{entry.label && <span className="badge b-warn">{entry.label}</span>}
			</div>
			<div className="tcard-b col g12">
				<p className="sm tree-text">{role ? `${role} ${text}` : text}</p>
				<div className="row wrap">
					<button type="button" className="btn sm primary" disabled={leaf || busy} onClick={onChoose}>
						{t(leaf ? "tree.here" : user ? "tree.resend" : "tree.continue")}
					</button>
					<button type="button" className="btn sm" disabled={busy} onClick={onFork}>
						{t("tree.fork")}
					</button>
				</div>
				<div className="row wrap">
					<button type="button" className="btn sm ghost" onClick={onCopy}>
						{t("tree.copy")}
					</button>
					<button type="button" className="btn sm ghost" onClick={onLabel}>
						{t(entry.label ? "tree.renameLabel" : "tree.addLabel")}
					</button>
				</div>
				{labeling !== null && (
					<form
						className="col g4"
						onSubmit={(event) => {
							event.preventDefault();
							onLabelSave(labeling);
						}}
					>
						<label className="label" htmlFor="tree-label">
							{t("tree.labelField")}
						</label>
						<div className="row">
							<input
								id="tree-label"
								className="input grow"
								maxLength={200}
								// biome-ignore lint/a11y/noAutofocus: the field opens because the user asked to label
								autoFocus
								value={labeling}
								onChange={(event) => onLabelChange(event.target.value)}
							/>
							<button type="submit" className="btn sm primary">
								{t("common.save")}
							</button>
							<button type="button" className="btn sm ghost" onClick={() => onLabelChange(null)}>
								{t("common.cancel")}
							</button>
						</div>
					</form>
				)}
				<p className="xs faint">{t("tree.pickHelp")}</p>
			</div>
		</section>
	);
}

function SummaryQuestion({
	question,
	onChange,
	onContinue,
	onBack,
}: {
	question: Question;
	onChange: (question: Question) => void;
	onContinue: () => void;
	onBack: () => void;
}) {
	const t = useT();
	const option = (choice: Question["choice"], title: StringKey, help: StringKey | null) => (
		<label className="opt">
			<input
				type="radio"
				className="radio"
				name="tree-summary"
				checked={question.choice === choice}
				onChange={() => onChange({ ...question, choice })}
			/>
			<span className="col" style={{ gap: 2 }}>
				<span>{t(title)}</span>
				{help && <span className="xs muted">{t(help)}</span>}
			</span>
		</label>
	);
	return (
		<section className="acard acc" role="dialog" aria-label={t("tree.question")}>
			<div className="acard-h">
				<span className="dot run" aria-hidden="true" />
				{t("tree.question")}
			</div>
			<div className="acard-b">
				{option("none", "tree.noSummary", null)}
				{option("summarize", "tree.summarize", "tree.summarizeHelp")}
				{option("instructions", "tree.summarizeWith", null)}
				{question.choice === "instructions" && (
					<textarea
						className="input area"
						rows={2}
						aria-label={t("tree.instructions")}
						placeholder={t("tree.instructionsPlaceholder")}
						value={question.instructions}
						onChange={(event) => onChange({ ...question, instructions: event.target.value })}
					/>
				)}
			</div>
			<div className="acard-f">
				<button type="button" className="btn primary" onClick={onContinue}>
					{t("tree.continueButton")}
				</button>
				<button type="button" className="btn ghost" onClick={onBack}>
					{t("tree.backToTree")}
				</button>
				<span className="xs faint">{t("tree.skipHelp")}</span>
			</div>
		</section>
	);
}

const KIND_KEYS: Record<TreeEntry["kind"], StringKey> = {
	user: "tree.kindUser",
	assistant: "tree.kindAssistant",
	tool: "tree.kindTool",
	command: "tree.kindCommand",
	message: "tree.kindMessage",
	"custom-message": "tree.kindMessage",
	compaction: "tree.kindCompaction",
	"branch-summary": "tree.kindBranchSummary",
	model: "tree.kindModel",
	thinking: "tree.kindThinking",
	custom: "tree.kindCustom",
	"context-edit": "tree.kindContextEdit",
	label: "tree.kindLabel",
	title: "tree.kindTitle",
	usage: "tree.kindCustom",
};

// What a row says: the kind of entry as the CLI's tree names it ("user:", "[branch summary]:"), and its text.
function rowText(entry: TreeEntry, t: Translate): { role: string | null; text: string; quiet: boolean } {
	switch (entry.kind) {
		case "user":
			return { role: t("tree.user"), text: entry.text, quiet: false };
		case "assistant":
			return {
				role: t("tree.assistant"),
				text: entry.text ?? (entry.ending === "stopped" ? t("tree.aborted") : (entry.error ?? t("tree.noContent"))),
				quiet: true,
			};
		case "tool":
			return { role: null, text: `[${entry.call}]`, quiet: true };
		case "command":
			return { role: t("tree.command"), text: entry.command, quiet: true };
		case "message":
			return { role: null, text: `[${entry.role}]`, quiet: true };
		case "custom-message":
			return { role: `[${entry.customType}]:`, text: entry.text, quiet: true };
		case "compaction":
			return {
				role: null,
				text: t("tree.compaction", { tokens: String(Math.round(entry.tokensBefore / 1000)) }),
				quiet: true,
			};
		case "branch-summary":
			return { role: t("tree.branchSummary"), text: entry.text, quiet: true };
		case "model":
			return { role: null, text: t("tree.model", { model: entry.model }), quiet: true };
		case "thinking":
			return { role: null, text: t("tree.thinking", { level: entry.level }), quiet: true };
		case "custom":
		case "usage":
			return {
				role: null,
				text: t("tree.custom", { type: entry.kind === "custom" ? entry.customType : "usage" }),
				quiet: true,
			};
		case "context-edit":
			return {
				role: null,
				text: t(entry.omitted ? "tree.contextOmit" : "tree.contextReplace", { target: entry.target }),
				quiet: true,
			};
		case "label":
			return {
				role: null,
				text: entry.value === null ? t("tree.labelCleared") : t("tree.labelEntry", { label: entry.value }),
				quiet: true,
			};
		case "title":
			return {
				role: null,
				text: entry.name === null ? t("tree.titleEmpty") : t("tree.titleEntry", { name: entry.name }),
				quiet: true,
			};
	}
}

// The row of the entry, or of its nearest shown ancestor, as the CLI keeps the selection when a filter hides it.
function nearest(rows: TreeRow[], tree: SessionTree | null, id: string | null): TreeRow | undefined {
	if (!tree) return undefined;
	const parents = new Map(tree.entries.map((entry) => [entry.id, entry.parentId]));
	const shown = new Map(rows.map((row) => [row.entry.id, row]));
	for (let at = id; at !== null; at = parents.get(at) ?? null) {
		const row = shown.get(at);
		if (row) return row;
	}
	return rows.at(-1);
}
