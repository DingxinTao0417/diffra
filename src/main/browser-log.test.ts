import { describe, expect, it } from "vitest";
import { applyBrowserLogEvent, type BrowserLog } from "../shared/browser.ts";
import { BrowserLogRecorder } from "./browser-log.ts";

// Feeds debugger events to a recorder and to the log a window builds from what it sent, which must agree.
function record(events: Array<[string, unknown]>): { recorder: BrowserLogRecorder; shown: BrowserLog } {
	const recorder = new BrowserLogRecorder();
	let shown: BrowserLog = { console: [], network: [] };
	for (const [method, params] of events) {
		for (const event of recorder.handle(method, params)) shown = applyBrowserLogEvent(shown, event);
	}
	expect(shown).toEqual(recorder.current());
	return { recorder, shown };
}

const frame = (url: string, line: number) => ({ callFrames: [{ url, lineNumber: line, columnNumber: 0 }] });

describe("console", () => {
	it("records console calls with their level, their arguments as one line and where they came from", () => {
		const { shown } = record([
			[
				"Runtime.consoleAPICalled",
				{
					type: "log",
					args: [
						{ type: "string", value: "loaded" },
						{ type: "number", value: 3 },
						{ type: "object", description: "Object" },
					],
					stackTrace: frame("http://localhost:5173/src/login.tsx?t=1", 41),
				},
			],
			["Runtime.consoleAPICalled", { type: "warning", args: [{ type: "string", value: "slow" }] }],
			["Runtime.consoleAPICalled", { type: "assert", args: [{ type: "undefined", unserializableValue: "-0" }] }],
		]);
		expect(shown.console).toEqual([
			{ id: 1, level: "log", text: "loaded 3 Object", source: "login.tsx:42" },
			{ id: 2, level: "warning", text: "slow", source: null },
			{ id: 3, level: "error", text: "-0", source: null },
		]);
	});

	it("records uncaught exceptions as errors, with their first line", () => {
		const { shown } = record([
			[
				"Runtime.exceptionThrown",
				{
					exceptionDetails: {
						text: "Uncaught (in promise)",
						exception: { description: "Error: session already exists\n    at signIn (login.tsx:42:9)" },
						url: "http://localhost:5173/src/login.tsx",
						lineNumber: 41,
					},
				},
			],
		]);
		expect(shown.console).toEqual([
			{ id: 1, level: "error", text: "Uncaught (in promise) Error: session already exists", source: "login.tsx:42" },
		]);
	});

	it("names the request a network error is about, as DevTools does", () => {
		const { shown } = record([
			[
				"Network.requestWillBeSent",
				{ requestId: "7", request: { method: "POST", url: "http://localhost:5173/api/session" }, timestamp: 1 },
			],
			[
				"Network.responseReceived",
				{ requestId: "7", response: { status: 409, statusText: "Conflict" }, timestamp: 1.02 },
			],
			["Network.loadingFinished", { requestId: "7", timestamp: 1.038 }],
			[
				"Log.entryAdded",
				{ entry: { source: "network", level: "error", text: "Failed to load resource", networkRequestId: "7" } },
			],
			[
				"Log.entryAdded",
				{ entry: { source: "other", level: "verbose", text: "fine", url: "http://x/a.js", lineNumber: 0 } },
			],
		]);
		expect(shown.console).toEqual([
			{ id: 2, level: "error", text: "POST http://localhost:5173/api/session 409 (Conflict)", source: null },
			{ id: 3, level: "debug", text: "fine", source: "a.js:1" },
		]);
	});
});

describe("network", () => {
	it("follows a request from sent to its status and time, a failure, and a redirect", () => {
		const { shown } = record([
			[
				"Network.requestWillBeSent",
				{ requestId: "1", request: { method: "GET", url: "http://localhost/" }, timestamp: 10 },
			],
			[
				"Network.responseReceived",
				{ requestId: "1", response: { status: 200, statusText: "OK" }, timestamp: 10.01 },
			],
			["Network.loadingFinished", { requestId: "1", timestamp: 10.013 }],
			[
				"Network.requestWillBeSent",
				{ requestId: "2", request: { method: "GET", url: "http://localhost/a" }, timestamp: 11 },
			],
			["Network.loadingFailed", { requestId: "2", errorText: "net::ERR_CONNECTION_REFUSED", timestamp: 11.5 }],
			[
				"Network.requestWillBeSent",
				{ requestId: "3", request: { method: "GET", url: "http://localhost/old" }, timestamp: 12 },
			],
			[
				"Network.requestWillBeSent",
				{
					requestId: "3",
					request: { method: "GET", url: "http://localhost/new" },
					redirectResponse: { status: 302, statusText: "Found" },
					timestamp: 12.004,
				},
			],
			["Network.requestWillBeSent", { requestId: "4", request: { url: "http://localhost/x" }, timestamp: 13 }],
			["Network.loadingFailed", { requestId: "4", canceled: true, timestamp: 13.1 }],
			// Data URLs are not requests anyone looks for; events about unknown requests change nothing.
			["Network.requestWillBeSent", { requestId: "5", request: { url: "data:image/png;base64,AA" }, timestamp: 14 }],
			["Network.loadingFinished", { requestId: "99", timestamp: 15 }],
		]);
		expect(shown.network).toEqual([
			{ id: 1, method: "GET", url: "http://localhost/", status: 200, statusText: "OK", failed: null, ms: 13 },
			{
				id: 2,
				method: "GET",
				url: "http://localhost/a",
				status: null,
				statusText: "",
				failed: "net::ERR_CONNECTION_REFUSED",
				ms: 500,
			},
			{ id: 3, method: "GET", url: "http://localhost/old", status: 302, statusText: "Found", failed: null, ms: 4 },
			{ id: 4, method: "GET", url: "http://localhost/new", status: null, statusText: "", failed: null, ms: null },
			{ id: 5, method: "GET", url: "http://localhost/x", status: null, statusText: "", failed: "canceled", ms: 100 },
		]);
	});

	it("ignores events that do not have the shape it reads, and starts empty for a new page", () => {
		const { recorder } = record([
			["Network.requestWillBeSent", { requestId: 1, request: "GET /" }],
			["Runtime.consoleAPICalled", { type: "log", args: "not a list" }],
			["Page.loadEventFired", { timestamp: 1 }],
		]);
		expect(recorder.current().console).toEqual([{ id: 1, level: "log", text: "", source: null }]);
		expect(recorder.current().network).toEqual([]);
		expect(recorder.clear()).toEqual({ kind: "clear" });
		expect(recorder.current()).toEqual({ console: [], network: [] });
	});
});
