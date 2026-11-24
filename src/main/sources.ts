// What the agent read, for the overview card's Sources: the files it read, the pages it opened with the browser
// tools or fetched, the MCP servers whose tools it called and the skills it loaded. Each comes from a transcript
// step as its call ends, so the list grows by one step at a time and the transcript is walked only when a session
// is read from its file.
import { addSource, type Source, type ToolStep, type TranscriptItem } from "../shared/session.ts";

/** What a finished step read, or null for a step that read nothing a session lists. */
export function stepSource(step: ToolStep): Source | null {
	switch (step.kind) {
		case "read":
			return step.path === "" ? null : { kind: "file", path: step.path };
		case "fetch":
			return step.url === "" ? null : { kind: "page", address: step.url.replace(/^https?:\/\//, "") };
		case "browser":
			return step.action === "open" && step.target ? { kind: "page", address: step.target } : null;
		case "dev-server":
			return step.port === null ? null : { kind: "page", address: `localhost:${step.port}` };
		case "mcp":
			return { kind: "mcp", server: step.server };
		case "skill":
			return { kind: "skill", name: step.name };
		default:
			return null;
	}
}

/** What a transcript item read: a tool call that ended well names its source. */
export function itemSource(item: TranscriptItem): Source | null {
	return item.kind === "tool" && item.status === "done" ? stepSource(item.step) : null;
}

/** The sources of a transcript read from its session file, newest first. */
export function sourcesOf(items: TranscriptItem[]): Source[] {
	let sources: Source[] = [];
	for (const item of items) {
		const source = itemSource(item);
		if (source) sources = addSource(sources, source);
	}
	return sources;
}
