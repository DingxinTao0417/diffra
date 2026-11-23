// Add remote…: a remote to push to, after a push found none. The commit it follows is already saved locally.
import { useState } from "react";
import { useT } from "../i18n.tsx";
import { request } from "../request.ts";
import { Dialog } from "../ui/Dialog.tsx";

const NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const REMOTE_URL = /^[^-\s]\S*$/;

export function GitRemoteDialog({
	sessionId,
	onClose,
	onAdded,
}: {
	sessionId: string;
	onClose: () => void;
	onAdded: () => void;
}) {
	const t = useT();
	const [name, setName] = useState("origin");
	const [url, setUrl] = useState("");
	const [error, setError] = useState<string | null>(null);
	const ready = NAME.test(name) && REMOTE_URL.test(url.trim());

	const add = () => {
		if (!ready) return;
		request("git.addRemote", { sessionId, name, url: url.trim() })
			.then(onAdded)
			.catch((failure: unknown) => setError(failure instanceof Error ? failure.message : String(failure)));
	};

	return (
		<Dialog
			title={t("remote.title")}
			onClose={onClose}
			footer={
				<>
					<button type="button" className="btn ghost" onClick={onClose}>
						{t("common.cancel")}
					</button>
					<button type="button" className="btn primary" disabled={!ready} onClick={add}>
						{t("remote.add")}
					</button>
				</>
			}
		>
			<label className="field">
				<span className="label">{t("remote.name")}</span>
				<input className="input" value={name} maxLength={64} onChange={(event) => setName(event.target.value)} />
			</label>
			<label className="field">
				<span className="label">{t("remote.url")}</span>
				<input
					className="input mono"
					data-autofocus
					value={url}
					maxLength={2000}
					placeholder={t("remote.placeholder")}
					onChange={(event) => setUrl(event.target.value)}
					onKeyDown={(event) => {
						if (event.key === "Enter" && !event.nativeEvent.isComposing) add();
					}}
				/>
			</label>
			{error && <p className="dlg-error">{error}</p>}
		</Dialog>
	);
}
