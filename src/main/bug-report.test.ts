// A problem report as the desktop builds it: the CLI's redaction, the files, the crash records, and a report about
// an open session run on the faux model in a temporary agent folder.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fauxAssistantMessage, fauxProvider } from "@diffra-ai/ai";
import { VERSION } from "@diffra-ai/cli";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { translate } from "../shared/strings.ts";
import { clearCrashes, type ReportInput, readCrashes, redactJson, redactUrl, reportFiles } from "./bug-report.ts";
import { SessionHost } from "./session-host.ts";
import { makeFauxTheDefault } from "./test-support.ts";

let root: string;
let host: SessionHost | undefined;

beforeEach(() => {
	root = mkdtempSync(join(tmpdir(), "diffra-report-"));
	vi.stubEnv("DIFFRA_CODING_AGENT_DIR", join(root, "agent"));
	makeFauxTheDefault(join(root, "agent"));
});

afterEach(async () => {
	await host?.dispose();
	host = undefined;
	vi.unstubAllEnvs();
	rmSync(root, { recursive: true, force: true });
});

const base: ReportInput = {
	id: "r1",
	createdAt: new Date("2026-11-23T08:00:00Z"),
	hint: "The editor froze.",
	desktopVersion: "0.3.0",
	session: null,
	conversation: "none",
	summary: null,
	globalSettings: {},
	crashes: [],
};

function json(files: ReturnType<typeof reportFiles>, name: string): Record<string, unknown> {
	const file = files.find((each) => each.name === name);
	if (!file) throw new Error(`No ${name}.`);
	return JSON.parse(file.text);
}

describe("redactUrl", () => {
	it("drops a URL's user and password and redacts secret-looking parameters", () => {
		expect(redactUrl("https://me:hunter2@gateway.example/v1?api_key=sk-1&apiKey=sk-2&page=2")).toBe(
			"https://gateway.example/v1?api_key=%3Credacted%3E&apiKey=%3Credacted%3E&page=2",
		);
		expect(redactUrl("git+https://me:token@github.com/me/pkg.git")).toBe("git+https://github.com/me/pkg.git");
	});

	it("leaves URLs without secrets and other text as they are", () => {
		expect(redactUrl("https://api.example/v1?model=x")).toBe("https://api.example/v1?model=x");
		expect(redactUrl("npm:@me/pkg")).toBe("npm:@me/pkg");
		expect(redactUrl("not a url")).toBe("not a url");
	});
});

describe("redactJson", () => {
	it("replaces the values of credential-like keys at any depth and redacts URLs in strings", () => {
		expect(
			redactJson({
				apiKey: "sk-1",
				headers: { Authorization: "Bearer x", "x-api-key": "k", Accept: "json" },
				providers: [{ baseUrl: "https://u:p@host.example/v1", client_secret: "s" }],
				maxTokens: 4096,
				keybindings: { submit: "enter" },
			}),
		).toEqual({
			apiKey: "<redacted>",
			headers: { Authorization: "<redacted>", "x-api-key": "<redacted>", Accept: "json" },
			providers: [{ baseUrl: "https://host.example/v1", client_secret: "<redacted>" }],
			maxTokens: 4096,
			keybindings: { submit: "enter" },
		});
	});
});

describe("readCrashes", () => {
	it("reads the CLI's crash records, skipping what is not one", () => {
		const agent = join(root, "agent");
		expect(readCrashes(agent)).toEqual([]);
		writeFileSync(join(agent, "crashes.json"), "{ not json");
		expect(readCrashes(agent)).toEqual([]);
		writeFileSync(join(agent, "crashes.json"), JSON.stringify({ timestamp: "x" }));
		expect(readCrashes(agent)).toEqual([]);
		const crash = { timestamp: "2026-11-21T18:02:00Z", message: "TypeError in vim-mode", notified: true };
		writeFileSync(join(agent, "crashes.json"), JSON.stringify([crash, { message: "no time" }, 3]));
		expect(readCrashes(agent)).toEqual([crash]);
		clearCrashes(agent);
		expect(readCrashes(agent)).toEqual([]);
	});
});

describe("reportFiles", () => {
	it("describes the app alone without a session: versions, system, redacted settings and the crashes", () => {
		vi.stubEnv("DIFFRA_OFFLINE", "1");
		const files = reportFiles({
			...base,
			globalSettings: {
				trackingId: "t-1",
				deviceId: "d-1",
				defaultProvider: "faux",
				httpProxy: "http://u:p@proxy:8080",
			},
			crashes: [{ timestamp: "2026-11-21T18:02:00Z", message: "TypeError", notified: true }],
		});
		expect(files.map(({ name, contentType }) => [name, contentType])).toEqual([
			["report.json", "application/json"],
			["diagnostics.json", "application/json"],
		]);
		const report = json(files, "report.json");
		expect(report).toMatchObject({
			schemaVersion: 1,
			id: "r1",
			createdAt: "2026-11-23T08:00:00.000Z",
			hint: "The editor froze.",
			environment: {
				version: VERSION,
				userAgent: "Diffra-Desktop/0.3.0",
				desktop: { version: "0.3.0" },
				diffraEnvironmentVariables: expect.arrayContaining(["DIFFRA_CODING_AGENT_DIR", "DIFFRA_OFFLINE"]),
			},
			session: { id: null, included: false, summaryIncluded: false, messageCount: 0 },
			model: null,
			provider: null,
			extensions: [],
			settings: { global: { defaultProvider: "faux", httpProxy: "http://proxy:8080/" }, project: {} },
		});
		// Names of variables only, never their values; no ids that identify the user.
		expect(files[0]?.text).not.toContain(join(root, "agent"));
		expect(files[0]?.text).not.toMatch(/t-1|d-1|u:p@/);
		expect(json(files, "diagnostics.json")).toEqual({
			schemaVersion: 1,
			sessionId: null,
			entryCount: 0,
			assistantMessageCount: 0,
			assistant: [],
			crashes: [{ timestamp: "2026-11-21T18:02:00Z", message: "TypeError" }],
		});
	});

	it("describes an open session, with its transcript or the summary the user kept", async () => {
		const faux = fauxProvider();
		faux.setResponses([
			fauxAssistantMessage("Done."),
			fauxAssistantMessage("", { stopReason: "error", errorMessage: "Faux failure" }),
		]);
		const project = join(root, "project");
		mkdirSync(project);
		host = new SessionHost({
			t: (key, values) => translate("en", key, values),
			onChange: () => {},
			onUnseenRun: () => {},
			onDecision: () => {},
			trusted: () => true,
			extensionFactories: [],
			registerProviders: (runtime) => runtime.registerNativeProvider(faux.provider),
		});
		const id = await host.create("w1", project);
		const running = host;
		const replies = () => running.agentSession(id).messages.filter((message) => message.role === "assistant").length;
		running.prompt(id, "hello");
		await vi.waitFor(() => expect([replies(), running.list()[0]?.state]).toEqual([1, "idle"]), { timeout: 10_000 });
		running.prompt(id, "again");
		await vi.waitFor(() => expect([replies(), running.list()[0]?.state]).toEqual([2, "failed"]), { timeout: 10_000 });
		const session = running.agentSession(id);

		const withTranscript = reportFiles({ ...base, session, conversation: "transcript" });
		expect(withTranscript.map(({ name }) => name)).toEqual(["report.json", "diagnostics.json", "session.jsonl"]);
		expect(json(withTranscript, "report.json")).toMatchObject({
			session: { id, included: true, summaryIncluded: false, cwd: project },
			model: { provider: "faux", id: session.model?.id },
			provider: { id: "faux" },
		});
		const lines = (withTranscript[2]?.text ?? "")
			.trimEnd()
			.split("\n")
			.map((line) => JSON.parse(line));
		expect(lines[0]).toMatchObject({ type: "session", id, cwd: project, timestamp: "2026-11-23T08:00:00.000Z" });
		expect(lines.slice(1).map(({ parentId }) => parentId)).toEqual([
			null,
			...lines.slice(1, -1).map(({ id: entry }) => entry),
		]);
		expect(json(withTranscript, "diagnostics.json")).toMatchObject({
			sessionId: id,
			assistantMessageCount: 2,
			assistant: [{ stopReason: "error", errorMessage: "Faux failure" }],
		});

		const withSummary = reportFiles({
			...base,
			session,
			conversation: "summary",
			summary: "## What went wrong\nIt failed.",
		});
		expect(withSummary.map(({ name }) => name)).toEqual(["report.json", "diagnostics.json", "summary.md"]);
		expect(withSummary[2]?.text).toBe("## What went wrong\nIt failed.\n");
		expect(json(withSummary, "report.json")).toMatchObject({ session: { included: false, summaryIncluded: true } });
		expect(json(withSummary, "report.json").session).not.toHaveProperty("cwd");
	}, 30_000);
});
