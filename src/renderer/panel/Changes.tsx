// The changed-file list and repository actions. The file tab owns the comparison, so this list does not
// fetch or display a diff. A turn's snapshot scope is read-only; working-tree scopes can stage and revert.
import { useCallback, useEffect, useState } from "react";
import {
	type ChangedFile,
	type ChangeScope,
	type ChangesRead,
	type CommitSummary,
	inWorkingTree,
	type RepoSummary,
} from "../../shared/changes.ts";
import type { ComparisonSource } from "../../shared/files.ts";
import type { StringKey } from "../../shared/strings.ts";
import { CommitDialog } from "../dialogs/CommitDialog.tsx";
import { GitIdentityDialog } from "../dialogs/GitIdentityDialog.tsx";
import { GitRemoteDialog } from "../dialogs/GitRemoteDialog.tsx";
import { RevertDialog, type RevertTarget } from "../dialogs/RevertDialog.tsx";
import { useT } from "../i18n.tsx";
import { request } from "../request.ts";
import { ago, useNow } from "../time.ts";
import { Menu, type MenuEntry } from "../ui/Menu.tsx";
import type { PopoverAnchor } from "../ui/Popover.tsx";
import { type ChangesNote, updateChangesView, useChangesView } from "./changes-view.ts";
import { failureOutput, failureText, scopeName, statusBadge } from "./git-text.ts";
import type { PaneProps } from "./Panel.tsx";
import { PullRequestCard, refreshPullRequest } from "./PullRequestCard.tsx";

/** The dialog the pane shows over the window. */
type Overlay =
	| { kind: "none" }
	| { kind: "revert"; target: RevertTarget; revert: () => Promise<unknown> }
	| { kind: "commit"; repo: RepoSummary }
	| { kind: "identity" }
	| { kind: "remote" };

type Translate = (key: StringKey, values?: Record<string, string>) => string;
type FailedNote = Extract<ChangesNote, { kind: "failed" }>;
type DoneNote = Exclude<ChangesNote, { kind: "failed" }>;

export function ChangesPane({ sessionId, snapshot, workspace, host }: PaneProps) {
	const t = useT();
	const view = useChangesView(sessionId);
	const { scope } = view;
	const [loaded, setLoaded] = useState<{ scope: ChangeScope; value: ChangesRead } | null>(null);
	const read = loaded?.value ?? null;
	// Keep the scope control mounted during a switch, but never offer actions on rows from the previous scope.
	const rowsCurrent = loaded?.scope === scope;
	const turn = snapshot.items.findLast(
		(item) => item.kind === "turn_files" && (view.turnId === null ? !item.undone : item.turnId === view.turnId),
	);
	const turnId = scope.kind === "last-turn" && turn?.kind === "turn_files" ? turn.turnId : null;
	// Bumped to read the repository again: after an action, when the window gains focus.
	const [version, setVersion] = useState(0);
	const [busy, setBusy] = useState(false);
	const [overlay, setOverlay] = useState<Overlay>({ kind: "none" });
	const reload = useCallback(() => setVersion((value) => value + 1), []);
	// The pane reads again when Diffra edits a file, a turn ends or is undone, and the run ends.
	const edits = snapshot.items.filter(
		(item) =>
			(item.kind === "tool" &&
				item.status === "done" &&
				(item.step.kind === "edit" || item.step.kind === "write")) ||
			item.kind === "turn_files",
	);
	const changeKey = `${edits.length}:${edits.filter((item) => item.kind === "turn_files" && item.undone).length}:${snapshot.running}`;

	useEffect(() => {
		window.addEventListener("focus", reload);
		return () => window.removeEventListener("focus", reload);
	}, [reload]);

	// biome-ignore lint/correctness/useExhaustiveDependencies: version and changeKey say when to read again
	useEffect(() => {
		let current = true;
		request("git.read", { sessionId, scope })
			.then((found) => {
				if (!current) return;
				setLoaded({ scope, value: found });
				updateChangesView(sessionId, (old) => ({
					...old,
					count:
						found.kind === "repo"
							? found.files.length + found.more
							: found.kind === "turns"
								? found.files.length
								: null,
				}));
			})
			.catch(host.report);
		return () => {
			current = false;
		};
	}, [sessionId, scope, version, changeKey, host]);

	const source: ComparisonSource = turnId
		? { kind: "turn", turnId }
		: read?.kind === "turns"
			? { kind: "session" }
			: { kind: "git", scope };
	const turnRows =
		scope.kind === "last-turn" && turn?.kind === "turn_files"
			? turn.files.map((file): ChangedFile => ({ ...file, status: file.kind, staged: null, binary: false }))
			: null;
	const files = turnRows ?? (rowsCurrent && (read?.kind === "repo" || read?.kind === "turns") ? read.files : []);
	const compare = (file: ChangedFile) =>
		request("files.openComparison", { sessionId, path: file.path, source }).catch(host.report);

	// The overview card's "Commit or push…" asks for the commit dialog.
	useEffect(() => {
		if (!view.commitAsked || read?.kind !== "repo") return;
		updateChangesView(sessionId, (old) => ({ ...old, commitAsked: false }));
		setOverlay({ kind: "commit", repo: read.repo });
	}, [view.commitAsked, read, sessionId]);

	const act = (work: () => Promise<unknown>) => {
		setBusy(true);
		work()
			.catch(host.report)
			.finally(() => {
				setBusy(false);
				reload();
			});
	};
	const setScope = (next: ChangeScope) =>
		updateChangesView(sessionId, (old) => ({ ...old, scope: next, turnId: null }));
	const setNotes = (notes: ChangesNote[]) => updateChangesView(sessionId, (old) => ({ ...old, notes }));

	if (!read) return <p className="chg-empty muted">{t("changes.loading")}</p>;
	if (read.kind === "no-git") {
		return (
			<div className="chg-state">
				<p className="b">{t("git.noGit")}</p>
				<p className="muted sm">{t("git.noGitDetail")}</p>
				<a className="btn sm" href="https://git-scm.com/downloads" target="_blank" rel="noreferrer">
					{t("git.getGit")}
				</a>
			</div>
		);
	}
	if (read.kind === "not-repo") {
		return (
			<div className="chg-state">
				<p className="b">{t("git.notRepo")}</p>
				<p className="muted sm">{t("git.notRepoDetail")}</p>
				<button type="button" className="btn sm" onClick={() => act(() => request("git.init", { sessionId }))}>
					{t("git.init")}
				</button>
			</div>
		);
	}
	if (read.kind === "turns") {
		return (
			<div className="chg">
				<div className="chg-bar">
					<span className="badge b-acc">{t(turnId ? "changes.thisTurn" : "changes.sessionEdits")}</span>
				</div>
				<div className="chg-files">
					<ul className="chg-list" aria-label={t("changes.files")}>
						{files.map((file) => (
							<FileRow key={file.path} file={file} onPick={() => compare(file)} />
						))}
					</ul>
					{files.length === 0 && <p className="sm muted chg-hint">{t("changes.turnsEmpty")}</p>}
				</div>
				<div className="chg-foot">
					<span className="sp" />
					<button
						type="button"
						className="btn sm"
						disabled={snapshot.comments.every((comment) => comment.sent)}
						onClick={() => request("session.sendComments", { sessionId }).catch(host.report)}
					>
						{t("review.send")}
					</button>
				</div>
			</div>
		);
	}

	const { repo } = read;
	const working = source.kind === "git" && inWorkingTree(scope);
	const added = files.reduce((sum, changed) => sum + changed.additions, 0);
	const removed = files.reduce((sum, changed) => sum + changed.deletions, 0);
	const unsent = snapshot.comments.filter((comment) => !comment.sent).length;
	const fileCount = files.length + read.more;
	const revert = (target: RevertTarget, work: () => Promise<unknown>) =>
		setOverlay({ kind: "revert", target, revert: work });
	const toggleStaged = (changed: ChangedFile) => {
		const params = { sessionId, path: changed.path, hunk: null };
		act(() => request(changed.staged === "all" ? "git.unstage" : "git.stage", params));
	};
	const footer = [
		unsent > 0 && (unsent === 1 ? t("review.unsentOne") : t("review.unsent", { count: String(unsent) })),
		repo.counts.staged > 0 &&
			(repo.counts.staged === 1
				? t("changes.stagedOne")
				: t("changes.stagedCount", { count: String(repo.counts.staged) })),
	].filter(Boolean);
	const canCommit = repo.counts.conflicted === 0 && repo.counts.staged + repo.counts.unstaged > 0;
	// What went well shows as one note; each failure as its own, with what to do about it.
	const done = view.notes.filter((note): note is DoneNote => note.kind !== "failed");
	const failures = view.notes.filter((note): note is FailedNote => note.kind === "failed");
	// Commits the remote does not have yet: all of them before the first push.
	const canPush = repo.branch !== null && repo.head !== null && repo.pushTo !== null && repo.ahead !== 0;
	const push = () =>
		act(async () => {
			const pushed = await request("git.push", { sessionId });
			setNotes([
				pushed.kind === "done"
					? { kind: "pushed", to: pushed.value.pushedTo }
					: { kind: "failed", step: "push", failure: pushed.failure },
			]);
			refreshPullRequest(sessionId);
		});

	return (
		<div className="chg">
			<div className="chg-bar">
				<ScopeChip
					sessionId={sessionId}
					scope={scope}
					repo={repo}
					onScope={setScope}
					host={host}
					explicitTurn={view.turnId !== null}
				/>
				{fileCount > 0 && (
					<span className="xs muted">
						{fileCount === 1 ? t("changes.oneFile") : t("changes.fileCount", { count: String(fileCount) })} ·{" "}
						<span className="ok">+{added}</span> <span className="err">−{removed}</span>
					</span>
				)}
				<span className="sp" />
				{working && scope.kind !== "staged" && files.length > 0 && (
					<>
						<button
							type="button"
							className="btn sm"
							disabled={busy || files.every((changed) => changed.staged === "all")}
							onClick={() => act(() => request("git.stageAll", { sessionId, scope }))}
						>
							{t("changes.stageAll")}
						</button>
						<button
							type="button"
							className="btn sm ghost danger"
							disabled={busy}
							onClick={() =>
								revert({ kind: "all", count: fileCount }, () => request("git.revertAll", { sessionId, scope }))
							}
						>
							{t("changes.revertAll")}
						</button>
					</>
				)}
				{scope.kind === "staged" && files.length > 0 && (
					<button
						type="button"
						className="btn sm"
						disabled={busy}
						onClick={() => act(() => request("git.unstageAll", { sessionId }))}
					>
						{t("changes.unstageAll")}
					</button>
				)}
			</div>
			<div className="chg-top">
				{/* Pull requests go through gh on this machine; a remote session's branch has none here (v2). */}
				{!workspace?.remote && <PullRequestCard sessionId={sessionId} running={snapshot.running} host={host} />}
				{(repo.operation || repo.counts.conflicted > 0) && (
					<p className="note warn sm">
						{repo.operation && t(OPERATIONS[repo.operation])}{" "}
						{repo.counts.conflicted > 0 && t("git.conflicts", { count: String(repo.counts.conflicted) })}{" "}
						<span className="xs">{t("git.conflictsDetail")}</span>
					</p>
				)}
			</div>
			<div className="chg-files">
				<ul className="chg-list" aria-label={t("changes.files")}>
					{files.map((changed) => (
						<FileRow
							key={changed.path}
							file={changed}
							busy={busy}
							onPick={() => compare(changed)}
							onStaged={working ? () => toggleStaged(changed) : undefined}
						/>
					))}
				</ul>
				{!rowsCurrent && !turnRows && <p className="sm muted chg-hint">{t("changes.loading")}</p>}
				{rowsCurrent && read.more > 0 && (
					<p className="xs faint chg-hint">{t("changes.more", { count: String(read.more) })}</p>
				)}
				{(rowsCurrent || turnRows) && files.length === 0 && (
					<p className="sm muted chg-hint">
						{emptyText(
							scope,
							repo,
							snapshot.items.some((item) => item.kind === "turn_files" && !item.undone),
							t,
						)}
					</p>
				)}
				{files.length > 0 && (
					<p className="xs faint chg-hint">{t(working ? "changes.hint" : "changes.hintCommitted")}</p>
				)}
			</div>
			{view.notes.length > 0 && (
				<div className="chg-notes">
					{done.length > 0 && (
						<output className="note info row chg-done">
							<span className="ok" aria-hidden="true">
								✓
							</span>
							<span className="col grow">
								{done.map((note) => (
									<span key={note.kind} className="ell">
										{doneText(note, t)}
									</span>
								))}
							</span>
							<button
								type="button"
								className="btn ghost sm icon"
								aria-label={t("common.dismiss")}
								onClick={() => setNotes(failures)}
							>
								×
							</button>
						</output>
					)}
					{failures.map((note) => (
						<FailureNote
							key={note.step}
							sessionId={sessionId}
							note={note}
							host={host}
							onIdentity={() => setOverlay({ kind: "identity" })}
							onRemote={() => setOverlay({ kind: "remote" })}
							onDismiss={() => setNotes(view.notes.filter((other) => other !== note))}
						/>
					))}
				</div>
			)}
			<div className="chg-foot">
				<span className="xs muted grow">{footer.join(" · ")}</span>
				<button
					type="button"
					className="btn sm"
					disabled={unsent === 0}
					onClick={() => request("session.sendComments", { sessionId }).catch(host.report)}
				>
					{t("review.send")}
				</button>
				{canPush && (
					<button type="button" className="btn sm" disabled={busy} onClick={push}>
						{repo.ahead === null
							? t("changes.push")
							: repo.ahead === 1
								? t("changes.pushOne")
								: t("changes.pushCount", { count: String(repo.ahead) })}
					</button>
				)}
				<button
					type="button"
					className="btn sm primary"
					disabled={!canCommit}
					onClick={() => setOverlay({ kind: "commit", repo })}
				>
					{t("changes.commitButton")}
				</button>
			</div>
			<OverlayView
				overlay={overlay}
				sessionId={sessionId}
				close={() => setOverlay({ kind: "none" })}
				act={act}
				onNotes={(notes) => {
					setOverlay({ kind: "none" });
					setNotes(notes);
					reload();
				}}
				onRemoteAdded={() => {
					setOverlay({ kind: "none" });
					push();
				}}
			/>
		</div>
	);
}

const OPERATIONS: Record<NonNullable<RepoSummary["operation"]>, StringKey> = {
	merge: "git.merging",
	rebase: "git.rebasing",
	"cherry-pick": "git.cherryPicking",
	revert: "git.reverting",
};

function OverlayView({
	overlay,
	sessionId,
	close,
	act,
	onNotes,
	onRemoteAdded,
}: {
	overlay: Overlay;
	sessionId: string;
	close: () => void;
	act: (work: () => Promise<unknown>) => void;
	onNotes: (notes: ChangesNote[]) => void;
	/** A remote was added after a push found none: the push goes again. */
	onRemoteAdded: () => void;
}) {
	switch (overlay.kind) {
		case "none":
			return null;
		case "revert":
			return <RevertDialog target={overlay.target} onClose={close} onRevert={() => act(overlay.revert)} />;
		case "commit":
			return <CommitDialog sessionId={sessionId} repo={overlay.repo} onClose={close} onDone={onNotes} />;
		case "identity":
			return <GitIdentityDialog sessionId={sessionId} onClose={close} onSaved={() => onNotes([])} />;
		case "remote":
			return <GitRemoteDialog sessionId={sessionId} onClose={close} onAdded={onRemoteAdded} />;
	}
}

function FileRow({
	file,
	busy,
	onPick,
	onStaged,
}: {
	file: ChangedFile;
	busy?: boolean;
	onPick: () => void;
	onStaged?: () => void;
}) {
	const t = useT();
	const badge = statusBadge(file.status);
	// The list shows the end of a long path; the file's header shows all of it.
	const short = file.path.split("/").slice(-2).join("/");
	return (
		<li className="fi">
			{onStaged && (
				<input
					type="checkbox"
					className="checkbox"
					aria-label={t(file.staged === "all" ? "changes.unstageFile" : "changes.stageFile", { file: file.path })}
					checked={file.staged === "all"}
					ref={(element) => {
						if (element) element.indeterminate = file.staged === "partly";
					}}
					disabled={busy}
					onChange={onStaged}
				/>
			)}
			<button type="button" className="fi-name mono grow ell" title={file.path} onClick={onPick}>
				{short}
			</button>
			<span className={badge.className} title={t(badge.title)}>
				{badge.letter}
			</span>
		</li>
	);
}

function ScopeChip({
	sessionId,
	scope,
	repo,
	onScope,
	host,
	explicitTurn,
}: {
	sessionId: string;
	scope: ChangeScope;
	repo: RepoSummary;
	onScope: (scope: ChangeScope) => void;
	host: PaneProps["host"];
	explicitTurn: boolean;
}) {
	const t = useT();
	const [menu, setMenu] = useState<{ anchor: PopoverAnchor; commits: CommitSummary[] | null } | null>(null);
	const now = useNow(false);
	const { counts } = repo;
	const fileCount = (count: number) =>
		count === 1 ? t("changes.oneFile") : t("changes.fileCount", { count: String(count) });
	const choice = (next: ChangeScope, detail: string | undefined, disabled = false): MenuEntry => ({
		kind: "item",
		label: scopeName(next, repo.defaultBranch, t),
		detail,
		selected: next.kind === scope.kind,
		disabled,
		onSelect: () => onScope(next),
	});
	const scopes: MenuEntry[] = [
		choice({ kind: "last-turn" }, fileCount(counts.lastTurn)),
		choice({ kind: "uncommitted" }, String(counts.uncommitted)),
		choice({ kind: "unstaged" }, String(counts.unstaged)),
		choice({ kind: "staged" }, String(counts.staged)),
		{ kind: "separator" },
		choice({ kind: "branch" }, counts.branch === null ? undefined : fileCount(counts.branch), counts.branch === null),
		{
			kind: "item",
			label: t("changes.oneCommit"),
			detail: scope.kind === "commit" ? scope.sha.slice(0, 7) : (repo.head ?? undefined),
			selected: scope.kind === "commit",
			disabled: repo.head === null,
			// The menu closes as an item is picked; this one opens again with the commits.
			onSelect: () => {
				const anchor = menu?.anchor;
				if (!anchor) return;
				request("git.commits", { sessionId })
					.then((commits) => setMenu({ anchor, commits }))
					.catch(host.report);
			},
		},
	];
	return (
		<>
			<button
				type="button"
				className="chip accent"
				aria-haspopup="menu"
				onClick={(event) =>
					setMenu({ anchor: { kind: "below", rect: event.currentTarget.getBoundingClientRect() }, commits: null })
				}
			>
				{explicitTurn ? t("changes.thisTurn") : scopeName(scope, repo.defaultBranch, t)} ▾
			</button>
			{menu && (
				<Menu
					anchor={menu.anchor}
					label={menu.commits ? t("changes.pickCommit") : t("changes.scope")}
					onClose={() => setMenu(null)}
					entries={
						menu.commits
							? menu.commits.map(
									(commit): MenuEntry => ({
										kind: "item",
										label: `${commit.short} ${commit.subject}`,
										detail: ago(commit.at, now, t),
										selected: scope.kind === "commit" && scope.sha === commit.sha,
										onSelect: () => onScope({ kind: "commit", sha: commit.sha }),
									}),
								)
							: scopes
					}
				/>
			)}
		</>
	);
}

// Why a step failed, with what the board offers to do about it.
function FailureNote({
	sessionId,
	note,
	host,
	onIdentity,
	onRemote,
	onDismiss,
}: {
	sessionId: string;
	note: FailedNote;
	host: PaneProps["host"];
	onIdentity: () => void;
	onRemote: () => void;
	onDismiss: () => void;
}) {
	const t = useT();
	const dismiss = (
		<button type="button" className="btn ghost sm icon" aria-label={t("common.dismiss")} onClick={onDismiss}>
			×
		</button>
	);
	const { failure, step } = note;
	const { title, detail } = failureText(step, failure, t);
	const output = failureOutput(failure);
	const tone =
		failure.kind === "no-gh" || failure.kind === "gh-signed-out"
			? "note"
			: failure.kind === "no-remote" ||
					failure.kind === "conflicts" ||
					failure.kind === "detached" ||
					failure.kind === "nothing-to-commit"
				? "note warn"
				: "note err";
	const fixable = failure.kind === "hook" || failure.kind === "rejected" || failure.kind === "failed";
	return (
		<div className={tone} role="alert">
			<div className="row">
				<span className="grow">
					<span className="b">{title}</span> {detail && <span className="xs">{detail}</span>}
				</span>
				{dismiss}
			</div>
			{output && (failure.kind === "hook" || failure.kind === "failed") && (
				<pre className="pre chg-output">{output}</pre>
			)}
			<div className="row wrap chg-note-actions">
				{failure.kind === "identity" && (
					<button type="button" className="btn sm" onClick={onIdentity}>
						{t("git.setIdentity")}
					</button>
				)}
				{failure.kind === "no-remote" && (
					<button type="button" className="btn sm" onClick={onRemote}>
						{t("git.addRemote")}
					</button>
				)}
				{failure.kind === "no-gh" && (
					<a className="btn sm" href="https://cli.github.com" target="_blank" rel="noreferrer">
						{t("git.getGh")}
					</a>
				)}
				{failure.kind === "gh-signed-out" && (
					<button
						type="button"
						className="btn sm"
						onClick={() => request("terminal.signInGh", { sessionId }).catch(host.report)}
					>
						{t("git.openGhLogin")}
					</button>
				)}
				{fixable && output && (
					<button
						type="button"
						className="btn sm"
						onClick={() =>
							request("session.followUp", {
								sessionId,
								text: t("git.fixMessage", { title, output }),
								images: [],
							}).catch(host.report)
						}
					>
						{t("pr.fix")}
					</button>
				)}
				{output && (
					<button
						type="button"
						className="btn ghost sm"
						onClick={() => request("app.copy", { text: output }).catch(host.report)}
					>
						{t(note.step === "pull-request" || note.step === "merge" ? "git.copyGhError" : "git.copyError")}
					</button>
				)}
			</div>
		</div>
	);
}

function doneText(note: DoneNote, t: Translate): string {
	switch (note.kind) {
		case "committed":
			return t("git.committed", { commit: note.commit.short, subject: note.commit.subject });
		case "pushed":
			return t("git.pushed", { to: note.to });
		case "pull-request":
			return t("git.pullRequestOpened", { number: String(note.number) });
	}
}

// What an empty scope says: why it has no files.
function emptyText(scope: ChangeScope, repo: RepoSummary, turnChanged: boolean, t: Translate): string {
	switch (scope.kind) {
		case "last-turn":
			return t(turnChanged ? "changes.emptyLastTurn" : "changes.noTurnYet");
		case "uncommitted":
			return t("changes.emptyUncommitted");
		case "unstaged":
			return t("changes.emptyUnstaged");
		case "staged":
			return t("changes.emptyStaged");
		case "branch":
			if (repo.defaultBranch === null) return t("changes.noDefaultBranch");
			if (repo.branch === repo.defaultBranch) return t("changes.onDefault", { branch: repo.defaultBranch });
			return t("changes.emptyBranch", { branch: repo.defaultBranch });
		case "commit":
			return t("changes.emptyCommit");
	}
}
