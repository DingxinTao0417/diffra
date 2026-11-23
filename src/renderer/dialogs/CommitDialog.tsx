// Commit what is staged: a message, or none and Diffra drafts it from the diff with the fast model; the unstaged
// changes too when asked; and then push, or push and open a pull request. Each step runs after the one before it
// succeeded; what they did, or the step that failed and why, goes back to the Changes pane.
import { useState } from "react";
import type { RepoSummary } from "../../shared/changes.ts";
import type { StringKey } from "../../shared/strings.ts";
import { useT } from "../i18n.tsx";
import type { ChangesNote } from "../panel/changes-view.ts";
import { refreshPullRequest } from "../panel/PullRequestCard.tsx";
import { request } from "../request.ts";
import { Dialog } from "../ui/Dialog.tsx";

type After = "commit" | "push" | "pull-request";
type Step = "draft" | "commit" | "push" | "pull-request";

const AFTER: Array<{ after: After; label: StringKey }> = [
	{ after: "commit", label: "commit.only" },
	{ after: "push", label: "commit.push" },
	{ after: "pull-request", label: "commit.pullRequest" },
];

const STEPS: Record<Step, StringKey> = {
	draft: "commit.drafting",
	commit: "commit.committing",
	push: "commit.pushing",
	"pull-request": "commit.openingPullRequest",
};

export function CommitDialog({
	sessionId,
	repo,
	onClose,
	onDone,
}: {
	sessionId: string;
	repo: RepoSummary;
	onClose: () => void;
	/** What the steps did, or where they stopped. */
	onDone: (notes: ChangesNote[]) => void;
}) {
	const t = useT();
	const { staged, unstaged } = repo.counts;
	const [message, setMessage] = useState("");
	const [includeUnstaged, setIncludeUnstaged] = useState(staged === 0);
	const [after, setAfter] = useState<After>("commit");
	const [step, setStep] = useState<Step | null>(null);
	const [error, setError] = useState<string | null>(null);
	const ready = step === null && (staged > 0 || (includeUnstaged && unstaged > 0));
	const onDefault = repo.branch !== null && repo.branch === repo.defaultBranch;

	const run = async () => {
		setError(null);
		let text = message.trim();
		if (text === "") {
			setStep("draft");
			try {
				text = await request("git.draftMessage", { sessionId, includeUnstaged });
			} catch (failure) {
				// The user can still write the message; the dialog stays open.
				setStep(null);
				setError(t("commit.draftFailed", { error: failure instanceof Error ? failure.message : String(failure) }));
				return;
			}
			setMessage(text);
		}
		setStep("commit");
		const committed = await request("git.commit", { sessionId, message: text, includeUnstaged });
		if (committed.kind === "failed") {
			onDone([{ kind: "failed", step: "commit", failure: committed.failure }]);
			return;
		}
		const notes: ChangesNote[] = [{ kind: "committed", commit: committed.value }];
		if (after !== "commit") {
			setStep("push");
			const pushed = await request("git.push", { sessionId });
			if (pushed.kind === "failed") {
				onDone([...notes, { kind: "failed", step: "push", failure: pushed.failure }]);
				return;
			}
			notes.push({ kind: "pushed", to: pushed.value.pushedTo });
		}
		if (after === "pull-request") {
			setStep("pull-request");
			const opened = await request("git.createPullRequest", { sessionId });
			notes.push(
				opened.kind === "failed"
					? { kind: "failed", step: "pull-request", failure: opened.failure }
					: { kind: "pull-request", number: opened.value.number },
			);
		}
		refreshPullRequest(sessionId);
		onDone(notes);
	};
	const start = () => {
		if (!ready) return;
		run().catch((failure: unknown) => {
			setStep(null);
			setError(failure instanceof Error ? failure.message : String(failure));
		});
	};

	const branch = repo.branch ?? t("commit.detached", { head: repo.head ?? "" });
	return (
		<Dialog
			title={t("commit.title")}
			subtitle={
				<p className="xs muted">{repo.pushTo && repo.branch ? `⎇ ${branch} → ${repo.pushTo}` : `⎇ ${branch}`}</p>
			}
			onClose={() => {
				if (step === null) onClose();
			}}
			footer={
				<>
					{step && (
						<output className="row xs muted grow">
							<span className="spin" aria-hidden="true" />
							{t(STEPS[step])}
						</output>
					)}
					<button type="button" className="btn ghost" disabled={step !== null} onClick={onClose}>
						{t("common.cancel")}
					</button>
					<button type="button" className="btn primary" disabled={!ready} onClick={start}>
						{t(AFTER.find((option) => option.after === after)?.label ?? "commit.only")}
					</button>
				</>
			}
		>
			<label className="field">
				<span className="label">{t("commit.message")}</span>
				<textarea
					className="input area"
					rows={3}
					data-autofocus
					value={message}
					maxLength={20_000}
					placeholder={t("commit.placeholder")}
					disabled={step !== null}
					onChange={(event) => setMessage(event.target.value)}
					onKeyDown={(event) => {
						if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) start();
					}}
				/>
			</label>
			{unstaged > 0 && (
				<label className="row sm check-row">
					<input
						type="checkbox"
						className="checkbox"
						checked={includeUnstaged}
						disabled={step !== null}
						onChange={(event) => setIncludeUnstaged(event.target.checked)}
					/>
					{unstaged === 1 ? t("commit.includeOne") : t("commit.include", { count: String(unstaged) })}
				</label>
			)}
			<fieldset className="seg" aria-label={t("commit.after")}>
				{AFTER.map((option) => {
					const blocked =
						(option.after !== "commit" && repo.branch === null) || (option.after === "pull-request" && onDefault);
					return (
						<button
							key={option.after}
							type="button"
							aria-pressed={after === option.after}
							disabled={blocked || step !== null}
							title={blocked ? t(repo.branch === null ? "commit.needsBranch" : "commit.onDefault") : undefined}
							onClick={() => setAfter(option.after)}
						>
							{t(option.label)}
						</button>
					);
				})}
			</fieldset>
			{!ready && step === null && <p className="help">{t("commit.nothingStaged")}</p>}
			{error && <p className="dlg-error">{error}</p>}
		</Dialog>
	);
}
