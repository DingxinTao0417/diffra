import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SettingsManager } from "@diffra-ai/cli";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CliSettings } from "./cli-settings.ts";

let root: string;
let agentDir: string;
let project: string;
const userFile = () => join(agentDir, "settings.json");
const projectFile = () => join(project, ".diffra", "settings.json");

beforeEach(() => {
	root = mkdtempSync(join(tmpdir(), "diffra-cli-settings-"));
	agentDir = join(root, "agent");
	project = join(root, "project");
	mkdirSync(agentDir);
	mkdirSync(join(project, ".diffra"), { recursive: true });
});

afterEach(() => {
	rmSync(root, { recursive: true, force: true });
});

describe("CliSettings.read", () => {
	it("shows the CLI's defaults where the SDK has them, and nothing for settings without one", async () => {
		const view = await new CliSettings(agentDir).read(null);
		expect(view.settings.steeringMode).toEqual({ user: null, project: null, value: "one-at-a-time" });
		expect(view.settings.compactionPercent).toEqual({ user: null, project: null, value: 80 });
		expect(view.settings.transport.value).toBe("auto");
		expect(view.settings.fastModel).toEqual({ user: null, project: null, value: null });
		expect(view.project).toBeNull();
		expect(view.userFile).toBe(userFile());
		expect(view.errors).toEqual([]);
	});

	it("reads each scope's own file, a project's whether or not it is trusted", async () => {
		writeFileSync(
			userFile(),
			JSON.stringify({ steeringMode: "all", webSearch: { model: "dashscope/qwen" }, externalEditor: "code --wait" }),
		);
		writeFileSync(projectFile(), JSON.stringify({ steeringMode: "one-at-a-time", fastModel: "faux/faux-1" }));
		const view = await new CliSettings(agentDir).read({ folder: project, trusted: false, decided: false });
		expect(view.settings.steeringMode).toEqual({ user: "all", project: "one-at-a-time", value: "all" });
		expect(view.settings.webSearchModel).toEqual({ user: "dashscope/qwen", project: null, value: "dashscope/qwen" });
		expect(view.settings.fastModel).toEqual({ user: null, project: "faux/faux-1", value: null });
		expect(view.project).toEqual({ folder: project, file: projectFile(), trusted: false, decided: false });
		expect(view.editor).toBe("code --wait");
	});

	it("shows a value of the wrong kind as unset", async () => {
		writeFileSync(userFile(), JSON.stringify({ transport: "pigeon", compaction: { thresholdPercent: "many" } }));
		const view = await new CliSettings(agentDir).read(null);
		expect(view.settings.transport).toEqual({ user: null, project: null, value: null });
		expect(view.settings.compactionPercent).toEqual({ user: null, project: null, value: null });
	});

	it("reports a settings file the SDK can't read", async () => {
		writeFileSync(userFile(), "{ not json");
		expect((await new CliSettings(agentDir).read(null)).errors).toHaveLength(1);
	});
});

describe("CliSettings.change", () => {
	it("writes the user's settings through the SDK, keeping what else the file holds, and the CLI reads it", async () => {
		writeFileSync(userFile(), JSON.stringify({ defaultProvider: "faux", theme: "dark" }));
		const settings = new CliSettings(agentDir);
		await settings.change({ key: "steeringMode", value: "all" });
		await settings.change({ key: "compaction", value: false });
		await settings.change({ key: "compactionPercent", value: 70 });
		await settings.change({ key: "shellPrefix", value: "set -e;" });
		await settings.change({ key: "outputPad", value: 0 });
		expect(JSON.parse(readFileSync(userFile(), "utf8"))).toEqual({
			defaultProvider: "faux",
			theme: "dark",
			steeringMode: "all",
			followUpMode: "all",
			compaction: { enabled: false, thresholdPercent: 70 },
			shellCommandPrefix: "set -e;",
			outputPad: 0,
		});
		const cli = SettingsManager.create(project, agentDir);
		expect(cli.getSteeringMode()).toBe("all");
		expect(cli.getFollowUpMode()).toBe("all");
		expect(cli.getCompactionEnabled()).toBe(false);
		expect(cli.getCompactionThresholdPercent()).toBe(70);
		expect(settings.outputPad()).toBe(0);
		expect(existsProjectFile()).toBe(false);
	});

	it("removes a text setting set to nothing", async () => {
		writeFileSync(userFile(), JSON.stringify({ shellPath: "/bin/zsh" }));
		const settings = new CliSettings(agentDir);
		await settings.change({ key: "shellPath", value: null });
		expect(JSON.parse(readFileSync(userFile(), "utf8"))).toEqual({});
		expect((await settings.read(null)).settings.shellPath.user).toBeNull();
	});

	it("reports a file the SDK refuses to write over", async () => {
		writeFileSync(userFile(), "{ not json");
		const settings = new CliSettings(agentDir);
		await expect(settings.change({ key: "retry", value: false })).rejects.toThrow();
		expect(readFileSync(userFile(), "utf8")).toBe("{ not json");
	});
});

function existsProjectFile(): boolean {
	try {
		readFileSync(projectFile());
		return true;
	} catch {
		return false;
	}
}
