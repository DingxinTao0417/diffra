import type { BackgroundCommand } from "@diffra-ai/cli";
import { describe, expect, it } from "vitest";
import { ExtensionDisplays, summarizeCommand } from "./monitor.ts";

const ESC = "\u001b";

describe("ExtensionDisplays", () => {
	it("keeps statuses as one plain line by key and widgets as plain lines in the order they came", () => {
		const displays = new ExtensionDisplays();
		expect(displays.setStatus("goal", `${ESC}[38;2;167;139;250m◎ goal active\n · 2m${ESC}[39m`)).toEqual({
			kind: "status",
			key: "goal",
			text: "◎ goal active · 2m",
		});
		displays.setStatus("deploy", "staging");
		expect(displays.statusList()).toEqual([
			{ key: "deploy", text: "staging" },
			{ key: "goal", text: "◎ goal active · 2m" },
		]);
		// An empty text removes the status, as undefined does.
		expect(displays.setStatus("deploy", `${ESC}[2m${ESC}[22m`)).toEqual({
			kind: "status",
			key: "deploy",
			text: null,
		});
		expect(displays.setStatus("goal", undefined)).toEqual({ kind: "status", key: "goal", text: null });
		expect(displays.statusList()).toEqual([]);

		expect(displays.setWidget("todo", [`${ESC}[1mCurrent tasks${ESC}[22m`, "1. Map"])).toEqual({
			kind: "widget",
			key: "todo",
			lines: ["Current tasks", "1. Map"],
		});
		displays.setWidget("checks", ["lint"]);
		displays.setWidget("todo", ["Current tasks", "1. Map", "2. Name"]);
		expect(displays.widgetList().map((widget) => widget.key)).toEqual(["todo", "checks"]);
		expect(displays.setWidget("todo", undefined)).toEqual({ kind: "widget", key: "todo", lines: null });
		displays.clear();
		expect(displays.widgetList()).toEqual([]);
	});
});

describe("summarizeCommand", () => {
	it("lists a background command with how it ended", () => {
		const command: BackgroundCommand = {
			id: "bg1",
			toolCallId: "c1",
			command: "npm run dev",
			cwd: "/p",
			shell: "bash",
			status: "exited",
			exitCode: 1,
			startedAt: 10,
			endedAt: 20,
			outputFile: "/tmp/bg1.log",
		};
		expect(summarizeCommand(command)).toEqual({
			id: "bg1",
			command: "npm run dev",
			shell: "bash",
			status: "exited",
			exitCode: 1,
			startedAt: 10,
			endedAt: 20,
			error: null,
		});
		expect(summarizeCommand({ ...command, status: "running", exitCode: null, endedAt: undefined })).toMatchObject({
			status: "running",
			endedAt: null,
		});
	});
});
