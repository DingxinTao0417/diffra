// The Files tab: the session's folder (a worktree session's worktree) as a tree with git's status beside each file
// and the files git ignores dimmed, folders read as they open, under a row with the folder's path, Refresh, Search
// and Collapse all; the search over file names (Ctrl P, ⌘ P on macOS) takes the tree's place while it has text. A
// file opens in a tab of its own (`FilePane`, around the viewer): main keeps the open files, so a transcript link,
// Diffra's `show_pane` and a popped-out panel all show the same ones. The folder is watched while a tab of either
// kind shows: the tree and the viewer read again what changed on disk. Both only read: edits go through Diffra or
// the user's editor.
import { ChevronsDownUp, RotateCw, Search } from "lucide-react";
import { type KeyboardEvent, type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import type { FilesChange, FilesWatch, FileTarget, FolderListing, TreeEntry } from "../../shared/files.ts";
import { useT } from "../i18n.tsx";
import { request } from "../request.ts";
import { FileComparison } from "./FileComparison.tsx";
import { FileViewer } from "./FileViewer.tsx";
import { foldersOf, updateFilesView, useFilesView } from "./files-view.ts";
import { statusBadge } from "./git-text.ts";
import type { PaneProps } from "./Panel.tsx";

// Typing waits this long before searching, so a word costs one search.
const SEARCH_DEBOUNCE_MS = 150;
// Tree rows step in this far per level.
const INDENT = 14;
const FIRST_INDENT = 6;
const ICON = { size: 15, strokeWidth: 1.7, "aria-hidden": true } as const;

export function FilesPane({ sessionId, snapshot, workspace, host }: PaneProps) {
	const t = useT();
	const view = useFilesView(sessionId);
	// The file opened last: the tree marks it and opens the folders around it.
	const target = snapshot.files.open.at(-1)?.path ?? null;
	const [listings, setListings] = useState<ReadonlyMap<string, FolderListing>>(new Map());
	const [results, setResults] = useState<string[] | null>(null);
	// The search box takes the path's place while it is asked for or has text.
	const [searching, setSearching] = useState(false);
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

	// What a change on disk reads again: the open folders it touched (all of them for a reset or new statuses).
	const watch = useFilesWatch(sessionId, host.report, (change) => {
		const open = ["", ...view.expanded];
		if (change.kind !== "changed") {
			for (const folder of open) load(folder);
			return;
		}
		const touched = new Set(change.paths.map((path) => foldersOf(path).at(-1) ?? ""));
		for (const folder of open) if (touched.has(folder)) load(folder);
	});

	// The root, and each folder as it opens; the folders around the file opened last open with it.
	useEffect(() => {
		for (const folder of ["", ...view.expanded]) {
			if (!listings.has(folder) && !loading.current.has(folder)) load(folder);
		}
	}, [view.expanded, listings, load]);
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

	// Ctrl P (⌘ P) goes to the search while the tab shows.
	useEffect(() => {
		const onKey = (event: globalThis.KeyboardEvent) => {
			const mod = mac ? event.metaKey : event.ctrlKey;
			if (!mod || event.shiftKey || event.altKey || event.key.toLowerCase() !== "p") return;
			event.preventDefault();
			setSearching(true);
			search.current?.select();
		};
		document.addEventListener("keydown", onKey);
		return () => document.removeEventListener("keydown", onKey);
	}, [mac]);
	useEffect(() => {
		if (searching) search.current?.focus();
	}, [searching]);

	const open = (path: string) => request("files.open", { sessionId, path, lines: null }).catch(host.report);
	const toggle = (folder: string) =>
		updateFilesView(sessionId, (old) => ({
			...old,
			expanded: old.expanded.has(folder) ? without(old.expanded, folder) : new Set([...old.expanded, folder]),
		}));
	const setQuery = (query: string) => updateFilesView(sessionId, (old) => ({ ...old, query }));
	const onSearchKey = (event: KeyboardEvent<HTMLInputElement>) => {
		if (event.key === "Escape") {
			// Escape here empties the search, then puts the path back; it answers no decision the session waits for.
			event.stopPropagation();
			if (view.query === "") setSearching(false);
			setQuery("");
		} else if (event.key === "Enter" && results?.[0] && !event.nativeEvent.isComposing) {
			open(results[0]);
		}
	};
	const folder = watch?.folder.replace(/[\\/]+$/, "") ?? "";
	// Where the folder's own name starts in its path: the path is faint, the name is not.
	const nameAt = folder.search(/[^\\/]*$/);

	const rows = (parent: string, depth: number): ReactNode[] => {
		const listing = listings.get(parent);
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
				<li key={`${parent}/…`} className="fi xs faint" style={{ paddingLeft: FIRST_INDENT + INDENT * depth }}>
					{t("files.more", { count: String(listing.more) })}
				</li>,
			);
		}
		return shown;
	};

	return (
		<div className="files">
			<div className="files-bar">
				{searching || view.query !== "" ? (
					<input
						ref={search}
						className="input grow"
						aria-label={t("files.search")}
						placeholder={t("files.searchPlaceholder", { key: mac ? "⌘ P" : "Ctrl P" })}
						value={view.query}
						maxLength={300}
						onChange={(event) => setQuery(event.target.value)}
						onFocus={() => setSearching(true)}
						onBlur={() => setSearching(false)}
						onKeyDown={onSearchKey}
					/>
				) : (
					<span className="files-path grow ell" title={folder}>
						{folder.slice(0, nameAt)}
						<span className="files-name">{folder.slice(nameAt)}</span>
					</span>
				)}
				<button
					type="button"
					className="bar-icon"
					aria-label={t("files.refresh")}
					title={t("files.refresh")}
					onClick={() => {
						for (const each of ["", ...view.expanded]) load(each);
					}}
				>
					<RotateCw {...ICON} />
				</button>
				<button
					type="button"
					className="bar-icon"
					aria-label={t("files.searchOpen")}
					title={t("files.searchPlaceholder", { key: mac ? "⌘ P" : "Ctrl P" })}
					onClick={() => setSearching(true)}
				>
					<Search {...ICON} />
				</button>
				<button
					type="button"
					className="bar-icon"
					aria-label={t("files.collapseAll")}
					title={t("files.collapseAll")}
					disabled={view.expanded.size === 0}
					onClick={() => updateFilesView(sessionId, (old) => ({ ...old, expanded: new Set() }))}
				>
					<ChevronsDownUp {...ICON} />
				</button>
			</div>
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
						{listings.has("") ? rows("", 0) : <li className="fi xs faint">{t("files.loading")}</li>}
					</ul>
				)}
			</div>
			<WatchNote watch={watch} remote={workspace?.remote != null} />
		</div>
	);
}

/** A file's tab: the viewer of one open file, which reads the file again when it changes on disk. */
export function FilePane(props: PaneProps & { target: FileTarget }) {
	const { sessionId, snapshot, workspace, host, target } = props;
	const comparing = target.comparison && target.mode !== "file";
	const mode = (mode: "file" | "comparison") =>
		request("files.comparisonMode", { sessionId, path: target.path, mode }).catch(host.report);
	// Bumped when the file changed on disk, so the viewer reads it again.
	const [version, setVersion] = useState(0);
	const watch = useFilesWatch(sessionId, host.report, (change) => {
		if (
			change.kind === "reset" ||
			(target.comparison?.source.kind === "git" && change.kind === "status") ||
			(change.kind === "changed" && change.paths.includes(target.path))
		) {
			setVersion((old) => old + 1);
		}
	});
	return (
		<div className="files">
			{comparing && target.comparison ? (
				<FileComparison
					key={target.seq}
					{...props}
					path={target.path}
					comparison={target.comparison}
					version={version}
					onEdit={() => mode("file")}
				/>
			) : (
				<>
					<FileViewer
						sessionId={sessionId}
						target={target}
						onCompare={target.comparison ? () => mode("comparison") : undefined}
						version={version}
						items={snapshot.items}
						remote={workspace?.remote != null}
						host={host}
					/>
					<WatchNote watch={watch} remote={workspace?.remote != null} />
				</>
			)}
		</div>
	);
}

// Follows the session folder's changes on disk while the tab shows (main watches the folder only then); returns
// the folder and whether main can watch it, once main said.
function useFilesWatch(
	sessionId: string,
	report: (error: unknown) => void,
	onChange: (change: FilesChange) => void,
): FilesWatch | null {
	const [watch, setWatch] = useState<FilesWatch | null>(null);
	// Read through a ref: the stream outlives a render.
	const changed = useRef(onChange);
	changed.current = onChange;

	useEffect(() => {
		let stop: (() => void) | undefined;
		let disposed = false;
		window.diffra
			.subscribe("files", sessionId, (update) => {
				if (update.kind === "snapshot") setWatch(update.snapshot);
				else changed.current(update.event);
			})
			.then((unsubscribe) => {
				if (disposed) unsubscribe();
				else stop = unsubscribe;
			})
			.catch(report);
		return () => {
			disposed = true;
			stop?.();
		};
	}, [sessionId, report]);
	return watch;
}

// What reloads by itself and what Open in editor starts, under the tree and under a file. A folder on a server has
// neither (no watcher, and no editor of this machine opens its files), so it has no note.
function WatchNote({ watch, remote }: { watch: FilesWatch | null; remote: boolean }) {
	const t = useT();
	if (remote) return null;
	const note = t(watch?.watching === false ? "files.notWatching" : "files.footer");
	return (
		<div className="tool-f">
			<span className="grow" title={note}>
				{note}
			</span>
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

function without(set: ReadonlySet<string>, folder: string): ReadonlySet<string> {
	// Closing a folder closes the folders inside it too.
	return new Set([...set].filter((path) => path !== folder && !path.startsWith(`${folder}/`)));
}
