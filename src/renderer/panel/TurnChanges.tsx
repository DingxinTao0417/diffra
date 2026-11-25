// The Changes pane in a folder without a git repository: one file's diff, from Diffra's own record of the session's
// edits (main/turn-diff.ts). The file is the one the overview card or a turn's card opened. Staging, committing and
// reverting need a repository; a turn is undone from its card in the conversation.
import { useEffect, useState } from "react";
import type { ChangedFile, ChangeScope, FileDiff } from "../../shared/changes.ts";
import type { SessionSnapshot } from "../../shared/session.ts";
import { useT } from "../i18n.tsx";
import { request } from "../request.ts";
import { ChangesDiff } from "./ChangesDiff.tsx";
import type { PanelHost } from "./Panel.tsx";

export function TurnChanges({
	sessionId,
	snapshot,
	host,
	files,
	scope,
	selected,
	version,
}: {
	sessionId: string;
	snapshot: SessionSnapshot;
	host: PanelHost;
	files: ChangedFile[];
	scope: ChangeScope;
	selected: string | null;
	version: number;
}) {
	const t = useT();
	const [shown, setShown] = useState<{ key: string; diff: FileDiff } | null>(null);
	const file = files.find((candidate) => candidate.path === selected) ?? files[0];
	const path = file?.path ?? null;
	const key = `${JSON.stringify(scope)}:${path}`;
	const diff = shown?.key === key ? shown.diff : null;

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

	if (!file) return <p className="chg-empty muted">{t("changes.turnsEmpty")}</p>;
	return (
		<div className="chg">
			<div className="chg-body">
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
			</div>
		</div>
	);
}
