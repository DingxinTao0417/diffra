// Assistant text as GitHub-flavored markdown. Raw HTML in the text is shown as text, never rendered, and
// links leave the app through the main process's navigation rule (system browser, http and https only).
// Fenced code blocks show as plain text until their highlighting is ready (highlight.ts), and stay plain in
// a language the highlighter does not know.
import { type CSSProperties, useEffect, useState } from "react";
import ReactMarkdown, { type Components, type ExtraProps } from "react-markdown";
import remarkGfm from "remark-gfm";
import { type HighlightedLine, highlight } from "./highlight.ts";

const plugins = [remarkGfm];
const components: Components = { pre: CodeBlock };

export function Markdown({ text }: { text: string }) {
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

// The colors of both themes as custom properties; the style sheet picks the one of the system's mode.
function tokenStyle(token: HighlightedLine[number]): CSSProperties {
	// React types custom properties only through an assertion.
	return { "--hl-light": token.light ?? "inherit", "--hl-dark": token.dark ?? "inherit" } as CSSProperties;
}
