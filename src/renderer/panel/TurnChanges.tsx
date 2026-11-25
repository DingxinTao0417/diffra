// The Changes pane in a folder without a git repository: the files the session's turns changed (the last turn, or
// all of them), each with its diff, from Diffra's own record of the edits (main/turn-diff.ts). Staging, committing
// and reverting need a repository; a turn is undone from its card in the conversation.
import { useEffect, useState } from "react";
import type { ChangedFile, ChangeScope, FileDiff } from "../../shared/changes.ts";
import type { SessionSnapshot } from "../../shared/session.ts";
import { useT } from "../i18n.tsx";
import { request } from "../request.ts";
import { ChangesDiff } from "./ChangesDiff.tsx";
import { statusBadge } from "./git-text.ts";
import type { PanelHost } from "./Panel.tsx";

export function TurnChanges({
	sessionId,
	snapshot,
	host,
	files,
	scope,
	selected,
	version,
	onScope,
	onPick,
	onInit,
}: {
	sessionId: string;
	snapshot: SessionSnapshot;
	host: PanelHost;
	files: ChangedFile[];
	scope: ChangeScope;
	selected: string | null;
	version: number;
	onScope: (scope: ChangeScope) => void;
	onPick: (path: string) => void;
	onInit: () => void;
}) {
	const t = useT();
	const last = scope.kind === "last-turn";
	const [shown, setShown] = useState<{ key: string; diff: FileDiff } | null>(null);
	const file = files.find((candidate) => candidate.path === selected) ?? files[0];
	const path = file?.path ?? null;
	const key = `${last}:${path}`;
	const diff = shown?.key === key ? shown.diff : null;
	const added = files.reduce((sum, changed) => sum + changed.additions, 0);
	const removed = files.reduce((sum, changed) => sum + changed.deletions, 0);

	// biome-ignore lint/correctness/useExhaustiveDependencies: a new list may change the picked file's diff
	useEffect(() => {
		if (path === null) return;
		let current = true;
		request("git.turnDiff", { sessionId, scope, path })
			.then((found) => {
				if (current) setShown({ key, diff: found });
			})
			.catch(host.report);
		return () => {
			current = false;
		};
	}, [sessionId, scope, path, key, files, version, host]);

	return (
		<div className="chg">
			<div className="chg-bar">
				<fieldset className="seg" aria-label={t("changes.scope")}>
					<button
						type="button"
						className={last ? "on" : undefined}
						aria-pressed={last}
						onClick={() => onScope({ kind: "last-turn" })}
					>
						{t("changes.lastTurn")}
					</button>
					<button
						type="button"
						className={last ? undefined : "on"}
						aria-pressed={!last}
						onClick={() => onScope({ kind: "uncommitted" })}
					>
						{t("changes.allTurns")}
					</button>
				</fieldset>
				{files.length > 0 && (
					<span className="xs muted">
						{files.length === 1 ? t("changes.oneFile") : t("changes.fileCount", { count: String(files.length) })}{" "}
						· <span className="ok">+{added}</span> <span className="err">−{removed}</span>
					</span>
				)}
			</div>
			<div className="chg-body">
				<div className={file ? "chg-files" : "chg-files only"}>
					<ul className="chg-list" aria-label={t("changes.files")}>
						{files.map((changed) => {
							const badge = statusBadge(changed.status);
							return (
								<li key={changed.path} className={changed.path === file?.path ? "fi on" : "fi"}>
									<button
										type="button"
										className="fi-name mono grow ell"
										title={changed.path}
										aria-current={changed.path === file?.path}
										onClick={() => onPick(changed.path)}
									>
										{changed.path.split("/").slice(-2).join("/")}
									</button>
									<span className={badge.className} title={t(badge.title)}>
										{badge.letter}
									</span>
								</li>
							);
						})}
					</ul>
					{files.length === 0 && <p className="sm muted chg-hint">{t("changes.turnsEmpty")}</p>}
				</div>
				{file && (
					<div className="chg-diff">
						<div className="chg-file">
							<span className="mono b sm grow ell" title={file.path}>
								{file.path}
							</span>
						</div>
						<ChangesDiff
							key={key}
							sessionId={sessionId}
							scope={scope}
							file={file}
							diff={diff}
							comments={snapshot.comments.filter((comment) => comment.path === file.path)}
							busy={false}
							host={host}
							onHunk={() => {}}
						/>
					</div>
				)}
			</div>
			<div className="chg-foot">
				<span className="xs muted grow">{t("changes.turnsNote")}</span>
				<button type="button" className="btn ghost sm" onClick={onInit}>
					{t("git.init")}
				</button>
			</div>
		</div>
	);
}
