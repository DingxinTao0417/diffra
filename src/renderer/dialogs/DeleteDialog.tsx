// Delete a session: its file goes to the system trash, which Diffra cannot undo. Deleting an open session closes it
// first, which stops its loops: when one was scheduled there, "Close this session?" asks before the deletion does.
import { useEffect, useState } from "react";
import type { SessionSummary } from "../../shared/ipc.ts";
import { useActions } from "../actions.tsx";
import { useT } from "../i18n.tsx";
import { request } from "../request.ts";
import { Dialog } from "../ui/Dialog.tsx";

export function DeleteDialog({ session, onClose }: { session: SessionSummary; onClose: () => void }) {
	const t = useT();
	const actions = useActions();
	// Null while main says whether the session runs loops; "close" asks about them first.
	const [step, setStep] = useState<"close" | "delete" | null>(null);

	useEffect(() => {
		request("session.loops", { sessionId: session.id })
			.then((loops) => setStep(loops?.kind === "on" && loops.scheduled ? "close" : "delete"))
			.catch((failure: unknown) => {
				actions.report(failure);
				setStep("delete");
			});
	}, [session.id, actions]);

	const remove = () => {
		request("session.delete", { sessionId: session.id })
			.then(onClose)
			.catch((failure: unknown) => {
				onClose();
				actions.report(failure);
			});
	};

	if (step === null) return null;
	if (step === "close") {
		return (
			<Dialog
				title={t("close.title")}
				subtitle={<p className="sm muted">{t("close.body")}</p>}
				onClose={onClose}
				footer={
					<>
						<button type="button" className="btn ghost" data-autofocus onClick={onClose}>
							{t("close.keep")}
						</button>
						<button type="button" className="btn primary" onClick={() => setStep("delete")}>
							{t("close.confirm")}
						</button>
					</>
				}
			/>
		);
	}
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
