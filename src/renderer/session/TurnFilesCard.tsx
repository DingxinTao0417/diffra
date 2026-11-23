// The end of a turn that edited files: the files with the lines added and removed, "Undo this turn" (which
// restores them as they were before it, or says why it can't), Review (the Changes pane, at the last turn for
// the latest turn's card), and a card for each document the turn created, which opens in the Files pane's viewer
// (in the system's app when it is outside the session's folder).
import { memo, useState } from "react";
import { insideFolder } from "../../shared/files.ts";
import type { UndoRefusal, UndoResult } from "../../shared/ipc.ts";
import type { TranscriptItem, TurnFile } from "../../shared/session.ts";
import type { StringKey } from "../../shared/strings.ts";
import { useActions } from "../actions.tsx";
import { useT } from "../i18n.tsx";
import { openChanges } from "../panel/changes-view.ts";
import { request } from "../request.ts";

type TurnFilesItem = Extract<TranscriptItem, { kind: "turn_files" }>;

// A long list shows its first files until opened.
const SHOWN_FILES = 2;
const FOLDED_FROM = 4;
// Added files of these kinds are what the turn made for the user to open, rather than code it wrote.
const OUTPUT_EXTENSIONS = new Set([
	"md",
	"markdown",
	"txt",
	"pdf",
	"html",
	"htm",
	"csv",
	"png",
	"jpg",
	"jpeg",
	"gif",
	"svg",
	"webp",
	"docx",
	"xlsx",
	"pptx",
]);

const REFUSALS: Record<UndoRefusal, StringKey> = {
	running: "turn.refused.running",
	"not-found": "turn.refused.notFound",
	"already-undone": "turn.refused.alreadyUndone",
	"later-turn": "turn.refused.laterTurn",
	"changed-on-disk": "turn.refused.changedOnDisk",
	"not-undoable": "turn.refused.notUndoable",
};

/** `latest` is the card of the latest turn that changed files and was not undone. */
export const TurnFilesCard = memo(function TurnFilesCard({
	sessionId,
	item,
	latest,
}: {
	sessionId: string;
	item: TurnFilesItem;
	latest: boolean;
}) {
	const t = useT();
	const actions = useActions();
	const [all, setAll] = useState(false);
	const [undoing, setUndoing] = useState(false);
	const [refused, setRefused] = useState<Extract<UndoResult, { kind: "refused" }> | null>(null);
	const added = item.files.reduce((sum, file) => sum + file.additions, 0);
	const removed = item.files.reduce((sum, file) => sum + file.deletions, 0);
	const folded = !all && item.files.length >= FOLDED_FROM;
	const shown = folded ? item.files.slice(0, SHOWN_FILES) : item.files;
	const outputs = item.undone ? [] : item.files.filter(isOutput);

	const undo = () => {
		setUndoing(true);
		setRefused(null);
		request("session.undoTurn", { sessionId, turnId: item.turnId })
			.then((result) => setRefused(result.kind === "refused" ? result : null))
			.catch(actions.report)
			.finally(() => setUndoing(false));
	};

	return (
		<>
			<section className="efc" aria-label={t("turn.card")}>
				<div className="efc-h">
					<span className="ficon" aria-hidden="true">
						±
					</span>
					<span className="col grow">
						<span className="b">
							{item.files.length === 1
								? t("turn.editedOne")
								: t("turn.edited", { count: String(item.files.length) })}
						</span>
						<span className="xs">
							<span className="ok">+{added}</span> <span className="err">−{removed}</span>
						</span>
					</span>
					{item.undone ? (
						<span className="badge">{t("turn.undone")}</span>
					) : (
						<>
							<button type="button" className="btn ghost sm" disabled={undoing} onClick={undo}>
								{t("turn.undo")}
							</button>
							<button
								type="button"
								className="btn sm"
								onClick={() =>
									openChanges(sessionId, { scope: { kind: latest ? "last-turn" : "uncommitted" } }).catch(
										actions.report,
									)
								}
							>
								{t("turn.review")}
							</button>
						</>
					)}
				</div>
				{refused && !item.undone && (
					<output className="note warn sm efc-note">
						{t(REFUSALS[refused.reason], { files: refused.paths.join(", ") })}
					</output>
				)}
				{shown.map((file) => (
					<div key={file.path} className={item.undone ? "efc-i faint" : "efc-i"}>
						<span className="mono grow ell" title={file.path}>
							{file.path}
						</span>
						{file.kind === "added" && <span className="xs faint">{t("turn.newFile")}</span>}
						{file.kind === "deleted" && <span className="xs faint">{t("turn.deletedFile")}</span>}
						<span className="ok xs">+{file.additions}</span>
						<span className="err xs">−{file.deletions}</span>
					</div>
				))}
				{folded && (
					<div className="efc-i">
						<button type="button" className="btn ghost sm" onClick={() => setAll(true)}>
							{t("turn.showMore", { count: String(item.files.length - SHOWN_FILES) })}
						</button>
					</div>
				)}
			</section>
			{outputs.map((file) => (
				<OutputCard key={file.path} sessionId={sessionId} turnId={item.turnId} file={file} />
			))}
		</>
	);
});

function OutputCard({ sessionId, turnId, file }: { sessionId: string; turnId: string; file: TurnFile }) {
	const t = useT();
	const actions = useActions();
	const name = file.path.split("/").at(-1) ?? file.path;
	return (
		<section className="efc" aria-label={t("turn.output", { name })}>
			<div className="efc-h">
				<span className="ficon" aria-hidden="true">
					{fileExtension(file.path)}
				</span>
				<span className="col grow">
					<span className="b ell" title={file.path}>
						{name}
					</span>
					<span className="xs faint">{t("turn.outputKind")}</span>
				</span>
				<button
					type="button"
					className="btn ghost sm"
					onClick={() => openOutput(sessionId, turnId, file.path).catch(actions.report)}
				>
					{t("common.open")}
				</button>
			</div>
		</section>
	);
}

/** Opens a document a turn made: in the Files pane when it is in the session's folder, else in the system's app. */
export function openOutput(sessionId: string, turnId: string, path: string): Promise<null> {
	return insideFolder(path)
		? request("files.open", { sessionId, path, lines: null })
		: request("session.openTurnFile", { sessionId, turnId, path });
}

/** A file's extension, lowercase, as its icon shows it. */
export function fileExtension(path: string): string {
	const name = path.split("/").at(-1) ?? path;
	const dot = name.lastIndexOf(".");
	return dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
}

/** Whether a file a turn added is a document it made for the user to open, rather than code. */
export function isOutput(file: TurnFile): boolean {
	return file.kind === "added" && OUTPUT_EXTENSIONS.has(fileExtension(file.path));
}
