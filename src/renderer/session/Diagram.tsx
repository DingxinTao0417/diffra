// A fenced `mermaid` block of a reply as a diagram, once the block is complete: while it streams it shows as code.
// Its header switches between the diagram and its code and copies the source; a diagram that does not parse shows its
// code with the reason. Mermaid runs in strict mode (its output sanitized, no click handlers, labels as SVG text, not
// HTML) in the app's light or dark theme. Each block renders once per theme and stays cached by its text, so a
// finished reply never renders it again as the conversation changes around it.
import mermaid from "mermaid";
import { useEffect, useState, useSyncExternalStore } from "react";
import { useT } from "../i18n.tsx";
import { CopyButton } from "../ui/CopyButton.tsx";

type Rendered = { kind: "svg"; svg: string } | { kind: "error"; reason: string };
type Theme = "light" | "dark";

// A diagram that does not parse says why in at most this many characters.
const REASON_LIMIT = 200;
// Diagrams kept, by theme and text; the oldest go first.
const KEPT = 50;
const rendered = new Map<string, Promise<Rendered>>();
// Mermaid's configuration is global: renders run one after another, each in the theme it asked for.
let queue: Promise<unknown> = Promise.resolve();
let configured: Theme | null = null;
let next = 0;

function renderDiagram(text: string, theme: Theme): Promise<Rendered> {
	const key = `${theme}\n${text}`;
	const known = rendered.get(key);
	if (known) return known;
	const result = queue.then(() => draw(text, theme));
	queue = result;
	rendered.set(key, result);
	for (const oldest of rendered.keys()) {
		if (rendered.size <= KEPT) break;
		rendered.delete(oldest);
	}
	return result;
}

async function draw(text: string, theme: Theme): Promise<Rendered> {
	if (configured !== theme) {
		mermaid.initialize({
			startOnLoad: false,
			securityLevel: "strict",
			htmlLabels: false,
			theme: theme === "dark" ? "dark" : "default",
			suppressErrorRendering: true,
		});
		configured = theme;
	}
	next += 1;
	try {
		const { svg } = await mermaid.render(`diffra-diagram-${next}`, text);
		return { kind: "svg", svg };
	} catch (error) {
		// Mermaid's parse errors say where on their first line and what it expected on their last.
		const lines = (error instanceof Error ? error.message : String(error))
			.split("\n")
			.map((line) => line.trim())
			.filter((line) => line !== "");
		const reason = [...new Set([lines[0], lines.at(-1)])].join(" ");
		return { kind: "error", reason: reason.length > REASON_LIMIT ? `${reason.slice(0, REASON_LIMIT)}…` : reason };
	}
}

const DARK = "(prefers-color-scheme: dark)";

// The app's theme: Settings › Appearance sets the system's, which the page's color scheme follows.
function useTheme(): Theme {
	return useSyncExternalStore(
		(changed) => {
			const query = window.matchMedia(DARK);
			query.addEventListener("change", changed);
			return () => query.removeEventListener("change", changed);
		},
		() => (window.matchMedia(DARK).matches ? "dark" : "light"),
	);
}

/** A complete `mermaid` block: the diagram, or its code on request or when it does not parse. */
export function DiagramBlock({ text }: { text: string }) {
	const t = useT();
	const theme = useTheme();
	const [diagram, setDiagram] = useState<Rendered | null>(null);
	const [code, setCode] = useState(false);

	useEffect(() => {
		let current = true;
		setDiagram(null);
		renderDiagram(text, theme)
			.then((result) => {
				if (current) setDiagram(result);
			})
			.catch((error: unknown) => console.error("Rendering a diagram failed", error));
		return () => {
			current = false;
		};
	}, [text, theme]);

	const failed = diagram?.kind === "error";
	const showCode = code || failed;
	return (
		<div className="code-box diagram-box">
			<div className="code-h">
				<span className="code-lang">mermaid</span>
				{!failed && (
					<fieldset className="seg" aria-label={t("diagram.view")}>
						<button type="button" aria-pressed={!code} onClick={() => setCode(false)}>
							{t("diagram.diagram")}
						</button>
						<button type="button" aria-pressed={code} onClick={() => setCode(true)}>
							{t("diagram.code")}
						</button>
					</fieldset>
				)}
				<CopyButton text={text} label={t("diagram.copy")} />
			</div>
			{failed && (
				<p className="diagram-error" role="note" title={diagram.reason}>
					{t("diagram.failed", { reason: diagram.reason })}
				</p>
			)}
			{showCode ? (
				<pre className="code">
					<code>{text}</code>
				</pre>
			) : diagram?.kind === "svg" ? (
				<div
					className="diagram"
					role="img"
					aria-label={t("diagram.label")}
					// Mermaid's strict mode sanitizes its SVG (DOMPurify) and binds no handlers; nothing else is inserted.
					// biome-ignore lint/security/noDangerouslySetInnerHtml: see above
					dangerouslySetInnerHTML={{ __html: diagram.svg }}
				/>
			) : (
				<div className="diagram diagram-wait">
					<span className="spin" aria-hidden="true" />
				</div>
			)}
		</div>
	);
}
