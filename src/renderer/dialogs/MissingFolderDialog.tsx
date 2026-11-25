// This session's folder is gone: run it in a workspace's folder this time, or fork it into that workspace.
import { useState } from "react";
import type { SessionSummary, Workspace } from "../../shared/ipc.ts";
import { useActions } from "../actions.tsx";
import { useT } from "../i18n.tsx";
import { request } from "../request.ts";
import { workspaceFolder } from "../servers/remote.ts";
import { Dialog } from "../ui/Dialog.tsx";

export function MissingFolderDialog({
	session,
	folder,
	workspaces,
	onClose,
}: {
	session: SessionSummary;
	folder: string;
	workspaces: Workspace[];
	onClose: () => void;
}) {
	const t = useT();
	const actions = useActions();
	const [how, setHow] = useState<"continue" | "fork">("continue");
	const available = workspaces.filter((workspace) => !workspace.missing);
	const [workspaceId, setWorkspaceId] = useState(
		available.find(({ id }) => id === session.workspaceId)?.id ?? available[0]?.id ?? "",
	);

	const open = () => {
		request("session.relocate", { sessionId: session.id, workspaceId, how })
			.then(({ sessionId }) => {
				onClose();
				actions.navigate({ kind: "session", sessionId });
			})
			.catch(actions.report);
	};

	return (
		<Dialog
			title={t("missing.title")}
			subtitle={<p className="mono xs muted">{folder}</p>}
			onClose={onClose}
			footer={
				<>
					<button type="button" className="btn ghost" onClick={onClose}>
						{t("common.cancel")}
					</button>
					<button type="button" className="btn primary" disabled={workspaceId === ""} onClick={open}>
						{t("common.open")}
					</button>
				</>
			}
		>
			<fieldset className="opts" aria-label={t("missing.title")}>
				{(["continue", "fork"] as const).map((option) => (
					<label key={option} className="opt">
						<input
							type="radio"
							className="radio"
							name="MissingFolderDialog"
							checked={how === option}
							onChange={() => setHow(option)}
						/>
						<span>{t(option === "continue" ? "missing.continue" : "missing.fork")}</span>
					</label>
				))}
			</fieldset>
			{available.length === 0 ? (
				<p className="note warn">{t("missing.noWorkspace")}</p>
			) : (
				<label className="field">
					<span className="label">{t("missing.workspace")}</span>
					<select className="input" value={workspaceId} onChange={(event) => setWorkspaceId(event.target.value)}>
						{available.map((workspace) => (
							<option key={workspace.id} value={workspace.id}>
								{workspace.name} · {workspaceFolder(workspace)}
							</option>
						))}
					</select>
				</label>
			)}
		</Dialog>
	);
}
