// Asks before the Changes pane throws a change away: one hunk, one file (a new file git does not track is
// deleted), or every file of the scope. git keeps no copy of what is reverted.
import { useT } from "../i18n.tsx";
import { Dialog } from "../ui/Dialog.tsx";

/** What a revert throws away. */
export type RevertTarget =
	| { kind: "hunk"; path: string }
	| { kind: "file"; path: string; untracked: boolean }
	| { kind: "all"; count: number };

export function RevertDialog({
	target,
	onClose,
	onRevert,
}: {
	target: RevertTarget;
	onClose: () => void;
	onRevert: () => void;
}) {
	const t = useT();
	const name = target.kind === "all" ? "" : (target.path.split("/").at(-1) ?? target.path);
	const title =
		target.kind === "hunk"
			? t("revert.hunkTitle", { file: name })
			: target.kind === "file"
				? t("revert.fileTitle", { file: name })
				: t("revert.allTitle", { count: String(target.count) });
	const body = target.kind === "file" && target.untracked ? t("revert.untracked") : t("revert.body");
	return (
		<Dialog
			title={title}
			onClose={onClose}
			footer={
				<>
					<button type="button" className="btn ghost" data-autofocus onClick={onClose}>
						{t("common.cancel")}
					</button>
					<button
						type="button"
						className="btn danger"
						onClick={() => {
							onClose();
							onRevert();
						}}
					>
						{t(target.kind === "file" && target.untracked ? "revert.delete" : "revert.confirm")}
					</button>
				</>
			}
		>
			<p className="muted">{body}</p>
		</Dialog>
	);
}
