// New workspace and Edit workspace: the folder, a name, an icon and a color. A folder picked on a server or WSL
// distro makes a remote workspace, named after the folder and the server unless the user names it.
import { useState } from "react";
import type { Workspace } from "../../shared/ipc.ts";
import { WORKSPACE_COLORS, WORKSPACE_SYMBOLS } from "../../shared/workspace-look.ts";
import { useActions } from "../actions.tsx";
import { useT } from "../i18n.tsx";
import { request } from "../request.ts";
import type { PickedFolder } from "../servers/FolderPicker.tsx";
import { remoteLabel, remoteMachine, workspaceFolder } from "../servers/remote.ts";
import { useServers } from "../streams.ts";
import { Dialog } from "../ui/Dialog.tsx";

/** `workspace` is the one to edit; null creates a workspace for `folder`, on `remote`'s machine when given. */
export function WorkspaceDialog({
	folder: initialFolder,
	workspace,
	remote,
	onClose,
}: {
	folder: string;
	workspace: Workspace | null;
	remote: PickedFolder | null;
	onClose: () => void;
}) {
	const t = useT();
	const actions = useActions();
	const servers = useServers();
	const [folder, setFolder] = useState(initialFolder);
	const [name, setName] = useState(
		workspace?.name ??
			(remote
				? t("workspace.remoteName", { folder: folderName(remote.path), server: remote.name })
				: folderName(initialFolder)),
	);
	const [icon, setIcon] = useState<string | null>(workspace?.icon ?? null);
	const [color, setColor] = useState<string>(workspace?.color ?? WORKSPACE_COLORS[0]);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const letter = (name.trim()[0] ?? "?").toUpperCase();
	const chosenIcon = icon ?? letter;

	const choose = () => {
		request("workspace.pickFolder", {})
			.then((picked) => {
				if (!picked) return;
				setFolder(picked);
				if (!workspace) setName(folderName(picked));
			})
			.catch((failure: unknown) => setError(String(failure)));
	};

	const save = async () => {
		setBusy(true);
		setError(null);
		try {
			const look = { name: name.trim(), icon: chosenIcon, color };
			if (workspace) {
				await request("workspace.update", { workspaceId: workspace.id, ...look });
			} else {
				const created = remote
					? await request("workspace.createRemote", { machineId: remote.machineId, path: remote.path, ...look })
					: await request("workspace.create", { folder, ...look });
				actions.navigate({ kind: "home", workspaceId: created.id });
			}
			onClose();
		} catch (failure) {
			setError(failure instanceof Error ? failure.message : String(failure));
			setBusy(false);
		}
	};

	// Where the folder is: on this machine, or `user@host:/path` on its server.
	const where = workspace?.remote
		? remoteLabel(workspace.remote, remoteMachine(servers, workspace.remote))
		: remote
			? `${remote.name}:${remote.path}`
			: workspace
				? workspaceFolder(workspace)
				: folder;
	return (
		<Dialog
			title={t(workspace ? "workspace.editTitle" : "workspace.newTitle")}
			onClose={onClose}
			footer={
				<>
					<button type="button" className="btn ghost" onClick={onClose}>
						{t("common.cancel")}
					</button>
					<button
						type="button"
						className="btn primary"
						disabled={busy || name.trim() === ""}
						onClick={() => void save()}
					>
						{t(workspace ? "common.save" : "workspace.create")}
					</button>
				</>
			}
		>
			<div className="field">
				<span className="label">{t("workspace.folder")}</span>
				<div className="row">
					<span className="input mono ell folder-value" title={where}>
						{where}
					</span>
					{!workspace && !remote && (
						<button type="button" className="btn" onClick={choose}>
							{t("workspace.choose")}
						</button>
					)}
				</div>
				<p className="help">{t("workspace.folderHelp")}</p>
			</div>
			<label className="field">
				<span className="label">{t("workspace.name")}</span>
				<input
					className="input"
					data-autofocus
					value={name}
					maxLength={80}
					onChange={(event) => setName(event.target.value)}
				/>
			</label>
			<div className="field">
				<span className="label">{t("workspace.icon")}</span>
				<fieldset className="row wrap" aria-label={t("workspace.icon")}>
					{[letter, ...WORKSPACE_SYMBOLS].map((symbol) => (
						<button
							type="button"
							key={symbol}
							className="opt icon-opt"
							aria-pressed={chosenIcon === symbol}
							onClick={() => setIcon(symbol === letter ? null : symbol)}
						>
							{symbol}
						</button>
					))}
				</fieldset>
			</div>
			<div className="field">
				<span className="label">{t("workspace.color")}</span>
				<fieldset className="row" aria-label={t("workspace.color")}>
					{WORKSPACE_COLORS.map((value) => (
						<button
							type="button"
							key={value}
							className="swatch"
							style={{ background: value }}
							aria-label={value}
							aria-pressed={color === value}
							onClick={() => setColor(value)}
						/>
					))}
				</fieldset>
			</div>
			{error && <p className="dlg-error">{error}</p>}
		</Dialog>
	);
}

function folderName(folder: string): string {
	return folder.split(/[\\/]/).filter(Boolean).at(-1) ?? folder;
}
