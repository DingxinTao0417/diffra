// A text file in the Files pane's viewer, editable: CodeMirror 6 with line numbers, the file's language, undo and
// redo, find and replace (Ctrl F, ⌘ F on macOS), bracket matching and closing, indentation on Tab, and several
// cursors. The draft lives in file-drafts.ts, so the editor comes back as it was when its tab shows again. A click on
// a line number marks that line and a Shift-click a range, for Mention and the editor; the lines a link points to
// are marked and scrolled to. Ctrl S (⌘ S) saves through `onSave` while the editor has the focus.
import { closeBrackets, closeBracketsKeymap } from "@codemirror/autocomplete";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { bracketMatching, indentOnInput, syntaxHighlighting } from "@codemirror/language";
import { highlightSelectionMatches, search, searchKeymap } from "@codemirror/search";
import {
	Annotation,
	Compartment,
	EditorState,
	type Extension,
	RangeSetBuilder,
	StateEffect,
	StateField,
	type Text,
	Transaction,
} from "@codemirror/state";
import {
	Decoration,
	type DecorationSet,
	drawSelection,
	EditorView,
	highlightActiveLine,
	highlightActiveLineGutter,
	highlightSpecialChars,
	keymap,
	lineNumbers,
	rectangularSelection,
} from "@codemirror/view";
import { classHighlighter } from "@lezer/highlight";
import { useEffect, useRef } from "react";
import type { LineRange } from "../../shared/files.ts";
import { useT } from "../i18n.tsx";
import { editorLanguage } from "./code-languages.ts";
import { draftOf, keepDraft, useDraftBase } from "./file-drafts.ts";

/** What the viewer hands the editor; `text` and `base` are the file as read. */
interface CodeEditorProps {
	sessionId: string;
	path: string;
	text: string;
	base: string;
	/** Read only: the first lines of a file too large to edit. */
	readOnly: boolean;
	marked: LineRange | null;
	/** The line the target names, which scrolls into view once per target. */
	scrollTo: number | null;
	seq: number;
	onMark: (line: number, extend: boolean) => void;
	/** Saves the editor's text over the file read with `base`. */
	onSave: (text: string, base: string) => void;
}

// The marked lines as line decorations, set from the viewer's state.
const setMarked = StateEffect.define<LineRange | null>();
const markedLines = StateField.define<DecorationSet>({
	create: () => Decoration.none,
	update(lines, transaction) {
		let next = lines.map(transaction.changes);
		for (const effect of transaction.effects) {
			if (effect.is(setMarked)) next = markDecorations(transaction.state.doc, effect.value);
		}
		return next;
	},
	provide: (field) => EditorView.decorations.from(field),
});
const MARKED_LINE = Decoration.line({ class: "cm-marked" });
// The file's text put into the editor from disk: not an edit, and not undone by Undo.
const fromDisk = Annotation.define<boolean>();
const NOT_AN_EDIT = { annotations: [fromDisk.of(true), Transaction.addToHistory.of(false)] };

function markDecorations(doc: Text, range: LineRange | null): DecorationSet {
	if (!range) return Decoration.none;
	const builder = new RangeSetBuilder<Decoration>();
	for (let line = range.start; line <= Math.min(range.end, doc.lines); line += 1) {
		const at = doc.line(line).from;
		builder.add(at, at, MARKED_LINE);
	}
	return builder.finish();
}

export function CodeEditor({
	sessionId,
	path,
	text,
	base,
	readOnly,
	marked,
	scrollTo,
	seq,
	onMark,
	onSave,
}: CodeEditorProps) {
	const t = useT();
	const host = useRef<HTMLDivElement>(null);
	const view = useRef<EditorView | null>(null);
	const editable = useRef(new Compartment());
	// Read through refs: the editor's extensions outlive a render.
	const latest = useRef({ onMark, onSave, base });
	latest.current = { onMark, onSave, base };
	const scrolled = useRef<number | null>(null);
	// Null once the edits are saved or thrown away (Reload), when the editor takes the file's text again.
	const draftBase = useDraftBase(sessionId, path);

	// One editor per file; a draft of the file comes back with its text, selection and history.
	// biome-ignore lint/correctness/useExhaustiveDependencies: the file read anew (text, base) is handled below
	useEffect(() => {
		const parent = host.current;
		if (!parent) return;
		const keep = (state: EditorState, saved: Text, from: string) =>
			keepDraft(sessionId, path, { state, saved, base: from });
		const draft = draftOf(sessionId, path);
		const extensions: Extension[] = [
			lineNumbers({
				domEventHandlers: {
					mousedown: (_view, line, event) => {
						if (!(event instanceof MouseEvent)) return false;
						latest.current.onMark(_view.state.doc.lineAt(line.from).number, event.shiftKey);
						return true;
					},
				},
			}),
			highlightActiveLineGutter(),
			highlightSpecialChars(),
			history(),
			drawSelection(),
			EditorState.allowMultipleSelections.of(true),
			rectangularSelection(),
			indentOnInput(),
			syntaxHighlighting(classHighlighter),
			bracketMatching(),
			closeBrackets(),
			highlightActiveLine(),
			highlightSelectionMatches(),
			search({ top: true }),
			markedLines,
			editorLanguage(path),
			EditorState.tabSize.of(4),
			EditorState.phrases.of(phrases(t)),
			editable.current.of(editability(readOnly)),
			keymap.of([
				{
					key: "Mod-s",
					preventDefault: true,
					run: (target) => {
						const current = draftOf(sessionId, path);
						latest.current.onSave(target.state.doc.toString(), current?.base ?? latest.current.base);
						return true;
					},
				},
				...closeBracketsKeymap,
				...defaultKeymap,
				...searchKeymap,
				...historyKeymap,
				indentWithTab,
			]),
			EditorView.contentAttributes.of({ "aria-label": t("files.editorLabel", { file: path }) }),
			EditorView.updateListener.of((update) => {
				if (!update.docChanged || update.transactions.some((each) => each.annotation(fromDisk))) return;
				const current = draftOf(sessionId, path);
				keep(update.state, current?.saved ?? update.startState.doc, current?.base ?? latest.current.base);
			}),
		];
		const state = draft
			? draft.state.update({ effects: StateEffect.reconfigure.of(extensions) }).state
			: EditorState.create({ doc: text, extensions });
		const created = new EditorView({ state, parent });
		view.current = created;
		// A key the editor took (find, save, undo) does not reach the window's own shortcuts too, such as the
		// conversation's find bar; the others (the panes' shortcuts) still do.
		created.dom.addEventListener("keydown", (event) => {
			if (event.defaultPrevented) event.stopPropagation();
		});
		return () => {
			// The state goes into the draft only while it has edits (keepDraft drops it otherwise).
			const current = draftOf(sessionId, path);
			if (current) keep(created.state, current.saved, current.base);
			created.destroy();
			view.current = null;
		};
	}, [sessionId, path]);

	// The file read again without edits here (a change on disk, the edits thrown away): the editor takes its text.
	// With edits it keeps them; the viewer says the file changed and offers to reload it or keep the edits.
	useEffect(() => {
		const editor = view.current;
		if (!editor || draftBase !== null) return;
		if (editor.state.doc.toString() !== text) {
			editor.dispatch({ changes: { from: 0, to: editor.state.doc.length, insert: text }, ...NOT_AN_EDIT });
		}
	}, [text, draftBase]);

	useEffect(() => {
		view.current?.dispatch({ effects: editable.current.reconfigure(editability(readOnly)) });
	}, [readOnly]);

	useEffect(() => {
		view.current?.dispatch({ effects: setMarked.of(marked) });
	}, [marked]);

	// A target's line scrolls into view once, when the target is new: a reload keeps the reader's place.
	useEffect(() => {
		const editor = view.current;
		if (!editor || scrolled.current === seq) return;
		scrolled.current = seq;
		if (scrollTo === null || scrollTo > editor.state.doc.lines) return;
		editor.dispatch({ effects: EditorView.scrollIntoView(editor.state.doc.line(scrollTo).from, { y: "center" }) });
	});

	return <div ref={host} className="fview-editor" />;
}

function editability(readOnly: boolean): Extension {
	return [EditorState.readOnly.of(readOnly), EditorView.editable.of(!readOnly)];
}

// CodeMirror's own words in its search panel and its screen reader lines, in the interface's language.
function phrases(t: ReturnType<typeof useT>): Record<string, string> {
	return {
		Find: t("editor.find"),
		Replace: t("editor.replace"),
		next: t("editor.next"),
		previous: t("editor.previous"),
		all: t("editor.all"),
		"match case": t("editor.matchCase"),
		regexp: t("editor.regexp"),
		"by word": t("editor.byWord"),
		replace: t("editor.replaceOne"),
		"replace all": t("editor.replaceAll"),
		close: t("common.close"),
		"Go to line": t("editor.goToLine"),
		go: t("editor.go"),
	};
}
