// Export session: an HTML viewer of the whole tree, or JSONL of the current branch that Import brings back.
import { useState } from "react";
import type { SessionSummary } from "../../shared/ipc.ts";
import { useActions } from "../actions.tsx";
import { useT } from "../i18n.tsx";
import { request } from "../request.ts";
import { Dialog } from "../ui/Dialog.tsx";

export function ExportDialog({ session, onClose }: { session: SessionSummary; onClose: () => void }) {
	const t = useT();
	const actions = useActions();
	const [format, setFormat] = useState<"html" | "jsonl">("html");
	const [busy, setBusy] = useState(false);

	const save = () => {
		setBusy(true);
		request("session.export", { sessionId: session.id, format })
			.then((saved) => {
				if (saved) onClose();
				else setBusy(false);
			})
			.catch((failure: unknown) => {
				onClose();
				actions.report(failure);
			});
	};

	return (
		<Dialog
			title={t("export.title")}
			onClose={onClose}
			footer={
				<>
					<button type="button" className="btn ghost" onClick={onClose}>
						{t("common.cancel")}
					</button>
					<button type="button" className="btn primary" disabled={busy} onClick={save}>
						{t("export.saveAs")}
					</button>
				</>
			}
		>
			<fieldset className="opts" aria-label={t("export.title")}>
				{(["html", "jsonl"] as const).map((option) => (
					<label key={option} className="opt">
						<input
							type="radio"
							className="radio"
							name="ExportDialog"
							checked={format === option}
							onChange={() => setFormat(option)}
						/>
						<span>
							<span className="b">{t(option === "html" ? "export.html" : "export.jsonl")}</span>
							<br />
							<span className="xs muted">{t(option === "html" ? "export.htmlHint" : "export.jsonlHint")}</span>
						</span>
					</label>
				))}
			</fieldset>
			<p className="note warn">{t("export.warning")}</p>
		</Dialog>
	);
}
