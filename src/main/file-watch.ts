// Watches a session's folder for the Files pane with one recursive fs.watch (Windows and macOS watch whole trees
// natively; so does Node on Linux) and turns its stream of events into a few bounded changes: the files that
// changed, collected for a moment and sent together; only git's statuses, when the index or HEAD moved; or a
// reset when too much changed to name (an install, a checkout) or the watcher could not say what changed.
import { watch } from "node:fs";
import type { FilesChange } from "../shared/files.ts";

/** Starts watching a folder: each event's path relative to it (null when the system did not say), and errors. */
export type WatchFolder = (
	folder: string,
	onEvent: (name: string | null) => void,
	onError: (error: Error) => void,
) => { close(): void };

/** fs.watch on the whole tree. */
export const watchFolder: WatchFolder = (folder, onEvent, onError) => {
	const watcher = watch(folder, { recursive: true }, (_type, name) => onEvent(name === null ? null : String(name)));
	watcher.on("error", onError);
	return watcher;
};

export interface FolderWatcherOptions {
	watch: WatchFolder;
	onChange: (change: FilesChange) => void;
}

// Events are collected until the folder has been quiet this long, but never for longer than the second limit,
// so a file written over and over still reloads.
const QUIET_MS = 150;
const MAX_WAIT_MS = 1000;
// More changed files than this in one batch become a reset: windows read what they show again.
const MAX_PATHS = 200;

/** One folder's watcher, started and stopped as windows follow the folder. */
export class FolderWatcher {
	private readonly options: FolderWatcherOptions;
	private watcher: { close(): void } | undefined;
	private readonly paths = new Set<string>();
	private overflow = false;
	private quiet: ReturnType<typeof setTimeout> | undefined;
	private longest: ReturnType<typeof setTimeout> | undefined;

	constructor(options: FolderWatcherOptions) {
		this.options = options;
	}

	/** Whether the folder is watched now; false after the watcher failed. */
	get watching(): boolean {
		return this.watcher !== undefined;
	}

	/** Watches `folder`, after stopping any earlier watch; returns false when the system refused. */
	start(folder: string): boolean {
		this.stop();
		try {
			this.watcher = this.options.watch(
				folder,
				(name) => this.received(name),
				(error) => {
					console.error(`Stopped watching ${folder}`, error);
					this.stop();
					this.options.onChange({ kind: "reset" });
				},
			);
			return true;
		} catch (error) {
			console.error(`Could not watch ${folder}`, error);
			return false;
		}
	}

	/** Stops watching; changes not sent yet are dropped. */
	stop(): void {
		this.watcher?.close();
		this.watcher = undefined;
		clearTimeout(this.quiet);
		clearTimeout(this.longest);
		this.quiet = undefined;
		this.longest = undefined;
		this.paths.clear();
		this.overflow = false;
	}

	private received(name: string | null): void {
		if (name === null) {
			this.overflow = true;
		} else {
			const path = name.replaceAll("\\", "/");
			if (path === ".git" || path.startsWith(".git/")) {
				// git's own files: only the index and HEAD change what the tree shows (staging, commits, checkouts).
				if (path !== ".git/index" && path !== ".git/HEAD") return;
			} else if (!this.overflow) {
				this.paths.add(path);
				if (this.paths.size > MAX_PATHS) {
					this.overflow = true;
					this.paths.clear();
				}
			}
		}
		clearTimeout(this.quiet);
		this.quiet = setTimeout(() => this.flush(), QUIET_MS);
		this.longest ??= setTimeout(() => this.flush(), MAX_WAIT_MS);
	}

	private flush(): void {
		clearTimeout(this.quiet);
		clearTimeout(this.longest);
		this.quiet = undefined;
		this.longest = undefined;
		// Nothing but git's index or HEAD moved when no file is named.
		const change: FilesChange = this.overflow
			? { kind: "reset" }
			: this.paths.size > 0
				? { kind: "changed", paths: [...this.paths] }
				: { kind: "status" };
		this.paths.clear();
		this.overflow = false;
		this.options.onChange(change);
	}
}
