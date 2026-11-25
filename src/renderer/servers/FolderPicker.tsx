// Open a folder on a server: pick an SSH server or WSL distro, then a folder there, starting in its home folder, by
// its breadcrumbs, its folders or a typed path. Listing connects first when needed, and the connection's questions
// open over the dialog as anywhere else. Open hands the folder on, for the new-workspace dialog.
import { ChevronRight, Folder, House } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import type { RemoteFolder } from "../../shared/servers.ts";
import { useActions } from "../actions.tsx";
import { useT } from "../i18n.tsx";
import { request } from "../request.ts";
import { useServers } from "../streams.ts";
import { Dialog } from "../ui/Dialog.tsx";
import { StateDot } from "./ServerRows.tsx";

/** A folder picked on a machine, with the machine's name. */
export interface PickedFolder {
	machineId: string;
	name: string;
	path: string;
}

type Listing =
	| { kind: "idle" }
	| { kind: "loading" }
	| { kind: "shown"; folder: RemoteFolder }
	| { kind: "failed"; message: string };

/** `machineId` starts at that server or distro; null lets the user pick one. */
export function FolderPicker({
	machineId: initial,
	onPick,
	onClose,
}: {
	machineId: string | null;
	onPick: (picked: PickedFolder) => void;
	onClose: () => void;
}) {
	const t = useT();
	const actions = useActions();
	const view = useServers();
	const machines = [
		...(view?.servers ?? []).map(({ id, name, state }) => ({ id, name, state })),
		...(view?.wsl.kind === "available" ? view.wsl.distros : []).map(({ id, name, state }) => ({ id, name, state })),
	];
	const [picked, setPicked] = useState(initial);
	// Until one is picked, the first machine: the servers view may arrive after the dialog opened.
	const machineId = picked ?? machines[0]?.id ?? null;
	const [listing, setListing] = useState<Listing>({ kind: "idle" });
	const [typed, setTyped] = useState("");
	const machine = machines.find(({ id }) => id === machineId);

	const list = useCallback(
		(path: string | null) => {
			if (machineId === null) return;
			setListing({ kind: "loading" });
			request("servers.listDir", { serverId: machineId, path })
				.then((folder) => {
					setListing({ kind: "shown", folder });
					setTyped(folder.path);
				})
				.catch((failure: unknown) =>
					setListing({ kind: "failed", message: failure instanceof Error ? failure.message : String(failure) }),
				);
		},
		[machineId],
	);
	// WSL's distros are looked for when the picker opens, as when the SSH view opens, never at app start.
	useEffect(() => {
		request("servers.refresh", {}).catch(actions.report);
	}, [actions]);
	// A machine's home folder first.
	useEffect(() => list(null), [list]);

	const shown = listing.kind === "shown" ? listing.folder : null;
	const parts = shown ? shown.path.split("/").filter(Boolean) : [];
	const folders = shown?.entries.filter(({ kind }) => kind === "directory" || kind === "symlink") ?? [];
	const open = (name: string) => shown && list(`${shown.path.replace(/\/$/, "")}/${name}`);
	return (
		<Dialog
			title={t("remotePicker.title")}
			wide
			onClose={onClose}
			footer={
				<>
					<button type="button" className="btn ghost" onClick={onClose}>
						{t("common.cancel")}
					</button>
					<button
						type="button"
						className="btn primary"
						disabled={!shown || !machine}
						onClick={() =>
							shown && machine && onPick({ machineId: machine.id, name: machine.name, path: shown.path })
						}
					>
						{t("remotePicker.open")}
					</button>
				</>
			}
		>
			{machines.length === 0 ? (
				<div className="col g8">
					<p className="sm">{t("remotePicker.noServers")}</p>
					<button
						type="button"
						className="btn sm"
						onClick={() => {
							onClose();
							actions.navigate({ kind: "servers" });
						}}
					>
						{t("remotePicker.manage")}
					</button>
				</div>
			) : (
				<div className="col g8 rfp">
					<div className="row rfp-machine">
						<label className="field grow">
							<span className="label">{t("remotePicker.server")}</span>
							<select
								className="input"
								value={machineId ?? ""}
								onChange={(event) => setPicked(event.target.value)}
							>
								{machines.map(({ id, name }) => (
									<option key={id} value={id}>
										{name}
									</option>
								))}
							</select>
						</label>
						{machine && <StateDot state={machine.state} />}
					</div>
					<form
						className="row"
						onSubmit={(event) => {
							event.preventDefault();
							if (typed.trim() !== "") list(typed.trim());
						}}
					>
						<input
							className="input grow mono"
							aria-label={t("remotePicker.path")}
							placeholder="/home/you/project"
							value={typed}
							onChange={(event) => setTyped(event.target.value)}
						/>
						<button type="submit" className="btn sm" disabled={typed.trim() === ""}>
							{t("remotePicker.go")}
						</button>
					</form>
					<nav className="row wrap rfp-crumbs" aria-label={t("remotePicker.path")}>
						<button
							type="button"
							className="btn ghost sm icon"
							aria-label={t("remotePicker.home")}
							title={t("remotePicker.home")}
							onClick={() => list(null)}
						>
							<House size={14} aria-hidden />
						</button>
						<button type="button" className="link mono xs" onClick={() => list("/")}>
							/
						</button>
						{parts.map((part, index) => (
							<span key={`${index}:${part}`} className="row g4">
								<ChevronRight size={12} className="faint" aria-hidden />
								<button
									type="button"
									className="link mono xs"
									onClick={() => list(`/${parts.slice(0, index + 1).join("/")}`)}
								>
									{part}
								</button>
							</span>
						))}
					</nav>
					<ul className="box rfp-list" aria-label={t("remotePicker.folders")}>
						{listing.kind === "loading" && (
							<li className="li xs faint">
								{machine?.state.kind === "connected"
									? t("remotePicker.loading")
									: t("remotePicker.connecting", { name: machine?.name ?? "" })}
							</li>
						)}
						{listing.kind === "failed" && (
							<li className="li col g4">
								<span className="xs err">{listing.message}</span>
								<button type="button" className="btn sm" onClick={() => list(null)}>
									{t("remotePicker.retry")}
								</button>
							</li>
						)}
						{shown && folders.length === 0 && <li className="li xs faint">{t("remotePicker.empty")}</li>}
						{folders.map((entry) => (
							<li key={entry.name}>
								<button type="button" className="li rfp-row" onClick={() => open(entry.name)}>
									<Folder size={15} strokeWidth={1.7} aria-hidden />
									<span className="grow ell">{entry.name}</span>
								</button>
							</li>
						))}
					</ul>
				</div>
			)}
		</Dialog>
	);
}
