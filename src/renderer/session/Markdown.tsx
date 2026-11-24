// Assistant text as GitHub-flavored markdown. Raw HTML in the text is shown as text, never rendered, and
// links leave the app through the main process's navigation rule (system browser, http and https only).
// Where a session provides file links (file-links.ts), a link to a file of its folder and inline code that names
// one with its folder (`src/todo.js:19`) open it in the Files pane at its lines.
// Fenced code blocks have a header (the fence's language, Copy), show as plain text until their highlighting is
// ready (highlight.ts) and stay plain in a language the highlighter does not know; a long one shows its first lines
// until opened. A complete `mermaid` block is a diagram (Diagram.tsx). A table wider than the text scrolls sideways
// in a box of its own. Math is KaTeX's (its stylesheet and fonts bundled): `$$…$$` and `$…$` where the dollars read as
// math delimiters, so prices and shell variables in prose stay text.
import "katex/dist/katex.min.css";
import { type ComponentProps, createContext, useContext, useEffect, useMemo, useState } from "react";
import ReactMarkdown, { type Components, type ExtraProps } from "react-markdown";
import rehypeKatex from "rehype-katex";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import { fileReference } from "../../shared/files.ts";
import { useT } from "../i18n.tsx";
import { CopyButton } from "../ui/CopyButton.tsx";
import { DiagramBlock } from "./Diagram.tsx";
import { FileLinks } from "./file-links.ts";
import { type HighlightedLine, highlight, tokenStyle } from "./highlight.ts";

const plugins = [remarkGfm, remarkMath, dollarsAsText];
const rehypePlugins = [rehypeKatex];

// Whether the text around a code block is still being written, and that text, where a block's end is read.
const Growing = createContext(false);
const Source = createContext("");

/** `growing` says the text still streams: its code blocks show all their lines while they grow. */
export function Markdown({ text, growing = false }: { text: string; growing?: boolean }) {
	const openFile = useContext(FileLinks);
	const components = useMemo<Components>(() => {
		const blocks: Components = { pre: CodeBlock, table: Table, th: Cell, td: Cell };
		if (!openFile) return blocks;
		return {
			...blocks,
			a: ({ node, href, children, ...rest }) => {
				const reference = href ? fileReference(href, "link") : null;
				if (!reference) {
					return (
						<a href={href} {...rest}>
							{children}
						</a>
					);
				}
				// The link's text only: inline code inside it would be a link of its own.
				return (
					<button type="button" className="file-link" title={reference.path} onClick={() => openFile(reference)}>
						{nodeText(node)}
					</button>
				);
			},
			code: ({ node: _node, children, ...rest }) => {
				const reference = typeof children === "string" ? fileReference(children, "code") : null;
				if (!reference) return <code {...rest}>{children}</code>;
				return (
					<button type="button" className="file-link" onClick={() => openFile(reference)}>
						<code>{children}</code>
					</button>
				);
			},
		};
	}, [openFile]);
	return (
		<div className="md">
			<Growing.Provider value={growing}>
				<Source.Provider value={text}>
					<ReactMarkdown remarkPlugins={plugins} rehypePlugins={rehypePlugins} components={components}>
						{text}
					</ReactMarkdown>
				</Source.Provider>
			</Growing.Provider>
		</div>
	);
}

// The parts of a markdown tree this file reads.
interface MarkdownNode {
	type: string;
	value?: string;
	children?: MarkdownNode[];
	position?: { start: { offset?: number }; end: { offset?: number } };
}

/**
 * remark-math reads `$5 and $` in "costs $5 and $10" as math. As the usual delimiter rules say, `$…$` is math only when
 * no space follows the opening dollar or precedes the closing one and no digit follows the closing one; anything else
 * goes back to the text it was. `$$…$$` stays math.
 */
function dollarsAsText() {
	return (tree: MarkdownNode, file: { value: unknown }) => {
		const source = String(file.value);
		const walk = (node: MarkdownNode) => {
			const children = node.children;
			if (!children) return;
			children.forEach((child, index) => {
				walk(child);
				if (child.type !== "inlineMath") return;
				const raw = source.slice(child.position?.start.offset ?? 0, child.position?.end.offset ?? 0);
				const value = child.value ?? "";
				const after = children[index + 1];
				const digitAfter = after?.type === "text" && /^\d/.test(after.value ?? "");
				if (raw.startsWith("$$") || (!/^\s|\s$/.test(value) && value !== "" && !digitAfter)) return;
				children[index] = { type: "text", value: raw };
			});
		};
		walk(tree);
	};
}

// Streaming changes a code block many times a second; it is highlighted once it has been still this long.
const SETTLE_MS = 150;
// A block longer than this shows this many lines until opened.
const FOLD_LINES = 30;

// react-markdown renders a fence as <pre><code class="language-ts">…</code></pre>; the code is read from the tree.
function CodeBlock({ node }: ExtraProps) {
	const t = useT();
	const growing = useContext(Growing);
	const code = node?.children.find((child) => child.type === "element" && child.tagName === "code");
	const element = code?.type === "element" ? code : undefined;
	const text = (element?.children ?? [])
		.map((child) => (child.type === "text" ? child.value : ""))
		.join("")
		.replace(/\n$/, "");
	const classes = element?.properties.className;
	const language = Array.isArray(classes)
		? (classes
				.map(String)
				.find((name) => name.startsWith("language-"))
				?.slice("language-".length) ?? null)
		: null;
	const source = useContext(Source);
	const [lines, setLines] = useState<HighlightedLine[] | null>(null);
	// null follows the default: every line of a block that still grows, the first ones of a long block that is done.
	const [opened, setOpened] = useState<boolean | null>(null);
	const plain = useMemo(() => text.split("\n"), [text]);
	const long = plain.length > FOLD_LINES;
	const folded = long && !(opened ?? growing);

	useEffect(() => {
		setLines(null);
		if (!language) return;
		let current = true;
		const timer = setTimeout(() => {
			highlight(text, language.toLowerCase())
				.then((found) => {
					if (current) setLines(found);
				})
				.catch((error: unknown) => console.error("Highlighting failed", error));
		}, SETTLE_MS);
		return () => {
			current = false;
			clearTimeout(timer);
		};
	}, [text, language]);

	const shown = lines && folded ? lines.slice(0, FOLD_LINES) : lines;
	if (language === "mermaid" && (!growing || fenceClosed(source, node?.position))) return <DiagramBlock text={text} />;
	return (
		<div className="code-box">
			<div className="code-h">
				<span className="code-lang">{language}</span>
				<CopyButton text={text} label={t("code.copy")} />
			</div>
			<pre className="code">
				<code>
					{shown
						? shown.map((line, index) => (
								// Lines of one highlighted text; their place in it is their identity.
								// biome-ignore lint/suspicious/noArrayIndexKey: see above
								<span key={index} className="code-line">
									{line.map((token, at) => (
										// biome-ignore lint/suspicious/noArrayIndexKey: tokens of one line, in order
										<span key={at} style={tokenStyle(token)}>
											{token.content}
										</span>
									))}
									{index < shown.length - 1 && "\n"}
								</span>
							))
						: folded
							? plain.slice(0, FOLD_LINES).join("\n")
							: text}
				</code>
			</pre>
			{long && !growing && (
				<button type="button" className="code-fold" aria-expanded={!folded} onClick={() => setOpened(folded)}>
					{folded ? t("code.showAll", { count: String(plain.length) }) : t("code.showLess")}
				</button>
			)}
		</div>
	);
}

// Whether a fenced block's closing fence has arrived: its last line in the text is a fence of its own.
function fenceClosed(source: string, position: MarkdownNode["position"]): boolean {
	const lines = source
		.slice(position?.start.offset ?? 0, position?.end.offset ?? 0)
		.trimEnd()
		.split("\n");
	return lines.length > 1 && /^ {0,3}(`{3,}|~{3,})\s*$/.test(lines.at(-1) ?? "");
}

// The table in a box that scrolls sideways when the table is wider than the text around it.
function Table({ node: _node, ...rest }: ComponentProps<"table"> & ExtraProps) {
	return (
		<div className="md-table">
			<table {...rest} />
		</div>
	);
}

// A cell keeps the width of its text, up to this many digits' width.
const CELL_MIN_CH = 16;

// A table fits the text around it by wrapping its long cells, but no cell gets narrower than its own text or, for
// a long one, than CELL_MIN_CH: with more columns than fit that way, the table is wider than its box, which scrolls.
// Chinese, Japanese and Korean text breaks between any two characters, so without this a wide table would be
// squeezed into columns a character wide.
function Cell({ node, style, ...rest }: ComponentProps<"td"> & ExtraProps) {
	const text = nodeText(node);
	// East Asian characters are about twice as wide as a digit.
	const width = text.length + (text.match(/[⺀-ￜ]/g)?.length ?? 0);
	const Tag = node?.tagName === "th" ? "th" : "td";
	return <Tag {...rest} style={{ ...style, minWidth: `${Math.min(width, CELL_MIN_CH)}ch` }} />;
}

// The text inside a markdown element, without its formatting.
function nodeText(node: ExtraProps["node"]): string {
	if (!node) return "";
	return node.children
		.map((child) => (child.type === "text" ? child.value : child.type === "element" ? nodeText(child) : ""))
		.join("");
}
