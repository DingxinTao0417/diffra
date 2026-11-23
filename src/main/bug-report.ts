// Report a problem: the files of a report as the CLI's `/bug` builds them (report.json with the versions, the system,
// the model and provider without keys, the extensions and the redacted settings; diagnostics.json with the failed
// replies and the CLI's crash records; the session's branch or a summary when the user includes one), and where
// they go: a zip the user saves, or an upload to the host the CLI sends reports to. The SDK keeps these pieces
// internal (C46), so they are repeated here in the CLI's format and with its redaction rules.
import { readFileSync, rmSync } from "node:fs";
import { arch, platform, release, version } from "node:os";
import { join } from "node:path";
import { DEFAULT_RADIUS_GATEWAY, normalizeRadiusGatewayUrl } from "@diffra-ai/ai/providers/radius-config";
import {
	type AgentSession,
	CURRENT_SESSION_VERSION,
	type Extension,
	type SessionManager,
	type SettingsManager,
	VERSION,
} from "@diffra-ai/cli";
import type { ReportConversation, ReportFile } from "../shared/support.ts";

type Settings = ReturnType<SettingsManager["getGlobalSettings"]>;

/** A crash the CLI recorded in `<agent dir>/crashes.json`. */
export interface CrashRecord {
	timestamp: string;
	version?: string;
	kind?: string;
	message: string;
	stack?: string | null;
	sessionFile?: string | null;
	cwd?: string;
	notified?: boolean;
}

/** What one report is made of. */
export interface ReportInput {
	id: string;
	createdAt: Date;
	hint: string | null;
	desktopVersion: string;
	/** The open session the report is about; null for a report about the app alone. */
	session: AgentSession | null;
	conversation: ReportConversation;
	/** The summary the user kept, for a report that carries one. */
	summary: string | null;
	/** The user's settings, for a report without a session. */
	globalSettings: Settings;
	crashes: CrashRecord[];
}

const SCHEMA_VERSION = 1;
const REDACTED = "<redacted>";
// As the CLI's report: keys whose values may hold credentials.
const SENSITIVE_KEY = /(?:^|[-_])(api[-_]?key|secret|token|password|passwd|credential|authorization|cookie)(?:$|[-_])/i;

/** The report's files: report.json and diagnostics.json, and session.jsonl or summary.md when it carries them. */
export function reportFiles(input: ReportInput): ReportFile[] {
	const files: ReportFile[] = [
		{ name: "report.json", contentType: "application/json", text: json(reportMetadata(input)) },
		{ name: "diagnostics.json", contentType: "application/json", text: json(reportDiagnostics(input)) },
	];
	if (input.session && input.conversation === "transcript") {
		files.push({
			name: "session.jsonl",
			contentType: "application/x-ndjson",
			text: sessionBranch(input.session.sessionManager, input.createdAt),
		});
	}
	if (input.conversation === "summary" && input.summary !== null) {
		const summary = input.summary.endsWith("\n") ? input.summary : `${input.summary}\n`;
		files.push({ name: "summary.md", contentType: "text/markdown", text: summary });
	}
	return files;
}

/** Strips credentials and secret-looking query parameters from a URL; other text stays as it is. */
export function redactUrl(value: string): string {
	const nested = /^([a-z][a-z0-9+.-]*:)([a-z][a-z0-9+.-]*:\/\/.*)$/i.exec(value);
	if (nested?.[1] && nested[2]) return `${nested[1]}${redactUrl(nested[2])}`;
	let url: URL;
	try {
		url = new URL(value);
	} catch {
		return value;
	}
	let changed = false;
	if (url.username || url.password) {
		url.username = "";
		url.password = "";
		changed = true;
	}
	for (const key of [...url.searchParams.keys()]) {
		if (!sensitive(key)) continue;
		url.searchParams.set(key, REDACTED);
		changed = true;
	}
	return changed ? url.toString() : value;
}

/** A copy of a JSON value with the values of credential-like keys replaced and URLs redacted. */
export function redactJson(value: unknown): unknown {
	if (value === undefined) return undefined;
	return JSON.parse(
		JSON.stringify(value, (key, child: unknown) => {
			if (child !== null && child !== undefined && sensitive(key)) return REDACTED;
			return typeof child === "string" ? redactUrl(child) : child;
		}),
	);
}

/** The crashes the CLI recorded; none when the file is missing or unreadable. */
export function readCrashes(agentDir: string): CrashRecord[] {
	let parsed: unknown;
	try {
		parsed = JSON.parse(readFileSync(join(agentDir, "crashes.json"), "utf8"));
	} catch {
		return [];
	}
	// Trust boundary: the CLI writes the file, but it is a file on disk.
	if (!Array.isArray(parsed)) return [];
	return parsed.filter(
		(record): record is CrashRecord =>
			typeof record === "object" &&
			record !== null &&
			typeof record.timestamp === "string" &&
			typeof record.message === "string",
	);
}

/** Forgets the recorded crashes once a report carried them, as the CLI does. */
export function clearCrashes(agentDir: string): void {
	rmSync(join(agentDir, "crashes.json"), { force: true });
}

/** The host uploads go to: the Radius gateway, or `DIFFRA_RADIUS_GATEWAY` as the CLI reads it. */
export function reportGateway(): string {
	return normalizeRadiusGatewayUrl(process.env.DIFFRA_RADIUS_GATEWAY ?? DEFAULT_RADIUS_GATEWAY);
}

/** Uploads a report as multipart form data, as the CLI does; resolves the report's id on the server. */
export async function uploadReport(
	files: readonly ReportFile[],
	gateway: string,
	token: string | undefined,
	signal: AbortSignal,
): Promise<{ id: string }> {
	const body = new FormData();
	for (const file of files) body.append(file.name, new Blob([file.text], { type: file.contentType }), file.name);
	const response = await fetch(new URL("/v1/bug-reports", gateway), {
		method: "POST",
		headers: token ? { Authorization: `Bearer ${token}` } : undefined,
		body,
		signal,
	});
	// Trust boundary: the server's answer.
	const answer: unknown = await response.json().catch(() => null);
	if (response.ok && typeof answer === "object" && answer !== null && "bug_report" in answer) {
		const report = answer.bug_report;
		if (typeof report === "object" && report !== null && "id" in report && typeof report.id === "string") {
			return { id: report.id };
		}
	}
	const detail =
		typeof answer === "object" && answer !== null && "description" in answer && typeof answer.description === "string"
			? answer.description
			: null;
	throw new Error(`Upload failed: ${detail ?? (response.statusText || String(response.status))}`);
}

function reportMetadata(input: ReportInput) {
	const session = input.session;
	const model = session?.model;
	const provider = model ? session.modelRuntime.getProvider(model.provider) : undefined;
	const loaded = session?.resourceLoader.getExtensions();
	const included = session !== null && input.conversation === "transcript";
	return {
		schemaVersion: SCHEMA_VERSION,
		id: input.id,
		createdAt: input.createdAt.toISOString(),
		hint: input.hint,
		environment: reportEnvironment(input.desktopVersion),
		session: {
			id: session?.sessionId ?? null,
			included,
			summaryIncluded: input.conversation === "summary" && input.summary !== null,
			messageCount: session?.messages.length ?? 0,
			...(included ? { cwd: session.sessionManager.getCwd() } : {}),
		},
		model: model ? describeModel(model) : null,
		provider:
			session && provider
				? {
						id: provider.id,
						name: provider.name,
						baseUrl: provider.baseUrl ? redactUrl(provider.baseUrl) : null,
						headerNames: Object.keys(provider.headers ?? {}).sort(),
						authTypes: [...(provider.auth.apiKey ? ["api_key"] : []), ...(provider.auth.oauth ? ["oauth"] : [])],
						authStatus: session.modelRuntime.getProviderAuthStatus(provider.id),
						usingOAuth: session.modelRuntime.isUsingOAuth(provider.id),
						registeredByExtension: session.modelRuntime.getRegisteredProviderIds().includes(provider.id),
					}
				: null,
		thinkingLevel: session?.thinkingLevel ?? null,
		extensions: (loaded?.extensions ?? []).map(describeExtension),
		extensionErrors: (loaded?.errors ?? []).map(({ path, error }) => ({ path, error })),
		settings: {
			global: redactSettings(session ? session.settingsManager.getGlobalSettings() : input.globalSettings),
			project: session ? redactSettings(session.settingsManager.getProjectSettings()) : {},
		},
	};
}

// Where the report was made; the names of DIFFRA_ variables help diagnose a setup, their values never leave.
function reportEnvironment(desktopVersion: string) {
	return {
		version: VERSION,
		userAgent: `Diffra-Desktop/${desktopVersion}`,
		runtime: `electron/${process.versions.electron ?? "unknown"} node/${process.version}`,
		platform: platform(),
		arch: arch(),
		osRelease: release(),
		osVersion: version(),
		shell: process.env.SHELL?.split(/[\\/]/).pop() || null,
		terminal: null,
		desktop: { version: desktopVersion },
		diffraEnvironmentVariables: Object.keys(process.env)
			.filter((name) => name.startsWith("DIFFRA_"))
			.sort(),
	};
}

function describeModel(model: NonNullable<AgentSession["model"]>) {
	return {
		provider: model.provider,
		id: model.id,
		name: model.name,
		api: model.api,
		baseUrl: redactUrl(model.baseUrl),
		reasoning: model.reasoning,
		input: model.input,
		contextWindow: model.contextWindow,
		maxTokens: model.maxTokens,
		samplingParams: model.samplingParams ? redactJson(model.samplingParams) : null,
		compat: model.compat ? redactJson(model.compat) : null,
		thinkingLevelMap: model.thinkingLevelMap ?? null,
		headerNames: Object.keys(model.headers ?? {}).sort(),
	};
}

function describeExtension(extension: Extension) {
	return {
		path: extension.path,
		source: redactUrl(extension.sourceInfo.source),
		scope: extension.sourceInfo.scope,
		origin: extension.sourceInfo.origin,
		hidden: extension.hidden === true,
	};
}

// The device and tracking ids identify the user; the report leaves them out.
function redactSettings(settings: Settings): unknown {
	const { trackingId: _trackingId, deviceId: _deviceId, ...rest } = settings;
	return redactJson(rest);
}

// The replies that failed or reported diagnostics, without what the conversation said.
function reportDiagnostics(input: ReportInput) {
	const entries = input.session?.sessionManager.getEntries() ?? [];
	const assistant = entries.flatMap((entry) => {
		if (entry.type !== "message" || entry.message.role !== "assistant") return [];
		const message = entry.message;
		const diagnostics = message.diagnostics ?? [];
		if (
			diagnostics.length === 0 &&
			message.stopReason !== "error" &&
			message.stopReason !== "aborted" &&
			!message.errorMessage
		) {
			return [];
		}
		return [
			{
				entryId: entry.id,
				timestamp: entry.timestamp,
				provider: message.provider,
				model: message.model,
				api: message.api,
				stopReason: message.stopReason,
				...(message.errorMessage === undefined ? {} : { errorMessage: message.errorMessage }),
				diagnostics,
			},
		];
	});
	return {
		schemaVersion: SCHEMA_VERSION,
		sessionId: input.session?.sessionId ?? null,
		entryCount: entries.length,
		assistantMessageCount: entries.filter((entry) => entry.type === "message" && entry.message.role === "assistant")
			.length,
		assistant,
		crashes: input.crashes.map(({ notified: _notified, ...record }) => record),
	};
}

// The session's branch as the CLI exports it: a fresh header, then the branch's entries linked one after another.
function sessionBranch(sessionManager: SessionManager, at: Date): string {
	const lines: unknown[] = [
		{
			type: "session",
			version: CURRENT_SESSION_VERSION,
			id: sessionManager.getSessionId(),
			timestamp: at.toISOString(),
			cwd: sessionManager.getCwd(),
		},
	];
	let parentId: string | null = null;
	for (const entry of sessionManager.getBranch()) {
		lines.push({ ...entry, parentId });
		parentId = entry.id;
	}
	return `${lines.map((line) => JSON.stringify(line)).join("\n")}\n`;
}

function sensitive(key: string): boolean {
	return SENSITIVE_KEY.test(key.replace(/([a-z0-9])([A-Z])/g, "$1_$2"));
}

function json(value: unknown): string {
	return `${JSON.stringify(value, null, 2)}\n`;
}
