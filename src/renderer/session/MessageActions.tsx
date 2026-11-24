// The row under the reply a run ended with: icon buttons to copy the reply (a check for a moment after) and to fork
// a new session from here, and the time it was written. Hooks that ran this turn are not listed: the SDK does not report them yet (docs/slices.md, C17).
import { Check, Copy, GitFork } from "lucide-react";
import { memo, useEffect, useState } from "react";
import type { TranscriptItem } from "../../shared/session.ts";
import { useActions } from "../actions.tsx";
import { useT } from "../i18n.tsx";
import { request } from "../request.ts";

type ActionsItem = Extract<TranscriptItem, { kind: "actions" }>;

// "Copied" shows this long after a copy.
const COPIED_MS = 1500;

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
	const [copied, setCopied] = useState(false);

	useEffect(() => {
		if (!copied) return;
		const timer = setTimeout(() => setCopied(false), COPIED_MS);
		return () => clearTimeout(timer);
	}, [copied]);

	const copy = () => {
		request("app.copy", { text: reply })
			.then(() => setCopied(true))
			.catch(actions.report);
	};
	const fork = () => {
		request("session.fork", { sessionId, entryId: item.entryId, position: "at" })
			.then(({ sessionId: forked }) => actions.openSession(forked))
			.catch(actions.report);
	};
	return (
		<div className="msgact">
			{reply !== "" && (
				<button
					type="button"
					className="btn ghost sm icon"
					aria-label={t("actions.copyLabel")}
					title={copied ? t("actions.copied") : t("actions.copy")}
					onClick={copy}
				>
					{copied ? (
						<Check className="ok" size={14} strokeWidth={2} aria-hidden="true" />
					) : (
						<Copy size={14} strokeWidth={1.7} aria-hidden="true" />
					)}
				</button>
			)}
			<button
				type="button"
				className="btn ghost sm icon"
				aria-label={t("actions.forkLabel")}
				title={t("actions.fork")}
				onClick={fork}
			>
				<GitFork size={14} strokeWidth={1.7} aria-hidden="true" />
			</button>
			<span className="sp" />
			<span>{new Date(item.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</span>
		</div>
	);
});
