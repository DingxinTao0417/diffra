// The session files of the workspaces, which the sidebar lists when no runtime has them open. Reading them
// parses every file, so the list refreshes on demand (at start, when a window gains focus, after changes)
// and keeps no message text; search reads the files again and keeps them for a short while.
import { type SessionInfo, SessionManager } from "@diffra-ai/cli";

/** One session file, with what the sidebar shows of it. */
export interface CatalogEntry {
	id: string;
	path: string;
	cwd: string;
	workspaceId: string;
	title: string | null;
	modified: number;
	messageCount: number;
}

/** A folder sessions run in, with the workspace it belongs to and the folder its sessions are kept in when not the default. */
export interface SessionLocation {
	workspaceId: string;
	cwd: string;
	sessionDir?: string;
}

/** A session that matched a search, with the text around the match when it was in the messages. */
export interface CatalogMatch {
	entry: CatalogEntry;
	excerpt: string | null;
}

// Search reads every file; typing in the palette reuses one read for this long.
const SEARCH_CACHE_MS = 30_000;
const EXCERPT_RADIUS = 40;

/** The listed session files of all workspaces. */
export class SessionCatalog {
	private entries = new Map<string, CatalogEntry>();
	private refreshing: Promise<void> | undefined;
	private refreshedAt = 0;
	private searchCache:
		| { at: number; locations: string; sessions: Array<{ entry: CatalogEntry; text: string }> }
		| undefined;

	/** Every listed session file. */
	list(): CatalogEntry[] {
		return [...this.entries.values()];
	}

	get(id: string): CatalogEntry | undefined {
		return this.entries.get(id);
	}

	/** Drops a session file that was deleted. */
	forget(id: string): void {
		this.entries.delete(id);
		this.searchCache = undefined;
	}

	/** Re-reads the session files of every location; a refresh asked for while one runs waits for it. */
	refresh(locations: SessionLocation[]): Promise<void> {
		this.refreshing ??= this.read(locations).finally(() => {
			this.refreshing = undefined;
		});
		return this.refreshing;
	}

	/** Refreshes unless the last refresh is younger than `maxAgeMs`. */
	refreshIfOlder(locations: SessionLocation[], maxAgeMs: number): Promise<void> | undefined {
		return Date.now() - this.refreshedAt < maxAgeMs ? undefined : this.refresh(locations);
	}

	/** Sessions whose title or messages contain the text (ignoring case), newest first, at most `limit`. */
	async search(text: string, locations: SessionLocation[], limit: number): Promise<CatalogMatch[]> {
		const query = text.trim().toLowerCase();
		if (query === "") return [];
		const sessions = await this.searchable(locations);
		const matches: CatalogMatch[] = [];
		for (const { entry, text: content } of sessions) {
			if (entry.title?.toLowerCase().includes(query)) {
				matches.push({ entry, excerpt: null });
			} else {
				const index = content.toLowerCase().indexOf(query);
				if (index !== -1) matches.push({ entry, excerpt: excerptAround(content, index, query.length) });
			}
			if (matches.length >= limit) break;
		}
		return matches;
	}

	private async read(locations: SessionLocation[]): Promise<void> {
		const entries = new Map<string, CatalogEntry>();
		for (const { info, workspaceId } of await listAll(locations)) {
			entries.set(info.id, toEntry(info, workspaceId));
		}
		this.entries = entries;
		this.refreshedAt = Date.now();
	}

	private async searchable(locations: SessionLocation[]): Promise<Array<{ entry: CatalogEntry; text: string }>> {
		// Kept for the locations it read: the palette's workspace choice or an archived project asks for others.
		const key = JSON.stringify(locations);
		if (this.searchCache?.locations === key && Date.now() - this.searchCache.at < SEARCH_CACHE_MS) {
			return this.searchCache.sessions;
		}
		const sessions = (await listAll(locations))
			.map(({ info, workspaceId }) => ({ entry: toEntry(info, workspaceId), text: info.allMessagesText }))
			.sort((a, b) => b.entry.modified - a.entry.modified);
		this.searchCache = { at: Date.now(), locations: key, sessions };
		return sessions;
	}
}

async function listAll(locations: SessionLocation[]): Promise<Array<{ info: SessionInfo; workspaceId: string }>> {
	const found: Array<{ info: SessionInfo; workspaceId: string }> = [];
	for (const { workspaceId, cwd, sessionDir } of locations) {
		for (const info of await SessionManager.list(cwd, sessionDir)) found.push({ info, workspaceId });
	}
	return found;
}

function toEntry(info: SessionInfo, workspaceId: string): CatalogEntry {
	return {
		id: info.id,
		path: info.path,
		cwd: info.cwd,
		workspaceId,
		title: info.name ?? (info.firstMessage.trim() === "" ? null : firstLine(info.firstMessage)),
		modified: info.modified.getTime(),
		messageCount: info.messageCount,
	};
}

// The interface caps titles; the sidebar shows one line.
const TITLE_LIMIT = 80;

/** The first line of a text, cut to what a sidebar row shows. */
export function firstLine(text: string): string {
	const line = text.trim().split("\n")[0] ?? "";
	return line.length > TITLE_LIMIT ? `${line.slice(0, TITLE_LIMIT)}…` : line;
}

function excerptAround(text: string, index: number, length: number): string {
	const start = Math.max(0, index - EXCERPT_RADIUS);
	const end = Math.min(text.length, index + length + EXCERPT_RADIUS);
	const middle = text.slice(start, end).replace(/\s+/g, " ").trim();
	return `${start > 0 ? "…" : ""}${middle}${end < text.length ? "…" : ""}`;
}
