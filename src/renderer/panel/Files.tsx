// The Files pane: the session's folder (a worktree session's worktree) as a tree with git's status beside each file
// and the files git ignores dimmed, folders read as they open; a search over file names (Ctrl P, ⌘ P on macOS) that
// takes the tree's place while it has text; and the viewer of one file. Main keeps the file the viewer shows, so a
// transcript link, Diffra's `show_pane` and a popped-out panel all show the same one; a file Diffra points to while
// the user reads another is offered above the viewer. The folder is watched while the pane shows: the tree and the
// viewer read again what changed on disk. The pane only reads: edits go through Diffra or the user's editor.
import { type KeyboardEvent, type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import type { FilesChange, FilesWatch, FileTarget, FolderListing, TreeEntry } from "../../shared/files.ts";
import { useT } from "../i18n.tsx";
import { request } from "../request.ts";
import { FileViewer } from "./FileViewer.tsx";
import { foldersOf, updateFilesView, useFilesView } from "./files-view.ts";
import { statusBadge } from "./git-text.ts";
import type { PaneProps } from "./Panel.tsx";

// Typing waits this long before searching, so a word costs one search.
const SEARCH_DEBOUNCE_MS = 150;
// Tree rows step in this far per level, past the root's own row.
const INDENT = 14;
const FIRST_INDENT = 20;

export function FilesPane({ sessionId, snapshot, host }: PaneProps) {
	const t = useT();
	const view = useFilesView(sessionId);
	const { file, pointed } = snapshot.files;
	const [watch, setWatch] = useState<FilesWatch | null>(null);
	const [listings, setListings] = useState<ReadonlyMap<string, FolderListing>>(new Map());
	const [results, setResults] = useState<string[] | null>(null);
	// Bumped when the viewer's file changed on disk, so it reads it again.
	const [fileVersion, setFileVersion] = useState(0);
	const search = useRef<HTMLInputElement>(null);
	// Folders being read, so opening one never reads it twice while its listing is on the way.
	const loading = useRef(new Set<string>());
	const mac = window.diffra.platform === "darwin";

	const load = useCallback(
		(folder: string) => {
			loading.current.add(folder);
			request("files.list", { sessionId, path: folder })
				.then((listing) => setListings((old) => new Map(old).set(folder, listing)))
				.catch((error: unknown) => {
					// A folder that went away closes; the root's failure is the pane's.
					if (folder === "") host.report(error);
					setListings((old) => {
						const next = new Map(old);
						next.delete(folder);
						return next;
					});
					updateFilesView(sessionId, (old) => ({ ...old, expanded: without(old.expanded, folder) }));
				})
				.finally(() => loading.current.delete(folder));
		},
		[sessionId, host],
	);

	// What a change on disk reads again: the open folders it touched (all of them for a reset or new statuses), and
	// the viewer's file when it changed. Read through a ref: the stream outlives a render.
	const current = useRef({ expanded: view.expanded, file: file?.path ?? null });
	current.current = { expanded: view.expanded, file: file?.path ?? null };
	const changed = useCallback(
		(change: FilesChange) => {
			const { expanded, file: shown } = current.current;
			const open = ["", ...expanded];
			if (change.kind !== "changed") {
				for (const folder of open) load(folder);
				if (change.kind === "reset") setFileVersion((version) => version + 1);
				return;
			}
			const touched = new Set(change.paths.map((path) => foldersOf(path).at(-1) ?? ""));
			for (const folder of open) if (touched.has(folder)) load(folder);
			if (shown !== null && change.paths.includes(shown)) setFileVersion((version) => version + 1);
		},
		[load],
	);

	useEffect(() => {
		let stop: (() => void) | undefined;
		let disposed = false;
		window.diffra
			.subscribe("files", sessionId, (update) => {
				if (update.kind === "snapshot") setWatch(update.snapshot);
				else changed(update.event);
			})
			.then((unsubscribe) => {
				if (disposed) unsubscribe();
				else stop = unsubscribe;
			})
			.catch(host.report);
		return () => {
			disposed = true;
			stop?.();
		};
	}, [sessionId, changed, host]);

	// The root, and each folder as it opens; the folders around a file the viewer shows open with it.
	useEffect(() => {
		for (const folder of ["", ...view.expanded]) {
			if (!listings.has(folder) && !loading.current.has(folder)) load(folder);
		}
	}, [view.expanded, listings, load]);
	const target = file?.path ?? null;
	useEffect(() => {
		if (target === null) return;
		updateFilesView(sessionId, (old) => {
			const missing = foldersOf(target).filter((folder) => !old.expanded.has(folder));
			return missing.length === 0 ? old : { ...old, expanded: new Set([...old.expanded, ...missing]) };
		});
	}, [sessionId, target]);

	useEffect(() => {
		const query = view.query.trim();
		if (query === "") {
			setResults(null);
			return;
		}
		let live = true;
		const timer = setTimeout(() => {
			request("files.search", { sessionId, query })
				.then((found) => {
					if (live) setResults(found);
				})
				.catch(host.report);
		}, SEARCH_DEBOUNCE_MS);
		return () => {
			live = false;
			clearTimeout(timer);
		};
	}, [sessionId, view.query, host]);

	// Ctrl P (⌘ P) goes to the search while the pane shows.
	useEffect(() => {
		const onKey = (event: globalThis.KeyboardEvent) => {
			const mod = mac ? event.metaKey : event.ctrlKey;
			if (!mod || event.shiftKey || event.altKey || event.key.toLowerCase() !== "p") return;
			event.preventDefault();
			search.current?.focus();
			search.current?.select();
		};
		document.addEventListener("keydown", onKey);
		return () => document.removeEventListener("keydown", onKey);
	}, [mac]);

	const open = (path: string) => request("files.open", { sessionId, path, lines: null }).catch(host.report);
	const toggle = (folder: string) =>
		updateFilesView(sessionId, (old) => ({
			...old,
			expanded: old.expanded.has(folder) ? without(old.expanded, folder) : new Set([...old.expanded, folder]),
		}));
	const setQuery = (query: string) => updateFilesView(sessionId, (old) => ({ ...old, query }));
	const onSearchKey = (event: KeyboardEvent<HTMLInputElement>) => {
		if (event.key === "Escape" && view.query !== "") {
			event.stopPropagation();
			setQuery("");
		} else if (event.key === "Enter" && results?.[0] && !event.nativeEvent.isComposing) {
			open(results[0]);
		}
	};
	const folderName = watch?.folder.split(/[\\/]/).filter(Boolean).at(-1) ?? "";

	const rows = (folder: string, depth: number): ReactNode[] => {
		const listing = listings.get(folder);
		if (!listing) return [];
		const shown = listing.entries.flatMap((entry) => [
			<TreeRow
				key={entry.path}
				entry={entry}
				depth={depth}
				expanded={view.expanded.has(entry.path)}
				picked={entry.path === target}
				onPick={() => (entry.kind === "folder" ? toggle(entry.path) : open(entry.path))}
			/>,
			...(entry.kind === "folder" && view.expanded.has(entry.path) ? rows(entry.path, depth + 1) : []),
		]);
		if (listing.more > 0) {
			shown.push(
				<li key={`${folder}/…`} className="fi xs faint" style={{ paddingLeft: FIRST_INDENT + INDENT * depth }}>
					{t("files.more", { count: String(listing.more) })}
				</li>,
			);
		}
		return shown;
	};

	return (
		<div className="files">
			<div className="files-bar">
				<input
					ref={search}
					className="input"
					aria-label={t("files.search")}
					placeholder={t("files.searchPlaceholder", { key: mac ? "⌘ P" : "Ctrl P" })}
					value={view.query}
					maxLength={300}
					onChange={(event) => setQuery(event.target.value)}
					onKeyDown={onSearchKey}
				/>
				<button
					type="button"
					className="btn ghost sm"
					disabled={view.expanded.size === 0}
					onClick={() => updateFilesView(sessionId, (old) => ({ ...old, expanded: new Set() }))}
				>
					{t("files.collapseAll")}
				</button>
			</div>
			<div className="files-body">
				<div className="files-tree">
					{results ? (
						<ul className="chg-list" aria-label={t("files.results")}>
							{results.map((path) => (
								<li key={path} className={path === target ? "fi on" : "fi"}>
									<button type="button" className="fi-name grow ell" title={path} onClick={() => open(path)}>
										{path.split("/").at(-1)}
										<span className="faint xs"> {foldersOf(path).at(-1) ?? ""}</span>
									</button>
								</li>
							))}
							{results.length === 0 && <li className="fi xs faint">{t("files.noResults")}</li>}
						</ul>
					) : (
						<ul className="chg-list" aria-label={t("files.tree")}>
							<li className="fi">
								<span aria-hidden="true">▾</span>
								<span className="b ell" title={watch?.folder}>
									{folderName}
								</span>
							</li>
							{listings.has("") ? rows("", 0) : <li className="fi xs faint">{t("files.loading")}</li>}
						</ul>
					)}
				</div>
				<div className="files-view">
					{pointed && <PointedNote sessionId={sessionId} pointed={pointed} host={host} />}
					{file ? (
						<FileViewer
							key={file.path}
							sessionId={sessionId}
							target={file}
							version={fileVersion}
							items={snapshot.items}
							host={host}
						/>
					) : (
						<p className="chg-empty muted">{t("files.pick")}</p>
					)}
				</div>
			</div>
			<div className="tool-f">
				<span className="grow" title={t(watch?.watching === false ? "files.notWatching" : "files.footer")}>
					{t(watch?.watching === false ? "files.notWatching" : "files.footer")}
				</span>
			</div>
		</div>
	);
}

function TreeRow({
	entry,
	depth,
	expanded,
	picked,
	onPick,
}: {
	entry: TreeEntry;
	depth: number;
	expanded: boolean;
	picked: boolean;
	onPick: () => void;
}) {
	const t = useT();
	const folder = entry.kind === "folder";
	const badge = entry.status && statusBadge(entry.status);
	const classes = ["fi", picked && "on", (entry.ignored || entry.outside) && "faint"].filter(Boolean).join(" ");
	return (
		<li className={classes} style={{ paddingLeft: FIRST_INDENT + INDENT * depth }}>
			<button
				type="button"
				className="fi-name grow ell"
				title={entry.outside ? t("files.outside") : entry.path}
				aria-expanded={folder && !entry.outside ? expanded : undefined}
				aria-current={picked || undefined}
				disabled={entry.outside}
				onClick={onPick}
			>
				{folder && <span aria-hidden="true">{expanded ? "▾ " : "▸ "}</span>}
				{entry.name}
			</button>
			{badge && (
				<span className={badge.className} title={t(badge.title)}>
					{badge.letter}
				</span>
			)}
		</li>
	);
}

// A file Diffra pointed to while the user read another one here: Show switches the viewer to it.
function PointedNote({
	sessionId,
	pointed,
	host,
}: {
	sessionId: string;
	pointed: FileTarget;
	host: PaneProps["host"];
}) {
	const t = useT();
	const where = pointed.lines ? `${pointed.path}:${pointed.lines.start}` : pointed.path;
	return (
		<output className="note info row files-note">
			<span className="grow ell">{t("files.pointed", { file: where })}</span>
			<button
				type="button"
				className="btn sm"
				onClick={() =>
					request("files.open", { sessionId, path: pointed.path, lines: pointed.lines }).catch(host.report)
				}
			>
				{t("files.show")}
			</button>
			<button
				type="button"
				className="btn ghost sm icon"
				aria-label={t("common.dismiss")}
				onClick={() => request("files.dismissPointer", { sessionId }).catch(host.report)}
			>
				×
			</button>
		</output>
	);
}

function without(set: ReadonlySet<string>, folder: string): ReadonlySet<string> {
	// Closing a folder closes the folders inside it too.
	return new Set([...set].filter((path) => path !== folder && !path.startsWith(`${folder}/`)));
}
