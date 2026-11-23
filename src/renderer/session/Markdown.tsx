// Assistant text as GitHub-flavored markdown. Raw HTML in the text is shown as text, never rendered, and
// links leave the app through the main process's navigation rule (system browser, http and https only).
// Where a session provides file links (file-links.ts), a link to a file of its folder and inline code that names
// one with its folder (`src/todo.js:19`) open it in the Files pane at its lines.
// Fenced code blocks show as plain text until their highlighting is ready (highlight.ts), and stay plain in
// a language the highlighter does not know.
import { useContext, useEffect, useMemo, useState } from "react";
import ReactMarkdown, { type Components, type ExtraProps } from "react-markdown";
import remarkGfm from "remark-gfm";
import { fileReference } from "../../shared/files.ts";
import { FileLinks } from "./file-links.ts";
import { type HighlightedLine, highlight, tokenStyle } from "./highlight.ts";

const plugins = [remarkGfm];

export function Markdown({ text }: { text: string }) {
	const openFile = useContext(FileLinks);
	const components = useMemo<Components>(() => {
		if (!openFile) return { pre: CodeBlock };
		return {
			pre: CodeBlock,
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
			<ReactMarkdown remarkPlugins={plugins} components={components}>
				{text}
			</ReactMarkdown>
		</div>
	);
}

// Streaming changes a code block many times a second; it is highlighted once it has been still this long.
const SETTLE_MS = 150;

// react-markdown renders a fence as <pre><code class="language-ts">…</code></pre>; the code is read from the tree.
function CodeBlock({ node }: ExtraProps) {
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
	const [lines, setLines] = useState<HighlightedLine[] | null>(null);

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

	return (
		<pre className="code">
			<code>
				{lines
					? lines.map((line, index) => (
							// Lines of one highlighted text; their place in it is their identity.
							// biome-ignore lint/suspicious/noArrayIndexKey: see above
							<span key={index} className="code-line">
								{line.map((token, at) => (
									// biome-ignore lint/suspicious/noArrayIndexKey: tokens of one line, in order
									<span key={at} style={tokenStyle(token)}>
										{token.content}
									</span>
								))}
								{index < lines.length - 1 && "\n"}
							</span>
						))
					: text}
			</code>
		</pre>
	);
}

// The text inside a markdown element, without its formatting.
function nodeText(node: ExtraProps["node"]): string {
	if (!node) return "";
	return node.children
		.map((child) => (child.type === "text" ? child.value : child.type === "element" ? nodeText(child) : ""))
		.join("");
}
