// What shows over a session's composer besides decisions: a compaction (new messages wait) or a retry with
// its countdown, each with its Cancel, and while a run goes on, the files it changed so far, which open Changes.
import type { SessionSnapshot, TranscriptItem } from "../../shared/session.ts";
import { useActions } from "../actions.tsx";
import { useT } from "../i18n.tsx";
import { openChanges } from "../panel/changes-view.ts";
import { request } from "../request.ts";
import { useNow } from "../time.ts";

export function SessionStatus({ sessionId, snapshot }: { sessionId: string; snapshot: SessionSnapshot }) {
	const t = useT();
	const actions = useActions();
	const activity = snapshot.activity;
	const now = useNow(activity.kind === "retrying");
	const changed = snapshot.running ? runChanges(snapshot.items) : null;
	const cancel = () => request("session.cancelActivity", { sessionId }).catch(actions.report);
	if (activity.kind === "idle" && !changed) return null;
	return (
		<div className="session-status">
			{changed && (
				<div className="row center">
					<button
						type="button"
						className="pill"
						onClick={() => openChanges(sessionId, { scope: { kind: "uncommitted" } }).catch(actions.report)}
					>
						<span className="spin" aria-hidden="true" />
						{changed.files === 1 ? t("status.changedOne") : t("status.changed", { count: String(changed.files) })}
						{changed.lines && (
							<>
								<span className="ok">+{changed.lines.added}</span>
								<span className="err">−{changed.lines.removed}</span>
							</>
						)}
					</button>
				</div>
			)}
			{activity.kind === "compacting" && (
				<div className="note info row">
					<span className="spin" aria-hidden="true" />
					<output className="grow">{t("status.compacting")}</output>
					<button type="button" className="btn ghost sm" onClick={cancel}>
						{t("common.cancel")}
					</button>
				</div>
			)}
			{activity.kind === "retrying" && (
				<div className="note warn row">
					<span className="dot warn" aria-hidden="true" />
					<output className="grow">
						{t("status.retrying", {
							error: activity.error,
							attempt: String(activity.attempt),
							max: String(activity.maxAttempts),
							seconds: String(Math.max(0, Math.ceil((activity.at - now) / 1000))),
						})}
					</output>
					<button type="button" className="btn ghost sm" onClick={cancel}>
						{t("status.cancelRetry")}
					</button>
				</div>
			)}
		</div>
	);
}

// The files the run that goes on changed with edit and write so far, and the lines its edits changed.
function runChanges(
	items: TranscriptItem[],
): { files: number; lines: { added: number; removed: number } | null } | null {
	const start = items.findLastIndex((item) => item.kind === "user");
	const paths = new Set<string>();
	const lines = { added: 0, removed: 0 };
	let counted = false;
	for (const item of items.slice(start + 1)) {
		if (item.kind !== "tool" || item.status !== "done") continue;
		const step = item.step;
		if (step.kind === "write") paths.add(step.path);
		if (step.kind === "edit") {
			paths.add(step.path);
			if (step.change) {
				counted = true;
				lines.added += step.change.added;
				lines.removed += step.change.removed;
			}
		}
	}
	return paths.size > 0 ? { files: paths.size, lines: counted ? lines : null } : null;
}
