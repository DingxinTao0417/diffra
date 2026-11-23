// Rename a session; the name is saved in its session file, so the terminal shows it too.
import { useState } from "react";
import type { SessionSummary } from "../../shared/ipc.ts";
import { useActions } from "../actions.tsx";
import { useT } from "../i18n.tsx";
import { request } from "../request.ts";
import { Dialog } from "../ui/Dialog.tsx";

export function RenameDialog({ session, onClose }: { session: SessionSummary; onClose: () => void }) {
	const t = useT();
	const actions = useActions();
	const [name, setName] = useState(session.title ?? "");
	const ready = name.trim() !== "" && name.trim() !== session.title;

	const save = () => {
		if (!ready) return;
		request("session.rename", { sessionId: session.id, name: name.trim() }).then(onClose).catch(actions.report);
	};

	return (
		<Dialog
			title={t("rename.title")}
			onClose={onClose}
			footer={
				<>
					<button type="button" className="btn ghost" onClick={onClose}>
						{t("common.cancel")}
					</button>
					<button type="button" className="btn primary" disabled={!ready} onClick={save}>
						{t("common.save")}
					</button>
				</>
			}
		>
			<label className="field">
				<span className="label">{t("rename.name")}</span>
				<input
					className="input"
					data-autofocus
					value={name}
					maxLength={200}
					onChange={(event) => setName(event.target.value)}
					onKeyDown={(event) => {
						if (event.key === "Enter" && !event.nativeEvent.isComposing) save();
					}}
				/>
			</label>
		</Dialog>
	);
}
