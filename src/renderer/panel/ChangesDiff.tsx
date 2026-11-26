// One file's inline comparison: its hunks, each with the actions its scope allows (stage, unstage,
// revert), and review comments on its lines. A click on a line number starts a comment there; a Shift-click
// on another one of the same side makes it a range. Comments sit under their last line; ones whose lines this
// diff does not show are listed after it.
import { Fragment, useState } from "react";
import {
	type ChangedFile,
	type ChangeScope,
	type DiffHunk,
	type FileDiff,
	type HunkLine,
	inWorkingTree,
	type ReviewComment,
} from "../../shared/changes.ts";
import type { StringKey } from "../../shared/strings.ts";
import { useT } from "../i18n.tsx";
import { request } from "../request.ts";
import type { PanelHost } from "./Panel.tsx";

/** What a hunk's buttons do. */
export type HunkAction = "stage" | "unstage" | "revert";

const ACTION_LABELS: Record<HunkAction, StringKey> = {
	stage: "changes.stageHunk",
	unstage: "changes.unstageHunk",
	revert: "changes.revertHunk",
};

// A comment quotes at most this much of the code it is about, as the request allows.
const MAX_QUOTED_LINES = 200;
const MAX_QUOTED_LENGTH = 2000;

interface Draft {
	side: "old" | "new";
	start: number;
	end: number;
	text: string;
}

export function ChangesDiff({
	sessionId,
	scope,
	file,
	diff,
	comments,
	busy,
	host,
	onHunk,
}: {
	sessionId: string;
	scope: ChangeScope;
	file: ChangedFile;
	diff: FileDiff | null;
	/** The session's comments on this file. */
	comments: ReviewComment[];
	busy: boolean;
	host: PanelHost;
	onHunk: (action: HunkAction, hunk: DiffHunk) => void;
}) {
	const t = useT();
	const [draft, setDraft] = useState<Draft | null>(null);
	const actions = hunkActions(scope, file);

	if (!diff) return <p className="chg-empty muted">{t("changes.loading")}</p>;
	switch (diff.kind) {
		case "binary":
			return <p className="chg-empty muted">{t("changes.binary")}</p>;
		case "large":
			return (
				<p className="chg-empty muted">
					{t("changes.large", { added: String(diff.additions), removed: String(diff.deletions) })}
				</p>
			);
		case "conflicted":
			return <p className="chg-empty muted">{t("changes.conflictedFile")}</p>;
		case "unavailable":
			return <p className="chg-empty muted">{t("changes.historyUnavailable")}</p>;
		case "none":
			return <p className="chg-empty muted">{t("changes.noLongerChanged")}</p>;
		case "text":
			break;
	}

	const lines = diff.hunks.flatMap((hunk) => hunk.lines);
	const anchored = (comment: { side: "old" | "new"; end: number }) =>
		lines.some((line) => anchorOf(line)?.side === comment.side && anchorOf(line)?.number === comment.end);
	const elsewhere = comments.filter((comment) => !anchored(comment));
	const pick = (line: HunkLine, extend: boolean) => {
		const anchor = anchorOf(line);
		if (!anchor) return;
		if (extend && draft && draft.side === anchor.side) {
			setDraft({
				...draft,
				start: Math.min(draft.start, anchor.number),
				end: Math.max(draft.end, anchor.number),
			});
			return;
		}
		setDraft({ side: anchor.side, start: anchor.number, end: anchor.number, text: draft?.text ?? "" });
	};
	const add = () => {
		if (!draft || draft.text.trim() === "") return;
		const code = lines
			.filter((line) => {
				const anchor = anchorOf(line);
				return anchor?.side === draft.side && anchor.number >= draft.start && anchor.number <= draft.end;
			})
			.slice(0, MAX_QUOTED_LINES)
			.map((line) => line.text.slice(0, MAX_QUOTED_LENGTH));
		request("session.addComment", {
			sessionId,
			comment: {
				path: file.path,
				side: draft.side,
				start: draft.start,
				end: draft.end,
				text: draft.text.trim(),
				code,
			},
		})
			.then(() => setDraft(null))
			.catch(host.report);
	};

	return (
		<div className="chg-code">
			{file.staged === "partly" && inWorkingTree(scope) && scope.kind !== "unstaged" && scope.kind !== "staged" && (
				<p className="note xs chg-partly">{t("changes.partly")}</p>
			)}
			{diff.hunks.map((hunk) => (
				<Fragment key={hunk.id}>
					<div className="chg-hunk">
						<span className="mono grow ell">{hunk.header}</span>
						{actions.map((action) => (
							<button
								key={action}
								type="button"
								className="btn ghost sm"
								disabled={busy}
								onClick={() => onHunk(action, hunk)}
							>
								{t(ACTION_LABELS[action])}
							</button>
						))}
					</div>
					{hunk.lines.map((line) => {
						const anchor = anchorOf(line);
						const selected =
							draft !== null &&
							anchor?.side === draft.side &&
							anchor.number >= draft.start &&
							anchor.number <= draft.end;
						const here = (comment: { side: "old" | "new"; end: number }) =>
							anchor?.side === comment.side && anchor.number === comment.end;
						return (
							<Fragment key={`${line.old}:${line.new}`}>
								<div className={`dl ${line.kind}${selected ? " hl" : ""}`}>
									<button
										type="button"
										className="n"
										aria-label={t("review.commentOn", { line: String(anchor?.number ?? "") })}
										onClick={(event) => pick(line, event.shiftKey)}
									>
										{anchor?.number}
									</button>
									<span className={line.kind === "add" ? "ok" : line.kind === "del" ? "err" : undefined}>
										{line.kind === "add" ? "+" : line.kind === "del" ? "−" : " "}
									</span>
									<span>{line.text}</span>
								</div>
								{comments.filter(here).map((comment) => (
									<SavedComment key={comment.id} sessionId={sessionId} comment={comment} host={host} />
								))}
								{draft && here(draft) && (
									<CommentDraft
										draft={draft}
										onText={(text) => setDraft({ ...draft, text })}
										onCancel={() => setDraft(null)}
										onAdd={add}
									/>
								)}
							</Fragment>
						);
					})}
				</Fragment>
			))}
			{diff.hidden > 0 && (
				<div className="dl gap">
					<span className="n">⋯</span>
					<span />
					<span>{t("approval.moreLines", { count: String(diff.hidden) })}</span>
				</div>
			)}
			{elsewhere.length > 0 && (
				<div className="chg-elsewhere">
					<span className="xs faint">{t("review.elsewhere")}</span>
					{elsewhere.map((comment) => (
						<SavedComment key={comment.id} sessionId={sessionId} comment={comment} host={host} />
					))}
				</div>
			)}
		</div>
	);
}

function SavedComment({ sessionId, comment, host }: { sessionId: string; comment: ReviewComment; host: PanelHost }) {
	const t = useT();
	return (
		<div className="cmt">
			<div className="row xs">
				<span className="b">{t("review.you")}</span>
				<span className="faint">{linesText(comment, t)}</span>
				<span className="sp" />
				{comment.sent && <span className="badge b-acc">{t("review.sent")}</span>}
				<button
					type="button"
					className="btn ghost sm icon"
					aria-label={t("review.remove")}
					onClick={() => request("session.removeComment", { sessionId, commentId: comment.id }).catch(host.report)}
				>
					×
				</button>
			</div>
			<span className="pre-line">{comment.text}</span>
		</div>
	);
}

function CommentDraft({
	draft,
	onText,
	onCancel,
	onAdd,
}: {
	draft: Draft;
	onText: (text: string) => void;
	onCancel: () => void;
	onAdd: () => void;
}) {
	const t = useT();
	const label =
		draft.start === draft.end
			? t("review.draftLine", { line: String(draft.end) })
			: t("review.draftLines", { start: String(draft.start), end: String(draft.end) });
	return (
		<div className="cmt">
			<label className="col g4">
				<span className="xs b">{label}</span>
				<textarea
					className="input area"
					rows={2}
					// biome-ignore lint/a11y/noAutofocus: the comment box opens where the user clicked, to type into
					autoFocus
					value={draft.text}
					maxLength={10_000}
					placeholder={t("review.placeholder")}
					onChange={(event) => onText(event.target.value)}
					onKeyDown={(event) => {
						if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) onAdd();
						if (event.key === "Escape") {
							event.stopPropagation();
							onCancel();
						}
					}}
				/>
			</label>
			<div className="row">
				<span className="xs faint grow">{t("review.rangeHint")}</span>
				<button type="button" className="btn ghost sm" onClick={onCancel}>
					{t("common.cancel")}
				</button>
				<button type="button" className="btn sm primary" disabled={draft.text.trim() === ""} onClick={onAdd}>
					{t("review.add")}
				</button>
			</div>
		</div>
	);
}

// The line number a comment on this line uses: the old file's for a removed line, the new file's otherwise.
function anchorOf(line: HunkLine): { side: "old" | "new"; number: number } | null {
	if (line.kind === "del") return line.old === null ? null : { side: "old", number: line.old };
	return line.new === null ? null : { side: "new", number: line.new };
}

function linesText(comment: ReviewComment, t: (key: StringKey, values?: Record<string, string>) => string): string {
	return comment.start === comment.end
		? t("review.line", { line: String(comment.end) })
		: t("review.lines", { start: String(comment.start), end: String(comment.end) });
}

// The hunk actions a scope allows on a file: a partly staged file's hunks act only under Unstaged and Staged.
function hunkActions(scope: ChangeScope, file: ChangedFile): HunkAction[] {
	if (!inWorkingTree(scope) || file.status === "conflicted") return [];
	if (scope.kind === "unstaged") return ["stage", "revert"];
	if (scope.kind === "staged") return ["unstage"];
	if (file.staged === "none") return ["stage", "revert"];
	if (file.staged === "all") return ["unstage", "revert"];
	return [];
}
