// The row under the reply a run ended with: icon buttons to copy the reply (a check for a moment after) and to fork
// a new session from here, what the run used (RunUsage.tsx), and the time the reply was written. Hooks that ran this
// turn are not listed: the SDK does not report them yet (docs/slices.md, C17).
import { GitFork } from "lucide-react";
import { memo } from "react";
import type { TranscriptItem } from "../../shared/session.ts";
import { useActions } from "../actions.tsx";
import { useT } from "../i18n.tsx";
import { request } from "../request.ts";
import { clock } from "../time.ts";
import { CopyButton } from "../ui/CopyButton.tsx";
import { RunUsageLine } from "./RunUsage.tsx";

type ActionsItem = Extract<TranscriptItem, { kind: "actions" }>;

export const MessageActions = memo(function MessageActions({
	sessionId,
	item,
	reply,
}: {
	sessionId: string;
	item: ActionsItem;
	/** The reply's text, for Copy; empty when the run wrote none. */
	reply: string;
}) {
	const t = useT();
	const actions = useActions();
	const fork = () => {
		request("session.fork", { sessionId, entryId: item.entryId, position: "at" })
			.then(({ sessionId: forked }) => actions.openSession(forked))
			.catch(actions.report);
	};
	return (
		<div className="msgact">
			{reply !== "" && <CopyButton text={reply} label={t("actions.copyLabel")} />}
			<button
				type="button"
				className="btn ghost sm icon"
				aria-label={t("actions.forkLabel")}
				title={t("actions.fork")}
				onClick={fork}
			>
				<GitFork size={14} strokeWidth={1.7} aria-hidden="true" />
			</button>
			<RunUsageLine usage={item.usage} />
			<span className="sp" />
			<span>{clock(item.at)}</span>
		</div>
	);
});
