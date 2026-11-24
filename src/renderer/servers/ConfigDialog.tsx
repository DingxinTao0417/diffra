// Open SSH config file: opens `~/.ssh/config` in the external editor, and when it does not exist asks first, with
// its path, before making it empty (as Qoder's dialog does).
import { useState } from "react";
import { useT } from "../i18n.tsx";
import { request } from "../request.ts";
import { Dialog } from "../ui/Dialog.tsx";

/** Opens the ssh config; resolves to the file's path when it is missing, for `ConfigDialog` to ask about. */
export async function openSshConfig(): Promise<string | null> {
	const opening = await request("servers.openConfig", { create: false });
	return opening.kind === "missing" ? opening.file : null;
}

/** Asks before making the missing ssh config `file`, then opens it. */
export function ConfigDialog({
	file,
	onClose,
	fail,
}: {
	file: string;
	onClose: () => void;
	fail: (failure: unknown) => void;
}) {
	const t = useT();
	const [busy, setBusy] = useState(false);
	const create = () => {
		setBusy(true);
		request("servers.openConfig", { create: true })
			.then(onClose)
			.catch((failure: unknown) => {
				setBusy(false);
				fail(failure);
			});
	};
	return (
		<Dialog
			title={t("servers.configMissingTitle")}
			subtitle={<p className="help">{t("servers.configMissing")}</p>}
			onClose={onClose}
			footer={
				<>
					<button
						type="button"
						className="btn ghost"
						onClick={() => request("app.copy", { text: file }).catch(fail)}
					>
						{t("servers.copyPath")}
					</button>
					<button type="button" className="btn primary" disabled={busy} onClick={create} data-autofocus>
						{t("servers.createConfig")}
					</button>
				</>
			}
		>
			<code className="mono xs srv-path">{file}</code>
		</Dialog>
	);
}
