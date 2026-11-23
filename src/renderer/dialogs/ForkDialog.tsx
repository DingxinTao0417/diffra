// Fork from a message: pick one of the session's messages; a new session keeps everything before it and
// opens with that message back in the box, to change and send again. The session forked from stays as it was.
import { useEffect, useState } from "react";
import type { ForkPoint, SessionSummary } from "../../shared/ipc.ts";
import { useActions } from "../actions.tsx";
import { useT } from "../i18n.tsx";
import { request } from "../request.ts";
import { leaveDraft } from "../session/drafts.ts";
import { Dialog } from "../ui/Dialog.tsx";

export function ForkDialog({ session, onClose }: { session: SessionSummary; onClose: () => void }) {
	const t = useT();
	const actions = useActions();
	const [points, setPoints] = useState<ForkPoint[] | null>(null);
	const [forking, setForking] = useState(false);

	useEffect(() => {
		request("session.forkPoints", { sessionId: session.id })
			.then(setPoints)
			.catch((error: unknown) => {
				actions.report(error);
				onClose();
			});
	}, [session.id, actions, onClose]);

	const fork = (point: ForkPoint) => {
		setForking(true);
		request("session.fork", { sessionId: session.id, entryId: point.entryId, position: "before" })
			.then(({ sessionId, text }) => {
				if (text) leaveDraft(sessionId, text);
				onClose();
				actions.openSession(sessionId);
			})
			.catch((error: unknown) => {
				setForking(false);
				actions.report(error);
			});
	};

	return (
		<Dialog
			title={t("fork.title")}
			subtitle={<p className="muted sm">{t("fork.subtitle")}</p>}
			wide
			onClose={onClose}
			footer={
				<button type="button" className="btn ghost" onClick={onClose}>
					{t("common.cancel")}
				</button>
			}
		>
			{points?.length === 0 && <p className="muted">{t("fork.empty")}</p>}
			{points && points.length > 0 && (
				<div className="pick-list" role="listbox" aria-label={t("fork.messages")}>
					{points.map((point) => (
						<button
							type="button"
							key={point.entryId}
							role="option"
							aria-selected={false}
							className="pop-i"
							disabled={forking}
							onClick={() => fork(point)}
						>
							<span className="grow ell">{point.text.split("\n")[0]}</span>
						</button>
					))}
				</div>
			)}
		</Dialog>
	);
}
