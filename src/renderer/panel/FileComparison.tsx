// A read-only comparison in the same file tab that edits the working copy. Git actions operate on the
// repository path; historical turn snapshots only offer review comments.
import { ArrowLeft, ChevronDown, FilePenLine, List } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { type DiffComment, type DiffHunk, inWorkingTree } from "../../shared/changes.ts";
import type { FileComparison as Comparison, ComparisonView } from "../../shared/files.ts";
import { RevertDialog, type RevertTarget } from "../dialogs/RevertDialog.tsx";
import { useT } from "../i18n.tsx";
import { request } from "../request.ts";
import { Menu } from "../ui/Menu.tsx";
import type { PopoverAnchor } from "../ui/Popover.tsx";
import { ChangesDiff, type HunkAction } from "./ChangesDiff.tsx";
import { openChanges } from "./changes-view.ts";
import { scopeName } from "./git-text.ts";
import type { PaneProps } from "./Panel.tsx";

const ICON = { size: 14, strokeWidth: 1.7, "aria-hidden": true } as const;
const READ_ONLY_SCOPE = { kind: "branch" } as const;

type Load = { kind: "loading" } | { kind: "ready"; view: ComparisonView } | { kind: "failed"; message: string };

export function FileComparison({
	sessionId,
	snapshot,
	workspace,
	host,
	path,
	comparison,
	version,
	onEdit,
}: PaneProps & {
	path: string;
	comparison: Comparison;
	version: number;
	onEdit: () => void;
}) {
	const t = useT();
	const { source, path: compared } = comparison;
	const [load, setLoad] = useState<Load>({ kind: "loading" });
	const [reload, setReload] = useState(0);
	const [busy, setBusy] = useState(false);
	const [menu, setMenu] = useState<PopoverAnchor | null>(null);
	const [revert, setRevert] = useState<{ target: RevertTarget; run: () => Promise<unknown> } | null>(null);
	const historical = source.kind !== "git";
	const scope = source.kind === "git" ? source.scope : READ_ONLY_SCOPE;
	const turn =
		source.kind === "turn"
			? snapshot.items.find((item) => item.kind === "turn_files" && item.turnId === source.turnId)
			: undefined;
	const turnFiles = turn?.kind === "turn_files" ? turn.files : [];
	const unsent = snapshot.comments.some((comment) => !comment.sent);

	const update = useCallback(() => setReload((value) => value + 1), []);
	useEffect(() => {
		if (historical) return;
		window.addEventListener("focus", update);
		return () => window.removeEventListener("focus", update);
	}, [historical, update]);

	// biome-ignore lint/correctness/useExhaustiveDependencies: version and reload invalidate a comparison
	useEffect(() => {
		let live = true;
		request("files.comparison", { sessionId, path }).then(
			(view) => {
				if (live) setLoad({ kind: "ready", view });
			},
			(error: unknown) => {
				if (live) setLoad({ kind: "failed", message: error instanceof Error ? error.message : String(error) });
			},
		);
		return () => {
			live = false;
		};
	}, [sessionId, path, reload, version]);

	const view = load.kind === "ready" ? load.view : null;
	const firstLine = view?.diff.kind === "text" ? firstChangedLine(view.diff.hunks) : null;
	const working = !historical && inWorkingTree(scope);
	const act = (run: () => Promise<unknown>) => {
		setBusy(true);
		run()
			.catch(host.report)
			.finally(() => {
				setBusy(false);
				update();
			});
	};
	const hunkAction = (action: HunkAction, hunk: DiffHunk) => {
		const params = { sessionId, path: compared, hunk: hunk.id };
		if (action === "stage") act(() => request("git.stage", params));
		else if (action === "unstage") act(() => request("git.unstage", params));
		else
			setRevert({
				target: { kind: "hunk", path: compared },
				run: () => request("git.revert", { ...params, scope }),
			});
	};
	const basis =
		source.kind === "turn"
			? t("changes.thisTurn")
			: source.kind === "session"
				? t("changes.sessionEdits")
				: scopeName(scope, view?.defaultBranch ?? null, t);

	return (
		<section className="fview" aria-label={t("changes.comparison")}>
			<div className="chg-file fview-head">
				<span className="mono b sm grow ell" title={compared}>
					{compared}
				</span>
				{comparison.canOpenCurrent && !(working && view?.file.status === "deleted") && (
					<button type="button" className="btn sm" onClick={onEdit}>
						<FilePenLine {...ICON} />
						{t("changes.currentFile")}
					</button>
				)}
				{source.kind === "git" && !workspace?.remote && view && view.file.status !== "deleted" && (
					<button
						type="button"
						className="btn ghost sm"
						onClick={() =>
							request("files.openInEditor", {
								sessionId,
								path: compared,
								line: firstLine,
								root: "repository",
							}).catch(host.report)
						}
					>
						{t("files.openInEditor")}
					</button>
				)}
			</div>
			<div className="chg-bar compare-bar">
				{turnFiles.length > 1 ? (
					<button
						type="button"
						className="chip accent"
						aria-haspopup="menu"
						onClick={(event) => setMenu({ kind: "below", rect: event.currentTarget.getBoundingClientRect() })}
					>
						{basis} · {turnFiles.findIndex((file) => file.path === compared) + 1}/{turnFiles.length}
						<ChevronDown {...ICON} />
					</button>
				) : (
					<span className="badge b-acc">{basis}</span>
				)}
				<span className="badge">{t("files.readOnly")}</span>
				<span className="sp" />
				{working &&
					scope.kind !== "staged" &&
					view &&
					view.diff.kind !== "none" &&
					view.file.status !== "conflicted" && (
						<button
							type="button"
							className="btn ghost sm"
							disabled={busy}
							onClick={() =>
								setRevert({
									target: { kind: "file", path: compared, untracked: view.file.status === "untracked" },
									run: () => request("git.revert", { sessionId, scope, path: compared, hunk: null }),
								})
							}
						>
							{t("changes.revertFile")}
						</button>
					)}
				<button
					type="button"
					className="btn ghost sm"
					title={t("changes.files")}
					aria-label={t("changes.files")}
					onClick={() =>
						openChanges(
							sessionId,
							source.kind === "git"
								? { scope }
								: source.kind === "turn"
									? { scope: { kind: "last-turn" }, turnId: source.turnId }
									: {},
						).catch(host.report)
					}
				>
					{historical ? <List {...ICON} /> : <ArrowLeft {...ICON} />}
					<span className="fview-label">{t("changes.files")}</span>
				</button>
			</div>
			<div className="compare-body">
				{load.kind === "loading" && <p className="chg-empty muted">{t("changes.loadingComparison")}</p>}
				{load.kind === "failed" && (
					<div className="chg-state">
						<p className="sm">{load.message}</p>
						<button type="button" className="btn sm" onClick={update}>
							{t("files.reloadFile")}
						</button>
					</div>
				)}
				{view && (
					<ChangesDiff
						sessionId={sessionId}
						scope={scope}
						file={view.file}
						diff={view.diff}
						comments={snapshot.comments.filter(
							(comment): comment is DiffComment => comment.kind === "diff" && comment.path === view.file.path,
						)}
						busy={busy}
						host={host}
						onHunk={hunkAction}
					/>
				)}
			</div>
			{(unsent || !historical) && (
				<div className="chg-foot">
					<span className="sp" />
					<button
						type="button"
						className="btn sm"
						disabled={!unsent}
						onClick={() => request("session.sendComments", { sessionId }).catch(host.report)}
					>
						{t("review.send")}
					</button>
				</div>
			)}
			{menu && (
				<Menu
					anchor={menu}
					label={t("changes.files")}
					onClose={() => setMenu(null)}
					entries={turnFiles.map((file) => ({
						kind: "item",
						label: file.path,
						selected: file.path === compared,
						onSelect: () =>
							request("files.openComparison", { sessionId, path: file.path, source }).catch(host.report),
					}))}
				/>
			)}
			{revert && (
				<RevertDialog target={revert.target} onClose={() => setRevert(null)} onRevert={() => act(revert.run)} />
			)}
		</section>
	);
}

function firstChangedLine(hunks: DiffHunk[]): number | null {
	const first = hunks.flatMap((hunk) => hunk.lines).find((line) => line.kind !== "ctx");
	return first?.new ?? first?.old ?? null;
}
