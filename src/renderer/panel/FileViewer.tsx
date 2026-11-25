// The Files pane's viewer of one file, read only: its header (the path, @ Mention into the message box, Copy path,
// Reveal in Explorer or the Finder, Open in editor ▾), "Diffra just edited this file" while the latest turn's edit
// of it is not dismissed, and the file itself: text with line numbers, highlighted as the transcript's code is, the
// lines a link points to marked and scrolled to; an image; a PDF in Chromium's own viewer; or why it shows neither
// (too large, with its first 2,000 lines on request; binary; gone). A click on a line number marks that line, and a
// Shift-click a range, for Mention and the editor.
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { type FileTarget, type FileView, type LineRange, latestEdit, type SheetView } from "../../shared/files.ts";
import type { EditorInfo } from "../../shared/ipc.ts";
import type { TranscriptItem } from "../../shared/session.ts";
import { useT } from "../i18n.tsx";
import { request } from "../request.ts";
import { type HighlightedLine, highlight, languageOf, tokenStyle } from "../session/highlight.ts";
import { byteSize } from "../sizes.ts";
import { Menu, type MenuEntry } from "../ui/Menu.tsx";
import type { PopoverAnchor } from "../ui/Popover.tsx";
import { openChanges } from "./changes-view.ts";
import { updateFilesView, useFilesView } from "./files-view.ts";
import type { PanelHost } from "./Panel.tsx";

// "Copied" shows on Copy path this long.
const COPIED_MS = 1500;

export function FileViewer({
	sessionId,
	target,
	version,
	items,
	remote,
	host,
}: {
	sessionId: string;
	target: FileTarget;
	/** Grows when the file changed on disk: it is read again. */
	version: number;
	/** The session's transcript, for the latest turn's edit of the file. */
	items: TranscriptItem[];
	/** The file is on the session's server: no file manager or editor of this machine opens it. */
	remote: boolean;
	host: PanelHost;
}) {
	const t = useT();
	const path = target.path;
	const [view, setView] = useState<FileView | null>(null);
	const [head, setHead] = useState(false);
	const [marked, setMarked] = useState<LineRange | null>(target.lines);
	const [menu, setMenu] = useState<{ anchor: PopoverAnchor; editor: EditorInfo } | null>(null);
	const [copied, setCopied] = useState(false);
	const dismissed = useFilesView(sessionId).dismissed.get(path);
	const edit = latestEdit(items, path);
	const edited = edit !== null && edit !== dismissed;

	// biome-ignore lint/correctness/useExhaustiveDependencies: a new target (by its number) marks its own lines
	useEffect(() => setMarked(target.lines), [target.seq]);

	// biome-ignore lint/correctness/useExhaustiveDependencies: version says the file changed on disk, to read it again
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
	}, [sessionId, path, head, version, host]);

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
	const openMenu = (anchor: PopoverAnchor) =>
		request("files.editor", { sessionId })
			.then((editor) => setMenu({ anchor, editor }))
			.catch(host.report);
	const preview =
		view?.kind === "image" || view?.kind === "pdf" || view?.kind === "document" || view?.kind === "sheets";
	const menuEntries = (editor: EditorInfo): MenuEntry[] => {
		const entries: MenuEntry[] = [
			{
				kind: "item",
				label: t("files.openInEditor"),
				detail: t(editor.terminal ? "files.editorTerminal" : "files.editorDetail", { command: editor.command }),
				onSelect: () => openInEditor(marked?.start ?? null),
			},
		];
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
		return entries;
	};

	return (
		<div className="fview">
			<div className="chg-file">
				<span className="mono b sm grow ell" title={path}>
					{path}
				</span>
				{view && <span className="xs faint nowrap">{viewFacts(view, t)}</span>}
				<span className="badge">{t("files.readOnly")}</span>
				{edited && <span className="badge b-warn">{t("files.changed")}</span>}
				<button type="button" className="btn ghost sm" onClick={() => host.mention(mentioned)}>
					{t("files.mention")}
				</button>
				<button
					type="button"
					className="btn ghost sm"
					onClick={() =>
						request("files.copyPath", { sessionId, path })
							.then(() => setCopied(true))
							.catch(host.report)
					}
				>
					{copied ? t("files.copied") : t("files.copyPath")}
				</button>
				{!remote && (
					<>
						<button
							type="button"
							className="btn ghost sm"
							onClick={() => request("files.reveal", { sessionId, path }).catch(host.report)}
						>
							{t(window.diffra.platform === "darwin" ? "files.revealFinder" : "files.revealExplorer")}
						</button>
						<span className="split">
							<button type="button" className="btn sm" onClick={() => openInEditor(marked?.start ?? null)}>
								{t("files.openInEditor")}
							</button>
							<button
								type="button"
								className="btn sm icon"
								aria-label={t("files.editorMenu")}
								aria-haspopup="menu"
								onClick={(event) =>
									openMenu({ kind: "below", rect: event.currentTarget.getBoundingClientRect() })
								}
							>
								▾
							</button>
						</span>
					</>
				)}
			</div>
			{edited && (
				<output className="note warn row files-note">
					<span className="grow">{t("files.justEdited")}</span>
					<button
						type="button"
						className="btn sm"
						onClick={() =>
							openChanges(sessionId, { scope: { kind: "last-turn" }, file: path }).catch(host.report)
						}
					>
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
			<ViewBody
				view={view}
				path={path}
				marked={marked}
				scrollTo={target.lines?.start ?? null}
				seq={target.seq}
				onMark={mark}
				onEditor={remote ? null : () => openInEditor(null)}
				onHead={() => setHead(true)}
			/>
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

function ViewBody({
	view,
	path,
	marked,
	scrollTo,
	seq,
	onMark,
	onEditor,
	onHead,
}: {
	view: FileView | null;
	path: string;
	marked: LineRange | null;
	/** The line the target names, which scrolls into view once per target. */
	scrollTo: number | null;
	seq: number;
	onMark: (line: number, extend: boolean) => void;
	/** Null where no editor of this machine opens the file. */
	onEditor: (() => void) | null;
	onHead: () => void;
}) {
	const t = useT();
	if (!view) return <p className="chg-empty muted">{t("files.reading")}</p>;
	switch (view.kind) {
		case "text":
			return (
				<TextView
					text={view.text}
					head={view.head}
					path={path}
					marked={marked}
					scrollTo={scrollTo}
					seq={seq}
					onMark={onMark}
				/>
			);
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

// The text with line numbers, plain until its highlighting is ready (and in languages it has no grammar for).
const TextView = memo(function TextView({
	text,
	head,
	path,
	marked,
	scrollTo,
	seq,
	onMark,
}: {
	text: string;
	head: boolean;
	path: string;
	marked: LineRange | null;
	scrollTo: number | null;
	seq: number;
	onMark: (line: number, extend: boolean) => void;
}) {
	const t = useT();
	const lines = useMemo(() => {
		const all = text.split(/\r?\n/);
		if (all.length > 1 && all.at(-1) === "") all.pop();
		return all;
	}, [text]);
	const [colors, setColors] = useState<HighlightedLine[] | null>(null);
	const targetRow = useRef<HTMLDivElement>(null);
	// A target's line scrolls into view once, when the target is new: a reload after a change on disk keeps the
	// reader's place, and so does a line the reader marks.
	const scrolled = useRef<number | null>(null);

	useEffect(() => {
		setColors(null);
		const language = languageOf(path);
		if (!language) return;
		let live = true;
		highlight(text, language)
			.then((found) => {
				if (live) setColors(found);
			})
			.catch((error: unknown) => console.error("Highlighting failed", error));
		return () => {
			live = false;
		};
	}, [text, path]);

	useLayoutEffect(() => {
		if (scrolled.current === seq) return;
		scrolled.current = seq;
		targetRow.current?.scrollIntoView({ block: "center" });
	});

	return (
		<div className="code fview-code">
			<div className="fview-lines">
				{lines.map((line, index) => {
					const number = index + 1;
					const inRange = marked !== null && number >= marked.start && number <= marked.end;
					const tokens = colors?.[index];
					return (
						<div
							// Lines of one text; their place in it is their identity.
							// biome-ignore lint/suspicious/noArrayIndexKey: see above
							key={index}
							ref={number === scrollTo ? targetRow : undefined}
							className={inRange ? "dl hl" : "dl"}
						>
							<button
								type="button"
								className="n"
								aria-label={t("files.markLine", { line: String(number) })}
								onClick={(event) => onMark(number, event.shiftKey)}
							>
								{number}
							</button>
							<span />
							<span>
								{tokens
									? tokens.map((token, at) => (
											// biome-ignore lint/suspicious/noArrayIndexKey: tokens of one line, in order
											<span key={at} style={tokenStyle(token)}>
												{token.content}
											</span>
										))
									: line}
							</span>
						</div>
					);
				})}
				{head && (
					<div className="dl gap">
						<span className="n">⋯</span>
						<span />
						<span>{t("files.firstLines")}</span>
					</div>
				)}
			</div>
		</div>
	);
});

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
