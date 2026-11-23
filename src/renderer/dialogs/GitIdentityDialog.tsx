// Set name and email…: the author git writes on commits, saved in this repository's own git config, after a
// commit failed because git did not know who the user is.
import { useState } from "react";
import { useT } from "../i18n.tsx";
import { request } from "../request.ts";
import { Dialog } from "../ui/Dialog.tsx";

const EMAIL = /^[^\s@<>]+@[^\s@<>]+$/;

export function GitIdentityDialog({
	sessionId,
	onClose,
	onSaved,
}: {
	sessionId: string;
	onClose: () => void;
	onSaved: () => void;
}) {
	const t = useT();
	const [name, setName] = useState("");
	const [email, setEmail] = useState("");
	const [error, setError] = useState<string | null>(null);
	const ready = name.trim() !== "" && !/[\r\n<>]/.test(name) && EMAIL.test(email.trim());

	const save = () => {
		if (!ready) return;
		request("git.setIdentity", { sessionId, name: name.trim(), email: email.trim() })
			.then(onSaved)
			.catch((failure: unknown) => setError(failure instanceof Error ? failure.message : String(failure)));
	};

	return (
		<Dialog
			title={t("identity.title")}
			subtitle={<p className="xs muted">{t("identity.where")}</p>}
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
				<span className="label">{t("identity.name")}</span>
				<input
					className="input"
					data-autofocus
					value={name}
					maxLength={200}
					onChange={(event) => setName(event.target.value)}
				/>
			</label>
			<label className="field">
				<span className="label">{t("identity.email")}</span>
				<input
					className="input"
					type="email"
					value={email}
					maxLength={320}
					onChange={(event) => setEmail(event.target.value)}
					onKeyDown={(event) => {
						if (event.key === "Enter" && !event.nativeEvent.isComposing) save();
					}}
				/>
			</label>
			{error && <p className="dlg-error">{error}</p>}
		</Dialog>
	);
}
