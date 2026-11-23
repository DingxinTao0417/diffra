// A browser tab's console messages and network requests, from the Chrome DevTools Protocol events its debugger
// receives (Runtime, Log and Network): what the pane's Console and Network panels show and `browser_console` and
// `browser_network` read. A new page starts an empty log, as DevTools does. CDP events come typed as `any`
// (trust boundary): every field is checked before it is used.
import {
	BROWSER_LOG_LIMIT,
	type BrowserLog,
	type BrowserLogEvent,
	type ConsoleEntry,
	type NetworkEntry,
} from "../shared/browser.ts";
import { field, stringField } from "./transcript-steps.ts";

/** One tab's log, kept from its debugger's events. */
export class BrowserLogRecorder {
	private log: BrowserLog = { console: [], network: [] };
	// Requests that have not ended, by CDP request id, with when they started (CDP seconds).
	private readonly open = new Map<string, { entry: NetworkEntry; started: number }>();
	// Ended requests by CDP request id, so a console message about one can name it.
	private readonly ended = new Map<string, NetworkEntry>();
	private nextId = 0;

	/** The log as it stands. */
	current(): BrowserLog {
		return this.log;
	}

	/** Starts an empty log for a new page. */
	clear(): BrowserLogEvent {
		this.log = { console: [], network: [] };
		this.open.clear();
		this.ended.clear();
		return { kind: "clear" };
	}

	/** Takes one debugger event; returns what changed in the log. */
	handle(method: string, params: unknown): BrowserLogEvent[] {
		switch (method) {
			case "Runtime.consoleAPICalled":
				return [
					this.addConsole(
						consoleLevel(stringField(params, "type")),
						consoleText(params),
						source(field(params, "stackTrace")),
					),
				];
			case "Runtime.exceptionThrown": {
				const details = field(params, "exceptionDetails");
				const description = stringField(field(details, "exception"), "description")?.split("\n")[0];
				const text = [stringField(details, "text") ?? "Uncaught", description].filter(Boolean).join(" ");
				return [this.addConsole("error", text, source(field(details, "stackTrace")) ?? location(details))];
			}
			case "Log.entryAdded": {
				const entry = field(params, "entry");
				const request = this.request(stringField(entry, "networkRequestId"));
				const text =
					request && request.status !== null
						? `${request.method} ${request.url} ${request.status}${request.statusText ? ` (${request.statusText})` : ""}`
						: (stringField(entry, "text") ?? "");
				return [this.addConsole(logLevel(stringField(entry, "level")), text, request ? null : location(entry))];
			}
			case "Network.requestWillBeSent":
				return this.requestStarted(params);
			case "Network.responseReceived": {
				const known = this.open.get(stringField(params, "requestId") ?? "");
				const response = field(params, "response");
				const status = field(response, "status");
				if (!known || typeof status !== "number") return [];
				known.entry = { ...known.entry, status, statusText: stringField(response, "statusText") ?? "" };
				return [this.network(known.entry)];
			}
			case "Network.loadingFinished":
				return this.requestEnded(params, null);
			case "Network.loadingFailed":
				return this.requestEnded(
					params,
					field(params, "canceled") === true ? "canceled" : (stringField(params, "errorText") ?? "failed"),
				);
		}
		return [];
	}

	private addConsole(level: ConsoleEntry["level"], text: string, from: string | null): BrowserLogEvent {
		this.nextId += 1;
		const entry: ConsoleEntry = { id: this.nextId, level, text, source: from };
		this.log = { ...this.log, console: [...this.log.console, entry].slice(-BROWSER_LOG_LIMIT) };
		return { kind: "console", entry };
	}

	private requestStarted(params: unknown): BrowserLogEvent[] {
		const requestId = stringField(params, "requestId");
		const request = field(params, "request");
		const url = stringField(request, "url");
		const timestamp = field(params, "timestamp");
		if (!requestId || !url || typeof timestamp !== "number" || url.startsWith("data:")) return [];
		// A redirect reuses the request's id: the request so far ends with the redirect's status.
		const events: BrowserLogEvent[] = [];
		const redirect = field(params, "redirectResponse");
		const status = field(redirect, "status");
		if (this.open.has(requestId) && typeof status === "number") {
			events.push(
				this.finish(requestId, timestamp, { status, statusText: stringField(redirect, "statusText") ?? "" }),
			);
		}
		this.nextId += 1;
		const entry: NetworkEntry = {
			id: this.nextId,
			method: stringField(request, "method") ?? "GET",
			url,
			status: null,
			statusText: "",
			failed: null,
			ms: null,
		};
		this.open.set(requestId, { entry, started: timestamp });
		events.push(this.network(entry));
		return events;
	}

	private requestEnded(params: unknown, failed: string | null): BrowserLogEvent[] {
		const requestId = stringField(params, "requestId");
		const timestamp = field(params, "timestamp");
		if (!requestId || typeof timestamp !== "number" || !this.open.has(requestId)) return [];
		return [this.finish(requestId, timestamp, { failed })];
	}

	// Ends an open request with what its end says and how long it took.
	private finish(requestId: string, timestamp: number, change: Partial<NetworkEntry>): BrowserLogEvent {
		const known = this.open.get(requestId);
		if (!known) throw new Error(`No open request ${requestId}.`);
		const entry = { ...known.entry, ...change, ms: Math.max(0, Math.round((timestamp - known.started) * 1000)) };
		this.open.delete(requestId);
		this.ended.set(requestId, entry);
		if (this.ended.size > BROWSER_LOG_LIMIT) this.ended.delete(this.ended.keys().next().value ?? "");
		return this.network(entry);
	}

	private network(entry: NetworkEntry): BrowserLogEvent {
		const known = this.log.network.some((each) => each.id === entry.id);
		const network = known
			? this.log.network.map((each) => (each.id === entry.id ? entry : each))
			: [...this.log.network, entry].slice(-BROWSER_LOG_LIMIT);
		this.log = { ...this.log, network };
		return { kind: "network", entry };
	}

	private request(requestId: string | undefined): NetworkEntry | undefined {
		if (!requestId) return undefined;
		return this.open.get(requestId)?.entry ?? this.ended.get(requestId);
	}
}

function consoleLevel(type: string | undefined): ConsoleEntry["level"] {
	if (type === "error" || type === "assert") return "error";
	if (type === "warning") return "warning";
	if (type === "info") return "info";
	if (type === "debug") return "debug";
	return "log";
}

function logLevel(level: string | undefined): ConsoleEntry["level"] {
	if (level === "error") return "error";
	if (level === "warning") return "warning";
	if (level === "info") return "info";
	return "debug";
}

// The arguments of a console call as one line: strings as they are, other values as DevTools previews them.
function consoleText(params: unknown): string {
	const args = field(params, "args");
	if (!Array.isArray(args)) return "";
	const values: unknown[] = args;
	return values
		.map((arg) => {
			const value = field(arg, "value");
			if (typeof value === "string") return value;
			if (value !== undefined) return JSON.stringify(value);
			return (
				stringField(arg, "unserializableValue") ?? stringField(arg, "description") ?? stringField(arg, "type") ?? ""
			);
		})
		.join(" ");
}

// Where a message came from: the first frame of its stack, as `file.ts:42`.
function source(stackTrace: unknown): string | null {
	const frames = field(stackTrace, "callFrames");
	return Array.isArray(frames) && frames.length > 0 ? location(frames[0]) : null;
}

function location(value: unknown): string | null {
	const url = stringField(value, "url");
	const line = field(value, "lineNumber");
	if (!url) return null;
	const file = url.split(/[?#]/)[0]?.split("/").filter(Boolean).at(-1) ?? url;
	return typeof line === "number" ? `${file}:${line + 1}` : file;
}
