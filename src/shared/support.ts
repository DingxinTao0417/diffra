// Settings › About & updates and Report a problem: the app's version and environment, the agent core's releases,
// the state of an update from the release feed, and a problem report the user reads in full before it leaves.
import type { ToolCheck } from "./onboarding.ts";

/** One release of a changelog: its version, date and what it says, as Markdown. */
export interface Release {
	version: string;
	date: string | null;
	body: string;
}

/** The releases of a Keep a Changelog file, newest first, without Unreleased; at most `limit`. */
export function parseChangelog(text: string, limit: number): Release[] {
	const releases: Release[] = [];
	let current: { version: string; date: string | null; lines: string[] } | null = null;
	const finish = () => {
		if (current)
			releases.push({ version: current.version, date: current.date, body: current.lines.join("\n").trim() });
	};
	for (const line of text.split(/\r?\n/)) {
		const heading = /^## \[([^\]]+)\](?:\s*-\s*(\S+))?/.exec(line);
		if (heading?.[1]) {
			finish();
			current =
				heading[1].toLowerCase() === "unreleased"
					? null
					: { version: heading[1], date: heading[2] ?? null, lines: [] };
			continue;
		}
		current?.lines.push(line);
	}
	finish();
	return releases.slice(0, limit);
}

/** What Settings › About & updates shows besides the update. */
export interface AboutInfo {
	version: string;
	/** The `@diffra-ai/cli` version the app runs sessions with. */
	agentVersion: string;
	agentLicense: string;
	agentDir: string;
	sessionsDir: string;
	tools: ToolCheck[];
	sandbox: { mode: "off" | "read-only" | "workspace-write"; network: boolean; windows: "unelevated" | "elevated" };
	/** The agent core's releases, newest first. */
	releases: Release[];
	/** DIFFRA_OFFLINE is set: nothing is checked over the network. */
	offline: boolean;
}

/** Where an update stands: checked through the release feed, downloaded in the background, installed on restart. */
export type UpdateState =
	/** This build never checks: unpackaged (`npm run dev`, tests), offline mode, or no feed for the platform. */
	| { kind: "unavailable"; reason: "unpackaged" | "offline" | "platform" }
	/** Nothing found yet; `checkedAt` is when the last check ended, in milliseconds since the epoch. */
	| { kind: "idle"; checkedAt: number | null }
	| { kind: "checking" }
	| { kind: "downloading"; version: string; percent: number; notes: string | null }
	| { kind: "ready"; version: string; notes: string | null; date: string | null }
	| { kind: "failed"; message: string; checkedAt: number };

/** What Report a problem offers before a report is built. */
export interface ReportInfo {
	/** The host an upload goes to, as the CLI's `/bug` sends it. */
	host: string;
	/** Uploading needs network: off in offline mode. */
	offline: boolean;
	/** The open sessions a report can be about, newest first, with the model a summary would be written by. */
	sessions: Array<{ id: string; title: string | null; model: string | null }>;
	/** The newest crash the CLI recorded, which the report includes. */
	crash: { at: string; message: string } | null;
	/** Errors the open sessions' extensions reported. */
	extensionErrors: number;
}

/** How a report carries the conversation: the session file's branch, a summary the model wrote, or nothing. */
export type ReportConversation = "transcript" | "summary" | "none";

/** One file of a report, as it is saved into the zip and uploaded. */
export interface ReportFile {
	name: string;
	contentType: string;
	text: string;
}

/** A report built for the user to read before it is saved or sent; main keeps it by its id. */
export interface ReportBundle {
	id: string;
	files: ReportFile[];
}
