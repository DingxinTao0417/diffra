// Merge a pull request whose checks passed, through gh: squash, a merge commit, or a rebase.
import { useState } from "react";
import { MERGE_METHODS, type MergeMethod, type PullRequest } from "../../shared/changes.ts";
import type { StringKey } from "../../shared/strings.ts";
import { useT } from "../i18n.tsx";
import { failureOutput, failureText } from "../panel/git-text.ts";
import { request } from "../request.ts";
import { Dialog } from "../ui/Dialog.tsx";

const METHODS: Record<MergeMethod, StringKey> = {
	squash: "merge.squash",
	merge: "merge.merge",
	rebase: "merge.rebase",
};

export function MergeDialog({
	sessionId,
	pullRequest,
	onClose,
	onMerged,
}: {
	sessionId: string;
	pullRequest: PullRequest;
	onClose: () => void;
	onMerged: () => void;
}) {
	const t = useT();
	const [method, setMethod] = useState<MergeMethod>("squash");
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);

	const merge = () => {
		setBusy(true);
		setError(null);
		request("git.mergePullRequest", { sessionId, number: pullRequest.number, method })
			.then((outcome) => {
				if (outcome.kind === "done") {
					onMerged();
					return;
				}
				const { title } = failureText("merge", outcome.failure, t);
				setError([title, failureOutput(outcome.failure)].filter(Boolean).join("\n"));
			})
			.catch((failure: unknown) => setError(failure instanceof Error ? failure.message : String(failure)))
			.finally(() => setBusy(false));
	};

	return (
		<Dialog
			title={t("merge.title", { number: String(pullRequest.number) })}
			subtitle={<p className="xs muted ell">{pullRequest.title}</p>}
			onClose={onClose}
			footer={
				<>
					<button type="button" className="btn ghost" onClick={onClose}>
						{t("common.cancel")}
					</button>
					<button type="button" className="btn primary" disabled={busy} onClick={merge}>
						{t("merge.confirm")}
					</button>
				</>
			}
		>
			<fieldset className="seg" aria-label={t("merge.method")}>
				{MERGE_METHODS.map((option) => (
					<button key={option} type="button" aria-pressed={method === option} onClick={() => setMethod(option)}>
						{t(METHODS[option])}
					</button>
				))}
			</fieldset>
			{error && <p className="dlg-error pre-line">{error}</p>}
		</Dialog>
	);
}
