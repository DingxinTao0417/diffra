// "Undo this turn", said before anything is written: the files that go back to how they were before the turn, those
// that cannot and why, and what is not tracked at all (the turn's shell commands). The SDK restores a turn's files
// together or not at all, so one file that cannot be restored means none is, and the dialog then offers only Close.
// A file changed on disk since the turn is found only when the undo tries; the dialog then says which. The turn's
// designs go back with it, unless a later turn changed one of them.
import { useEffect, useState } from "react";
import type { UndoPreview, UndoRefusal, UndoResult } from "../../shared/ipc.ts";
import type { StringKey } from "../../shared/strings.ts";
import { useT } from "../i18n.tsx";
import { request } from "../request.ts";
import { Dialog } from "../ui/Dialog.tsx";

type PreviewFile = UndoPreview["files"][number];
type State =
	| { kind: "loading" }
	| { kind: "preview"; preview: UndoPreview }
	| { kind: "undoing"; preview: UndoPreview }
	| { kind: "refused"; preview: UndoPreview; result: Extract<UndoResult, { kind: "refused" }> }
	| { kind: "failed"; message: string };

const REFUSALS: Record<UndoRefusal, StringKey> = {
	running: "turn.refused.running",
	"not-found": "turn.refused.notFound",
	"already-undone": "turn.refused.alreadyUndone",
	"later-turn": "turn.refused.laterTurn",
	"changed-on-disk": "turn.refused.changedOnDisk",
	"not-undoable": "turn.refused.notUndoable",
	"design-later-turn": "turn.refused.designLaterTurn",
};
const PREVIEW_REFUSALS: Record<Exclude<UndoPreview["refusal"], null>, StringKey> = {
	blocked: "undo.nothingBlocked",
	running: "undo.nothingRunning",
	"already-undone": "undo.nothingUndone",
};
const RESTORES: Record<PreviewFile["kind"], StringKey> = {
	added: "undo.removed",
	modified: "undo.restored",
	deleted: "undo.recreated",
};
const BLOCKS: Record<Exclude<PreviewFile["blocked"], null>, StringKey> = {
	"later-turn": "undo.laterTurn",
	"no-version": "undo.noVersion",
};

export function UndoDialog({ sessionId, turnId, onClose }: { sessionId: string; turnId: string; onClose: () => void }) {
	const t = useT();
	const [state, setState] = useState<State>({ kind: "loading" });

	useEffect(() => {
		let current = true;
		request("session.undoPreview", { sessionId, turnId })
			.then((preview) => {
				if (current) setState({ kind: "preview", preview });
			})
			.catch((error: unknown) => {
				if (current) setState({ kind: "failed", message: error instanceof Error ? error.message : String(error) });
			});
		return () => {
			current = false;
		};
	}, [sessionId, turnId]);

	const undo = (preview: UndoPreview) => {
		setState({ kind: "undoing", preview });
		request("session.undoTurn", { sessionId, turnId })
			.then((result) => {
				if (result.kind === "undone") onClose();
				else setState({ kind: "refused", preview, result });
			})
			.catch((error: unknown) =>
				setState({ kind: "failed", message: error instanceof Error ? error.message : String(error) }),
			);
	};

	const preview = state.kind === "loading" || state.kind === "failed" ? null : state.preview;
	const restorable = preview?.files.filter((file) => file.blocked === null) ?? [];
	const blocked = preview?.files.filter((file) => file.blocked !== null) ?? [];
	const designs = preview?.designs.filter((design) => !design.blocked) ?? [];
	const blockedDesigns = preview?.designs.filter((design) => design.blocked) ?? [];
	const canUndo = preview?.refusal === null && state.kind !== "refused";
	return (
		<Dialog
			title={t("undo.title")}
			wide
			onClose={onClose}
			footer={
				canUndo && preview ? (
					<>
						<button type="button" className="btn ghost" data-autofocus onClick={onClose}>
							{t("common.cancel")}
						</button>
						<button
							type="button"
							className="btn danger"
							disabled={state.kind === "undoing"}
							onClick={() => undo(preview)}
						>
							{t("turn.undo")}
						</button>
					</>
				) : (
					<button type="button" className="btn" data-autofocus onClick={onClose}>
						{t("common.close")}
					</button>
				)
			}
		>
			{state.kind === "loading" && <span className="spin" aria-hidden="true" />}
			{state.kind === "failed" && <p className="note warn sm">{state.message}</p>}
			{state.kind === "refused" && (
				<p className="note warn sm" role="alert">
					{t(REFUSALS[state.result.reason], { files: state.result.paths.join(", ") })}
				</p>
			)}
			{preview?.refusal && <p className="note warn sm">{t(PREVIEW_REFUSALS[preview.refusal])}</p>}
			{preview && restorable.length > 0 && (
				<section className="undo-sec">
					<h3 className="undo-h">{t(canUndo ? "undo.willRestore" : "undo.wouldRestore")}</h3>
					{restorable.map((file) => (
						<div key={file.path} className="undo-file">
							<span className="mono grow ell" title={file.path}>
								{file.path}
							</span>
							<span className="xs faint">{t(RESTORES[file.kind])}</span>
						</div>
					))}
					{canUndo && <p className="xs faint">{t("undo.diskNote")}</p>}
				</section>
			)}
			{designs.length > 0 && (
				<section className="undo-sec">
					<h3 className="undo-h">{t(canUndo ? "undo.willRestoreDesigns" : "undo.wouldRestoreDesigns")}</h3>
					{designs.map((design) => (
						<div key={design.name} className="undo-file">
							<span className="mono grow ell">{design.name}</span>
						</div>
					))}
				</section>
			)}
			{blockedDesigns.length > 0 && (
				<section className="undo-sec">
					<h3 className="undo-h">{t("undo.cannotRestoreDesigns")}</h3>
					{blockedDesigns.map((design) => (
						<div key={design.name} className="undo-file">
							<span className="mono grow ell">{design.name}</span>
							<span className="xs warn">{t("undo.laterTurn")}</span>
						</div>
					))}
				</section>
			)}
			{blocked.length > 0 && (
				<section className="undo-sec">
					<h3 className="undo-h">{t("undo.cannotRestore")}</h3>
					{blocked.map((file) => (
						<div key={file.path} className="undo-file">
							<span className="mono grow ell" title={file.path}>
								{file.path}
							</span>
							{file.blocked && <span className="xs warn">{t(BLOCKS[file.blocked])}</span>}
						</div>
					))}
				</section>
			)}
			{preview && (
				<section className="undo-sec">
					<h3 className="undo-h">{t("undo.untracked")}</h3>
					<p className="xs muted">
						{t("undo.untrackedRule")} {t(preview.commands.length > 0 ? "undo.ranCommands" : "undo.noCommands")}
					</p>
					{preview.commands.map((command, index) => (
						// Commands may repeat; their place in the turn is their identity.
						// biome-ignore lint/suspicious/noArrayIndexKey: see above
						<div key={index} className="undo-file">
							<span className="mono grow ell" title={command}>
								{command}
							</span>
						</div>
					))}
				</section>
			)}
		</Dialog>
	);
}
