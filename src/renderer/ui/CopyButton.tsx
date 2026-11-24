// An icon button that copies text through main, with a check for a moment after: under a reply, under a user's
// message and in a code block's header.
import { Check, Copy } from "lucide-react";
import { useContext, useEffect, useState } from "react";
import { ActionsContext } from "../actions.tsx";
import { useT } from "../i18n.tsx";
import { request } from "../request.ts";

// The check shows this long after a copy.
const COPIED_MS = 1500;

/** `label` names what the button copies, for assistive technology; the tooltip says Copy, then Copied. */
export function CopyButton({ text, label }: { text: string; label: string }) {
	const t = useT();
	// A popped-out panel has no window frame to show a failed request in.
	const report = useContext(ActionsContext)?.report ?? console.error;
	const [copied, setCopied] = useState(false);

	useEffect(() => {
		if (!copied) return;
		const timer = setTimeout(() => setCopied(false), COPIED_MS);
		return () => clearTimeout(timer);
	}, [copied]);

	return (
		<button
			type="button"
			className="btn ghost sm icon"
			aria-label={label}
			title={copied ? t("actions.copied") : t("actions.copy")}
			onClick={() => {
				request("app.copy", { text })
					.then(() => setCopied(true))
					.catch(report);
			}}
		>
			{copied ? (
				<Check className="ok" size={14} strokeWidth={2} aria-hidden="true" />
			) : (
				<Copy size={14} strokeWidth={1.7} aria-hidden="true" />
			)}
		</button>
	);
}
