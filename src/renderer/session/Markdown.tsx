// Assistant text as GitHub-flavored markdown. Raw HTML in the text is shown as text, never rendered, and
// links leave the app through the main process's navigation rule (system browser, http and https only).
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";

const plugins = [remarkGfm];

export function Markdown({ text }: { text: string }) {
	return (
		<div className="md">
			<ReactMarkdown remarkPlugins={plugins}>{text}</ReactMarkdown>
		</div>
	);
}
