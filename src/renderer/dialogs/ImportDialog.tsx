// Import session: a session file exported before, opened in the workspace the user picks.
import { useState } from "react";
import type { ImportPreview, Workspace } from "../../shared/ipc.ts";
import { useActions } from "../actions.tsx";
import { useT } from "../i18n.tsx";
import { request } from "../request.ts";
import { workspaceFolder } from "../servers/remote.ts";
import { Dialog } from "../ui/Dialog.tsx";

export function ImportDialog({
	preview,
	workspaces,
	onClose,
}: {
	preview: ImportPreview;
	workspaces: Workspace[];
	onClose: () => void;
}) {
	const t = useT();
	const actions = useActions();
	const available = workspaces.filter((workspace) => !workspace.missing);
	const [workspaceId, setWorkspaceId] = useState(
		available.find((workspace) => workspace.folder === preview.cwd)?.id ?? available[0]?.id ?? "",
	);
	const [busy, setBusy] = useState(false);
	const name = preview.file.split(/[\\/]/).at(-1) ?? preview.file;

	const run = () => {
		setBusy(true);
		request("session.import", { file: preview.file, workspaceId })
			.then(({ sessionId }) => {
				onClose();
				actions.navigate({ kind: "session", sessionId });
			})
			.catch((failure: unknown) => {
				onClose();
				actions.report(failure);
			});
	};

	return (
		<Dialog
			title={t("import.title")}
			subtitle={
				<p className="xs muted">
					<span className="mono">{name}</span> · {t("import.messages", { count: String(preview.messages) })}
				</p>
			}
			onClose={onClose}
			footer={
				<>
					<button type="button" className="btn ghost" onClick={onClose}>
						{t("common.cancel")}
					</button>
					<button type="button" className="btn primary" disabled={busy || workspaceId === ""} onClick={run}>
						{t("import.run")}
					</button>
				</>
			}
		>
			{available.length === 0 ? (
				<p className="note warn">{t("missing.noWorkspace")}</p>
			) : (
				<label className="field">
					<span className="label">{t("import.workspace")}</span>
					<select className="input" value={workspaceId} onChange={(event) => setWorkspaceId(event.target.value)}>
						{available.map((workspace) => (
							<option key={workspace.id} value={workspace.id}>
								{workspace.name} · {workspaceFolder(workspace)}
							</option>
						))}
					</select>
				</label>
			)}
			{preview.cwd && <p className="help">{t("import.from", { folder: preview.cwd })}</p>}
			<p className="note">{t("import.note")}</p>
		</Dialog>
	);
}
