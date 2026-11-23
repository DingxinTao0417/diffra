// Code highlighting for transcript code blocks and the Files pane's viewer with shiki. The highlighter is created
// the first time code asks for it, so the first render never waits for it; it knows a bounded set of languages and
// the light and dark themes, and uses the JavaScript regex engine, which needs no WebAssembly under the page's CSP.

import type { CSSProperties } from "react";
import { createHighlighterCore, type HighlighterCore, type ThemedTokenWithVariants } from "shiki/core";
import { createJavaScriptRegexEngine } from "shiki/engine/javascript";
import css from "shiki/langs/css.mjs";
import diff from "shiki/langs/diff.mjs";
import go from "shiki/langs/go.mjs";
import html from "shiki/langs/html.mjs";
import javascript from "shiki/langs/javascript.mjs";
import json from "shiki/langs/json.mjs";
import markdown from "shiki/langs/markdown.mjs";
import powershell from "shiki/langs/powershell.mjs";
import python from "shiki/langs/python.mjs";
import rust from "shiki/langs/rust.mjs";
import shellscript from "shiki/langs/shellscript.mjs";
import sql from "shiki/langs/sql.mjs";
import toml from "shiki/langs/toml.mjs";
import tsx from "shiki/langs/tsx.mjs";
import typescript from "shiki/langs/typescript.mjs";
import yaml from "shiki/langs/yaml.mjs";
import githubDark from "shiki/themes/github-dark.mjs";
import githubLight from "shiki/themes/github-light.mjs";

/** One highlighted line: its tokens with their light and dark colors. */
export type HighlightedLine = Array<{ content: string; light: string | null; dark: string | null }>;

// Fence names the grammars do not list as their own aliases.
const ALIASES: Record<string, string> = { jsx: "tsx", ps1: "powershell", pwsh: "powershell", jsonc: "json" };
// Longer code stays plain: highlighting it would hold up the window for little use.
const MAX_LENGTH = 100_000;

// The viewer highlights a file by its extension, as the language of one of the grammars below.
const EXTENSIONS: Record<string, string> = {
	ts: "typescript",
	mts: "typescript",
	cts: "typescript",
	tsx: "tsx",
	jsx: "tsx",
	js: "javascript",
	mjs: "javascript",
	cjs: "javascript",
	json: "json",
	jsonc: "json",
	sh: "shellscript",
	bash: "shellscript",
	zsh: "shellscript",
	ps1: "powershell",
	psm1: "powershell",
	py: "python",
	css: "css",
	html: "html",
	htm: "html",
	md: "markdown",
	markdown: "markdown",
	yml: "yaml",
	yaml: "yaml",
	toml: "toml",
	diff: "diff",
	patch: "diff",
	rs: "rust",
	go: "go",
	sql: "sql",
};

let highlighter: Promise<HighlighterCore> | undefined;

/** The language a file is highlighted as, by its extension; null for files none of the grammars covers. */
export function languageOf(path: string): string | null {
	const name = path.split("/").at(-1) ?? path;
	const dot = name.lastIndexOf(".");
	return dot > 0 ? (EXTENSIONS[name.slice(dot + 1).toLowerCase()] ?? null) : null;
}

/** The lines of `code` highlighted as `language`, or null for a language the highlighter does not know. */
export async function highlight(code: string, language: string): Promise<HighlightedLine[] | null> {
	if (code.length > MAX_LENGTH) return null;
	highlighter ??= createHighlighterCore({
		themes: [githubLight, githubDark],
		langs: [
			typescript,
			tsx,
			javascript,
			json,
			shellscript,
			powershell,
			python,
			css,
			html,
			markdown,
			yaml,
			toml,
			diff,
			rust,
			go,
			sql,
		],
		engine: createJavaScriptRegexEngine(),
	});
	const ready = await highlighter;
	const lang = ALIASES[language] ?? language;
	if (!ready.getLoadedLanguages().includes(lang)) return null;
	const lines = ready.codeToTokensWithThemes(code, { lang, themes: { light: "github-light", dark: "github-dark" } });
	return lines.map((line) => line.map(toToken));
}

/** A token's colors in both themes as custom properties; the style sheet picks the one of the system's mode. */
export function tokenStyle(token: HighlightedLine[number]): CSSProperties {
	// React types custom properties only through an assertion.
	return { "--hl-light": token.light ?? "inherit", "--hl-dark": token.dark ?? "inherit" } as CSSProperties;
}

function toToken(token: ThemedTokenWithVariants): HighlightedLine[number] {
	return {
		content: token.content,
		light: token.variants.light?.color ?? null,
		dark: token.variants.dark?.color ?? null,
	};
}
