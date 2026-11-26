// The languages the file editor (panel/CodeEditor) highlights, by file extension: the same files the transcript's
// code blocks highlight (session/highlight.ts), with CodeMirror's parsers. Shell, PowerShell, TOML and diffs have no
// parser of their own and use CodeMirror's stream modes.
import { css } from "@codemirror/lang-css";
import { go } from "@codemirror/lang-go";
import { html } from "@codemirror/lang-html";
import { javascript } from "@codemirror/lang-javascript";
import { json } from "@codemirror/lang-json";
import { markdown } from "@codemirror/lang-markdown";
import { python } from "@codemirror/lang-python";
import { rust } from "@codemirror/lang-rust";
import { sql } from "@codemirror/lang-sql";
import { yaml } from "@codemirror/lang-yaml";
import { StreamLanguage } from "@codemirror/language";
import { diff } from "@codemirror/legacy-modes/mode/diff";
import { powerShell } from "@codemirror/legacy-modes/mode/powershell";
import { shell } from "@codemirror/legacy-modes/mode/shell";
import { toml } from "@codemirror/legacy-modes/mode/toml";
import type { Extension } from "@codemirror/state";
import { languageOf } from "../session/highlight.ts";

// By the language names of highlight.ts, so both read a file's extension alike.
const LANGUAGES: Record<string, () => Extension> = {
	typescript: () => javascript({ typescript: true }),
	tsx: () => javascript({ typescript: true, jsx: true }),
	javascript: () => javascript({ jsx: true }),
	json: () => json(),
	shellscript: () => StreamLanguage.define(shell),
	powershell: () => StreamLanguage.define(powerShell),
	python: () => python(),
	css: () => css(),
	html: () => html(),
	markdown: () => markdown(),
	yaml: () => yaml(),
	toml: () => StreamLanguage.define(toml),
	diff: () => StreamLanguage.define(diff),
	rust: () => rust(),
	go: () => go(),
	sql: () => sql(),
};

/** The editor's language for a file, by its extension; nothing for files none of them covers. */
export function editorLanguage(path: string): Extension {
	const make = LANGUAGES[languageOf(path) ?? ""];
	return make ? make() : [];
}
