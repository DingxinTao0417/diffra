// Delete a session: its file goes to the system trash, which Diffra cannot undo.
import type { SessionSummary } from "../../shared/ipc.ts";
import { useActions } from "../actions.tsx";
import { useT } from "../i18n.tsx";
import { request } from "../request.ts";
import { Dialog } from "../ui/Dialog.tsx";

export function DeleteDialog({ session, onClose }: { session: SessionSummary; onClose: () => void }) {
	const t = useT();
	const actions = useActions();

	const remove = () => {
		request("session.delete", { sessionId: session.id })
			.then(onClose)
			.catch((failure: unknown) => {
				onClose();
				actions.report(failure);
			});
	};

	return (
		<Dialog
			title={t("delete.title", { title: session.title ?? t("session.untitled") })}
			onClose={onClose}
			footer={
				<>
					<button type="button" className="btn ghost" data-autofocus onClick={onClose}>
						{t("delete.keep")}
					</button>
					<button type="button" className="btn danger" onClick={remove}>
						{t("delete.confirm")}
					</button>
				</>
			}
		>
			<p className="muted">{t("delete.body")}</p>
		</Dialog>
	);
}
