// The Files pane's viewer of one file: its header in one row (the path, what it is, unsaved or changed, Save while
// it has edits, @ Mention into the message box, and Open in editor ▾, whose menu also has Copy path and Reveal in
// Explorer or the Finder), "Diffra just edited this file" while the latest turn's edit of it is not dismissed, a note
// when the file changed on disk under edits that are not saved, and the file itself: text in an editor
// (CodeEditor), the lines a link points to marked and scrolled to; an image; a PDF in Chromium's own viewer; or why
// it shows neither (too large, with its first 2,000 lines on request, read only; binary; gone). A click on a line
// number marks that line, and a Shift-click a range, for Mention and the editor. Ctrl S (⌘ S) saves.
import { AtSign, ChevronDown, Ellipsis } from "lucide-react";
import { useEffect, useState } from "react";
import { type FileTarget, type FileView, type LineRange, latestEdit, type SheetView } from "../../shared/files.ts";
import type { EditorInfo } from "../../shared/ipc.ts";
import type { TranscriptItem } from "../../shared/session.ts";
import { useT } from "../i18n.tsx";
import { request } from "../request.ts";
import { byteSize } from "../sizes.ts";
import { Menu, type MenuEntry } from "../ui/Menu.tsx";
import type { PopoverAnchor } from "../ui/Popover.tsx";
import { CodeEditor } from "./CodeEditor.tsx";
import { draftOf, dropDraft, keepDraft, savedDraft, useDraftBase } from "./file-drafts.ts";
import { updateFilesView, useFilesView } from "./files-view.ts";
import type { PanelHost } from "./Panel.tsx";

// "Copied" shows beside the path this long after Copy path.
const COPIED_MS = 1500;
const ICON = { size: 14, strokeWidth: 1.8, "aria-hidden": true } as const;

type TextView = Extract<FileView, { kind: "text" }>;
// Where saving stands: nothing to say, a save on its way, or main refused it because the file changed on disk.
type Saving = { kind: "idle" } | { kind: "saving" } | { kind: "refused" };

export function FileViewer({
	sessionId,
	target,
	version,
	items,
	onCompare,
	remote,
	host,
}: {
	sessionId: string;
	target: FileTarget;
	/** Grows when the file changed on disk: it is read again. */
	version: number;
	/** The session's transcript, for the latest turn's edit of the file. */
	items: TranscriptItem[];
	onCompare?: () => void;
	/** The file is on the session's server: no file manager or editor of this machine opens it. */
	remote: boolean;
	host: PanelHost;
}) {
	const t = useT();
	const path = target.path;
	const [view, setView] = useState<FileView | null>(null);
	const [head, setHead] = useState(false);
	const [marked, setMarked] = useState<LineRange | null>(target.lines);
	const [menu, setMenu] = useState<{ anchor: PopoverAnchor; editor: EditorInfo | null } | null>(null);
	const [copied, setCopied] = useState(false);
	const [saving, setSaving] = useState<Saving>({ kind: "idle" });
	// Bumped to read the file again where nothing watches it (a server's folder) after a save was refused.
	const [reread, setReread] = useState(0);
	const draftBase = useDraftBase(sessionId, path);
	const dismissed = useFilesView(sessionId).dismissed.get(path);
	const edit = latestEdit(items, path);
	const edited = edit !== null && edit !== dismissed;
	const turn = items.find((item) => item.kind === "turn_files" && item.id === edit);
	const compareLatest = () =>
		request("files.openComparison", {
			sessionId,
			path,
			source:
				turn?.kind === "turn_files"
					? { kind: "turn", turnId: turn.turnId }
					: { kind: "git", scope: { kind: "uncommitted" } },
			fromFolder: turn?.kind !== "turn_files",
		}).catch(host.report);

	// biome-ignore lint/correctness/useExhaustiveDependencies: a new target (by its number) marks its own lines
	useEffect(() => setMarked(target.lines), [target.seq]);

	// biome-ignore lint/correctness/useExhaustiveDependencies: version and reread say to read the file again
	useEffect(() => {
		let live = true;
		request("files.read", { sessionId, path, head })
			.then((found) => {
				if (live) setView(found);
			})
			.catch(host.report);
		return () => {
			live = false;
		};
	}, [sessionId, path, head, version, reread, host]);

	useEffect(() => {
		if (!copied) return;
		const timer = setTimeout(() => setCopied(false), COPIED_MS);
		return () => clearTimeout(timer);
	}, [copied]);

	const openInEditor = (line: number | null) =>
		request("files.openInEditor", { sessionId, path, line, root: "folder" }).catch(host.report);
	const mark = (line: number, extend: boolean) =>
		setMarked((old) =>
			extend && old
				? { start: Math.min(old.start, line), end: Math.max(old.end, line) }
				: { start: line, end: line },
		);
	const mentioned = marked
		? `@${path}:${marked.start === marked.end ? marked.start : `${marked.start}-${marked.end}`}`
		: `@${path}`;
	// A file on a server has no editor of this machine: its menu has Copy path only.
	const openMenu = (anchor: PopoverAnchor) =>
		remote
			? setMenu({ anchor, editor: null })
			: request("files.editor", { sessionId })
					.then((editor) => setMenu({ anchor, editor }))
					.catch(host.report);
	const preview =
		view?.kind === "image" || view?.kind === "pdf" || view?.kind === "document" || view?.kind === "sheets";
	const menuEntries = (editor: EditorInfo | null): MenuEntry[] => {
		const entries: MenuEntry[] = [];
		if (editor) {
			entries.push({
				kind: "item",
				label: t("files.openInEditor"),
				detail: t(editor.terminal ? "files.editorTerminal" : "files.editorDetail", { command: editor.command }),
				onSelect: () => openInEditor(marked?.start ?? null),
			});
			// A terminal editor opens files; a GUI one opens the folder as a project too.
			if (!editor.terminal) {
				entries.push({
					kind: "item",
					label: t("files.openFolderInEditor"),
					onSelect: () =>
						request("files.openInEditor", { sessionId, path: "", line: null, root: "folder" }).catch(host.report),
				});
			}
			if (preview) {
				entries.push({
					kind: "item",
					label: t("files.openDefault"),
					onSelect: () => request("files.openDefault", { sessionId, path }).catch(host.report),
				});
			}
			entries.push({ kind: "separator" });
		}
		entries.push({
			kind: "item",
			label: t("files.copyPath"),
			onSelect: () =>
				request("files.copyPath", { sessionId, path })
					.then(() => setCopied(true))
					.catch(host.report),
		});
		if (editor) {
			entries.push({
				kind: "item",
				label: t(window.diffra.platform === "darwin" ? "files.revealFinder" : "files.revealExplorer"),
				onSelect: () => request("files.reveal", { sessionId, path }).catch(host.report),
			});
		}
		return entries;
	};

	const text = view?.kind === "text" ? view : null;
	const editable = text !== null && text.hash !== null;
	const unsaved = draftBase !== null;
	// Edits made on a file that changed on disk since: saving would overwrite that change, so the note asks first.
	const conflict =
		unsaved &&
		text?.hash != null &&
		(draftBase !== text.hash || saving.kind === "refused") &&
		saving.kind !== "saving";
	const save = (content: string, base: string) => {
		if (!editable || saving.kind === "saving" || conflict) return;
		setSaving({ kind: "saving" });
		request("files.write", { sessionId, path, text: content, base })
			.then((result) => {
				if (result.kind === "changed") {
					setSaving({ kind: "refused" });
					setReread((old) => old + 1);
					return;
				}
				savedDraft(sessionId, path, content, result.hash);
				// The view is the file as saved, so the change on disk the watcher reports reads as nothing new.
				setView((old) => (old?.kind === "text" ? { ...old, text: content, hash: result.hash } : old));
				setSaving({ kind: "idle" });
			})
			.catch((error: unknown) => {
				setSaving({ kind: "idle" });
				host.report(error);
			});
	};
	const saveDraft = () => {
		const draft = draftOf(sessionId, path);
		if (draft) save(draft.state.doc.toString(), draft.base);
	};
	const keepMine = () => {
		const draft = draftOf(sessionId, path);
		if (draft && text?.hash) keepDraft(sessionId, path, { ...draft, base: text.hash });
		setSaving({ kind: "idle" });
	};
	const reload = () => {
		dropDraft(sessionId, path);
		setSaving({ kind: "idle" });
	};

	return (
		<div className="fview">
			<div className="chg-file fview-head">
				<span className="mono b sm grow ell" title={path}>
					{path}
				</span>
				{copied ? (
					<output className="xs ok nowrap">{t("files.copied")}</output>
				) : (
					view && <span className="xs faint nowrap fview-facts">{viewFacts(view, t)}</span>
				)}
				{text?.head && <span className="badge">{t("files.readOnly")}</span>}
				{edited && <span className="badge b-warn">{t("files.changed")}</span>}
				{onCompare && (
					<button type="button" className="btn sm" onClick={onCompare}>
						{t("changes.comparison")}
					</button>
				)}
				{unsaved && (
					<button
						type="button"
						className="btn sm primary"
						disabled={saving.kind === "saving" || conflict}
						title={t("files.saveHint", { key: window.diffra.platform === "darwin" ? "⌘ S" : "Ctrl S" })}
						onClick={saveDraft}
					>
						{t(saving.kind === "saving" ? "files.saving" : "common.save")}
					</button>
				)}
				<button
					type="button"
					className="btn ghost sm"
					aria-label={t("files.mention")}
					title={t("files.mentionHint")}
					onClick={() => host.mention(mentioned)}
				>
					<AtSign {...ICON} />
					<span className="fview-label">{t("files.mentionShort")}</span>
				</button>
				{remote ? (
					<button
						type="button"
						className="btn ghost sm icon"
						aria-label={t("files.editorMenu")}
						title={t("files.editorMenu")}
						aria-haspopup="menu"
						onClick={(event) =>
							openMenu({ kind: "below", rect: event.currentTarget.getBoundingClientRect(), align: "end" })
						}
					>
						<Ellipsis {...ICON} />
					</button>
				) : (
					<span className="split">
						<button
							type="button"
							className="btn sm"
							aria-label={t("files.openInEditor")}
							title={t("files.openInEditor")}
							onClick={() => openInEditor(marked?.start ?? null)}
						>
							<span className="fview-label">{t("files.openInEditor")}</span>
							<span className="fview-short" aria-hidden="true">
								{t("files.openShort")}
							</span>
						</button>
						<button
							type="button"
							className="btn sm icon"
							aria-label={t("files.editorMenu")}
							title={t("files.editorMenu")}
							aria-haspopup="menu"
							onClick={(event) =>
								openMenu({ kind: "below", rect: event.currentTarget.getBoundingClientRect(), align: "end" })
							}
						>
							<ChevronDown size={13} strokeWidth={1.8} aria-hidden="true" />
						</button>
					</span>
				)}
			</div>
			{conflict && (
				<output className="note warn row files-note">
					<span className="grow">{t("files.changedOnDisk")}</span>
					<button type="button" className="btn sm" onClick={reload}>
						{t("files.reloadFile")}
					</button>
					<button type="button" className="btn ghost sm" onClick={keepMine}>
						{t("files.keepEdits")}
					</button>
				</output>
			)}
			{edited && (
				<output className="note warn row files-note">
					<span className="grow">{t("files.justEdited")}</span>
					<button type="button" className="btn sm" onClick={compareLatest}>
						{t("files.seeChange")}
					</button>
					<button
						type="button"
						className="btn ghost sm"
						onClick={() =>
							updateFilesView(sessionId, (old) => ({
								...old,
								dismissed: new Map(old.dismissed).set(path, edit),
							}))
						}
					>
						{t("common.dismiss")}
					</button>
				</output>
			)}
			{view?.kind === "text" ? (
				<>
					<CodeEditor
						sessionId={sessionId}
						path={path}
						text={view.text}
						base={view.hash ?? ""}
						readOnly={!editable}
						marked={marked}
						scrollTo={target.lines?.start ?? null}
						seq={target.seq}
						onMark={mark}
						onSave={save}
					/>
					{view.head && <p className="xs faint fview-cut">{t("files.firstLines")}</p>}
				</>
			) : (
				<ViewBody
					view={view}
					path={path}
					onEditor={remote ? null : () => openInEditor(null)}
					onHead={() => setHead(true)}
				/>
			)}
			{menu && (
				<Menu
					anchor={menu.anchor}
					label={t("files.editorMenu")}
					onClose={() => setMenu(null)}
					entries={menuEntries(menu.editor)}
				/>
			)}
		</div>
	);
}

type Translate = ReturnType<typeof useT>;

// What the header says beside the path: the kind of a preview and the size of a file without one.
function viewFacts(view: FileView, t: Translate): string {
	switch (view.kind) {
		case "text":
			return view.head ? byteSize(view.size) : "";
		case "large":
			return byteSize(view.size);
		case "image":
			return `${t("files.image")} · ${byteSize(view.size)}`;
		case "pdf":
			return `PDF · ${byteSize(view.size)}`;
		case "document":
			return `${t("files.document")} · ${byteSize(view.size)}`;
		case "sheets":
			return `${t("files.workbook")} · ${byteSize(view.size)}`;
		case "binary":
			return `${t("files.binaryKind")} · ${byteSize(view.size)}`;
		case "missing":
			return "";
	}
}

// A file that is not text, or why it shows nothing (text goes to the editor).
function ViewBody({
	view,
	path,
	onEditor,
	onHead,
}: {
	view: Exclude<FileView, TextView> | null;
	path: string;
	/** Null where no editor of this machine opens the file. */
	onEditor: (() => void) | null;
	onHead: () => void;
}) {
	const t = useT();
	if (!view) return <p className="chg-empty muted">{t("files.reading")}</p>;
	switch (view.kind) {
		case "large":
			return (
				<div className="chg-state">
					<p className="sm">{t("files.tooLarge")}</p>
					<div className="row">
						{onEditor && (
							<button type="button" className="btn sm" onClick={onEditor}>
								{t("files.openInEditor")}
							</button>
						)}
						<button type="button" className="btn ghost sm" onClick={onHead}>
							{t("files.showFirst")}
						</button>
					</div>
				</div>
			);
		case "image":
			return (
				<div className="fview-media">
					<img src={`data:${view.mimeType};base64,${view.data}`} alt={path} />
				</div>
			);
		case "pdf":
			return <PdfView data={view.data} title={path} />;
		case "document":
			return <DocumentView html={view.html} title={path} />;
		case "sheets":
			return <SheetsView sheets={view.sheets} />;
		case "binary":
			return <p className="chg-empty muted">{t("files.binary")}</p>;
		case "missing":
			return <p className="chg-empty muted">{t("files.missing")}</p>;
	}
}

// A PDF in Chromium's viewer, from a blob: URL made here from the bytes main read (the CSP allows blob: frames only).
function PdfView({ data, title }: { data: string; title: string }) {
	const [url, setUrl] = useState<string | null>(null);
	useEffect(() => {
		const bytes = Uint8Array.from(atob(data), (char) => char.charCodeAt(0));
		const made = URL.createObjectURL(new Blob([bytes], { type: "application/pdf" }));
		setUrl(made);
		return () => URL.revokeObjectURL(made);
	}, [data]);
	return url ? <iframe className="fview-pdf" title={title} src={url} /> : null;
}

// A Word document's HTML in a frame with no scripts and no access to the app (sandbox, a blob: URL, and a CSP of its
// own): the document is a file from anywhere, and its converter does not make the HTML safe.
function DocumentView({ html, title }: { html: string; title: string }) {
	const [url, setUrl] = useState<string | null>(null);
	useEffect(() => {
		const page = `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'"><style>${DOCUMENT_CSS}</style><body>${html}</body>`;
		const made = URL.createObjectURL(new Blob([page], { type: "text/html" }));
		setUrl(made);
		return () => URL.revokeObjectURL(made);
	}, [html]);
	return url ? <iframe className="fview-doc" title={title} sandbox="" src={url} /> : null;
}

const DOCUMENT_CSS =
	"body{font:14px/1.6 -apple-system,system-ui,sans-serif;margin:16px 20px;max-width:46em;color:#222;background:#fff}" +
	"img{max-width:100%}table{border-collapse:collapse}td,th{border:1px solid #ccc;padding:4px 8px}p{margin:0 0 .8em}";

// A workbook's sheets as tables, one tab for each.
function SheetsView({ sheets }: { sheets: SheetView[] }) {
	const t = useT();
	const [index, setIndex] = useState(0);
	const sheet = sheets[Math.min(index, sheets.length - 1)];
	if (!sheet) return <p className="chg-empty muted">{t("files.emptyWorkbook")}</p>;
	return (
		<div className="fview-sheets">
			{sheets.length > 1 && (
				<div className="fview-tabs" role="tablist">
					{sheets.map((other, position) => (
						<button
							key={other.name}
							type="button"
							role="tab"
							aria-selected={other === sheet}
							className={other === sheet ? "on" : undefined}
							onClick={() => setIndex(position)}
						>
							{other.name}
						</button>
					))}
				</div>
			)}
			<div className="fview-grid">
				<table>
					<tbody>
						{sheet.rows.map((row, rowIndex) => (
							// biome-ignore lint/suspicious/noArrayIndexKey: rows have no identity but their place
							<tr key={rowIndex}>
								<th scope="row">{rowIndex + 1}</th>
								{row.map((cell, column) => (
									// biome-ignore lint/suspicious/noArrayIndexKey: cells have no identity but their place
									<td key={column}>{cell}</td>
								))}
							</tr>
						))}
					</tbody>
				</table>
			</div>
			{sheet.truncated && <p className="xs faint fview-cut">{t("files.sheetCut")}</p>}
		</div>
	);
}
