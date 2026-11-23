// The app's own updates: electron-updater with the generic provider against the release feed
// (`update.diffra.dev/win/` and `/mac/`, design §11). The Updater checks at start and every few hours while
// automatic checks are on, downloads what it finds in the background, and installs it when the user restarts. An
// unpackaged build (`npm run dev`, the tests) and offline mode never check the real feed; the end-to-end entry gives
// the Updater a client of its own.
import electronUpdater, { type ProgressInfo } from "electron-updater";
import type { UpdateState } from "../shared/support.ts";

/** An update the feed offers: its version, its release notes as text, and its date. */
export interface UpdateFound {
	version: string;
	notes: string | null;
	date: string | null;
}

/** What the Updater asks of the feed and the installer. */
export interface UpdateClient {
	/** The newer version the feed offers, or null when this one is the newest. */
	check(): Promise<UpdateFound | null>;
	/** Downloads the update `check` found, reporting how far it is in percent. */
	download(onProgress: (percent: number) => void): Promise<void>;
	/** Quits the app and runs the downloaded installer. */
	install(): void;
}

/** The release feed of each platform with one. */
export const UPDATE_FEEDS: Partial<Record<NodeJS.Platform, string>> = {
	win32: "https://update.diffra.dev/win/",
	darwin: "https://update.diffra.dev/mac/",
};

/** Checks, downloads and installs updates through a client, and tells `onChange` where it stands. */
export class Updater {
	private readonly client: UpdateClient | null;
	private readonly onChange: (state: UpdateState) => void;
	private current: UpdateState;
	private timer: ReturnType<typeof setInterval> | undefined;

	/** Without a client the Updater stays unavailable for `reason`. */
	constructor(
		client: UpdateClient | null,
		reason: "unpackaged" | "offline" | "platform",
		onChange: (state: UpdateState) => void,
	) {
		this.client = client;
		this.onChange = onChange;
		this.current = client ? { kind: "idle", checkedAt: null } : { kind: "unavailable", reason };
	}

	get state(): UpdateState {
		return this.current;
	}

	/** Checks the feed; a newer version downloads at once. Does nothing while a check or download goes on. */
	async check(now = Date.now): Promise<void> {
		const client = this.client;
		const busy = this.current.kind === "checking" || this.current.kind === "downloading";
		if (!client || busy || this.current.kind === "ready") return;
		this.change({ kind: "checking" });
		let found: UpdateFound | null;
		try {
			found = await client.check();
		} catch (error) {
			this.change({ kind: "failed", message: messageOf(error), checkedAt: now() });
			return;
		}
		if (!found) {
			this.change({ kind: "idle", checkedAt: now() });
			return;
		}
		const update = found;
		this.change({ kind: "downloading", version: update.version, percent: 0, notes: update.notes });
		try {
			await client.download((percent) =>
				this.change({ kind: "downloading", version: update.version, percent, notes: update.notes }),
			);
		} catch (error) {
			this.change({ kind: "failed", message: messageOf(error), checkedAt: now() });
			return;
		}
		this.change({ kind: "ready", version: update.version, notes: update.notes, date: update.date });
	}

	/** Installs the downloaded update; the app quits. */
	install(): void {
		if (this.current.kind !== "ready") throw new Error("No update is ready to install.");
		this.client?.install();
	}

	/** Checks now and then every `intervalMs` while `enabled()` says so. */
	startAutomatic(enabled: () => boolean, intervalMs: number): void {
		if (!this.client) return;
		const tick = () => {
			if (enabled()) this.check().catch((error: unknown) => console.error("The update check failed", error));
		};
		tick();
		this.timer = setInterval(tick, intervalMs);
	}

	stop(): void {
		clearInterval(this.timer);
	}

	private change(state: UpdateState): void {
		this.current = state;
		this.onChange(state);
	}
}

/** The client of a packaged app: electron-updater with the generic provider at `feed`. */
export function electronUpdaterClient(feed: string): UpdateClient {
	const { autoUpdater } = electronUpdater;
	// The Updater decides when to download; an update that is ready installs when the app quits.
	autoUpdater.autoDownload = false;
	autoUpdater.autoInstallOnAppQuit = true;
	autoUpdater.setFeedURL({ provider: "generic", url: feed });
	return {
		async check() {
			const result = await autoUpdater.checkForUpdates();
			if (!result?.isUpdateAvailable) return null;
			const info = result.updateInfo;
			return { version: info.version, notes: notesText(info.releaseNotes), date: info.releaseDate || null };
		},
		async download(onProgress) {
			const listener = (progress: ProgressInfo) => onProgress(Math.round(progress.percent));
			autoUpdater.on("download-progress", listener);
			try {
				await autoUpdater.downloadUpdate();
			} finally {
				autoUpdater.off("download-progress", listener);
			}
		},
		install() {
			autoUpdater.quitAndInstall();
		},
	};
}

// The feed's release notes: text, or one note per version when the feed lists them.
function notesText(notes: string | Array<{ version: string; note: string | null }> | null | undefined): string | null {
	if (!notes) return null;
	if (typeof notes === "string") return notes;
	return notes.map(({ version, note }) => `${version}: ${note ?? ""}`).join("\n");
}

function messageOf(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}
