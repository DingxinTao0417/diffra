// Settings › Report a problem in main: what the page offers (the open sessions, the CLI's latest crash, how many
// extension errors), the summary a session's model writes, and the report the user reads in full before anything
// leaves: main keeps the last one built and saves or sends exactly that one. Sending goes to the host the CLI sends
// its reports to, and only when the user presses Send; the end-to-end entry replaces the uploader with a recorder.
import { uuidv7 } from "@diffra-ai/ai";
import type { ModelRuntime, SettingsManager } from "@diffra-ai/cli";
import type { ReportBundle, ReportConversation, ReportFile, ReportInfo } from "../shared/support.ts";
import { clearCrashes, readCrashes, reportFiles } from "./bug-report.ts";
import type { SessionHost } from "./session-host.ts";
import { writeZip } from "./zip.ts";

/** Where reports go. */
export interface ReportUploader {
	/** The host reports go to, which the page names. */
	host: string;
	/** Uploading needs network: offline mode sends nothing. */
	offline(): boolean;
	/** Sends the files, signed with the Radius sign-in's token when there is one; resolves the report's id. */
	upload(files: readonly ReportFile[], token: string | undefined): Promise<{ id: string }>;
}

/** What the page asks a report to carry. */
export interface ReportDraft {
	sessionId: string | null;
	description: string;
	conversation: ReportConversation;
	summary: string | null;
}

// The CLI records each report in the session it is about, as a custom entry of this type.
const REPORT_ENTRY = "diffra.bug-report";
// A summary is one request to the session's model; past this it gives up.
const SUMMARY_TIMEOUT_MS = 120_000;
// The Radius token must stay valid for the upload, as the CLI asks of it.
const TOKEN_VALIDITY_MS = 5 * 60_000;

export interface ProblemReportsOptions {
	agentDir: string;
	desktopVersion: string;
	host: SessionHost;
	/** The app's model runtime, for the Radius sign-in's token. */
	runtime: ModelRuntime;
	/** The user's settings, for a report without a session. */
	globalSettings: () => ReturnType<SettingsManager["getGlobalSettings"]>;
	uploader: ReportUploader;
}

/** Builds, saves and sends problem reports. */
export class ProblemReports {
	private readonly options: ProblemReportsOptions;
	// The report the user read last, which Save and Send act on.
	private last: { bundle: ReportBundle; draft: ReportDraft; crashes: boolean; createdAt: string } | null = null;

	constructor(options: ProblemReportsOptions) {
		this.options = options;
	}

	/** What the page offers before a report is built. */
	info(): ReportInfo {
		const { host, agentDir, uploader } = this.options;
		const crash = readCrashes(agentDir).at(-1);
		return {
			host: uploader.host,
			offline: uploader.offline(),
			sessions: host
				.list()
				.sort((a, b) => b.active - a.active)
				.map((session) => ({
					id: session.id,
					title: session.title,
					model: host.agentSession(session.id).model?.name ?? null,
				})),
			crash: crash ? { at: crash.timestamp, message: crash.message } : null,
			extensionErrors: host
				.issues(null)
				.filter((issue) => issue.kind === "load-error" || issue.kind === "runtime-error").length,
		};
	}

	/** Asks the session's model what went wrong; the transcript goes to the model's provider for this. */
	summarize(sessionId: string, description: string): Promise<string> {
		return this.options.host.agentSession(sessionId).summarizeForBugReport({
			hint: description.trim() || undefined,
			signal: AbortSignal.timeout(SUMMARY_TIMEOUT_MS),
		});
	}

	/** Builds the report for the user to read, and keeps it for Save and Send. */
	build(draft: ReportDraft): ReportBundle {
		if (draft.conversation === "summary" && draft.summary === null) throw new Error("Write the summary first.");
		const { agentDir, desktopVersion, host, globalSettings } = this.options;
		const crashes = readCrashes(agentDir);
		const createdAt = new Date();
		const id = uuidv7();
		const bundle: ReportBundle = {
			id,
			files: reportFiles({
				id,
				createdAt,
				hint: draft.description.trim() || null,
				desktopVersion,
				session: draft.sessionId === null ? null : host.agentSession(draft.sessionId),
				conversation: draft.conversation,
				summary: draft.summary,
				globalSettings: globalSettings(),
				crashes,
			}),
		};
		this.last = { bundle, draft, crashes: crashes.length > 0, createdAt: createdAt.toISOString() };
		return bundle;
	}

	/** Saves the report as a zip where `pick` says; null when the user cancelled. */
	async save(reportId: string, pick: (name: string) => Promise<string | undefined>): Promise<{ file: string } | null> {
		const last = this.report(reportId);
		const file = await pick(`diffra-bug-report-${reportId}.zip`);
		if (!file) return null;
		await writeZip(file, last.bundle.files);
		this.record({ delivery: "zip", path: file });
		return { file };
	}

	/** Sends the report; resolves its id on the server. */
	async send(reportId: string): Promise<{ id: string }> {
		const last = this.report(reportId);
		const { uploader, runtime } = this.options;
		if (uploader.offline()) throw new Error("Uploading needs network; offline mode is on.");
		const token =
			runtime.getProvider("radius") && runtime.getProviderAuthStatus("radius").configured
				? bearer(await runtime.getAuth("radius", { minOAuthValidityMs: TOKEN_VALIDITY_MS }))
				: undefined;
		const sent = await uploader.upload(last.bundle.files, token);
		this.record({ delivery: "upload" });
		return sent;
	}

	private report(reportId: string) {
		if (this.last?.bundle.id !== reportId) throw new Error("Build the report again: this one is no longer kept.");
		return this.last;
	}

	// As the CLI: the session gets an entry saying a report about it went out, and the crashes it carried are cleared.
	private record(delivery: { delivery: "zip"; path: string } | { delivery: "upload" }): void {
		const last = this.last;
		if (!last) return;
		const { draft, bundle } = last;
		if (draft.sessionId !== null && this.options.host.isOpen(draft.sessionId)) {
			this.options.host.agentSession(draft.sessionId).sessionManager.appendCustomEntry(REPORT_ENTRY, {
				id: bundle.id,
				createdAt: last.createdAt,
				hint: draft.description.trim() || null,
				sessionIncluded: draft.conversation === "transcript",
				summaryIncluded: draft.conversation === "summary",
				...delivery,
			});
		}
		if (last.crashes) clearCrashes(this.options.agentDir);
	}
}

// The token of a sign-in, as the CLI reads it for an upload: the API key, else a Bearer authorization header.
function bearer(auth: Awaited<ReturnType<ModelRuntime["getAuth"]>>): string | undefined {
	if (auth?.auth.apiKey) return auth.auth.apiKey;
	const header = Object.entries(auth?.auth.headers ?? {}).find(
		([name]) => name.toLowerCase() === "authorization",
	)?.[1];
	return typeof header === "string" ? /^Bearer\s+(.+)$/i.exec(header)?.[1] : undefined;
}
