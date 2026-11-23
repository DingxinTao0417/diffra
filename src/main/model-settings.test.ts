import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ModelSettings } from "./model-settings.ts";

let agentDir: string;

beforeEach(() => {
	agentDir = join(mkdtempSync(join(tmpdir(), "diffra-settings-")), "agent");
	mkdirSync(agentDir);
});

afterEach(() => {
	rmSync(join(agentDir, ".."), { recursive: true, force: true });
});

const file = () => JSON.parse(readFileSync(join(agentDir, "settings.json"), "utf8"));

describe("ModelSettings", () => {
	it("starts with nothing chosen", () => {
		expect(new ModelSettings(agentDir).defaults()).toMatchObject({ model: null, thinking: null, modelThinking: {} });
		expect(new ModelSettings(agentDir).extraUsageWarning()).toBe(true);
	});

	it("writes the defaults to the CLI's user settings and keeps what others wrote there", async () => {
		writeFileSync(join(agentDir, "settings.json"), JSON.stringify({ theme: "dark" }));
		const settings = new ModelSettings(agentDir);
		await settings.setDefaultModel({ provider: "anthropic", id: "claude-opus-5-5" });
		await settings.setDefaultThinking("high");
		await settings.setModelThinking({ provider: "openai", id: "gpt-6.2-sol" }, "medium");
		await settings.setCacheWarming("off");
		await settings.hideExtraUsageWarning();
		expect(file()).toMatchObject({
			theme: "dark",
			defaultProvider: "anthropic",
			defaultModel: "claude-opus-5-5",
			defaultThinkingLevel: "high",
			modelThinkingLevels: { "openai/gpt-6.2-sol": "medium" },
			cacheWarming: "off",
			warnings: { anthropicExtraUsage: false },
		});
		// Another reader (the CLI, a session) sees the same values.
		expect(new ModelSettings(agentDir).defaults()).toEqual({
			model: { provider: "anthropic", id: "claude-opus-5-5" },
			thinking: "high",
			modelThinking: { "openai/gpt-6.2-sol": "medium" },
			cacheWarming: "off",
		});
		expect(settings.extraUsageWarning()).toBe(false);
	});

	it("removes a model's own thinking level", async () => {
		const settings = new ModelSettings(agentDir);
		const model = { provider: "deepseek", id: "deepseek-v4-pro" };
		await settings.setModelThinking(model, "max");
		await settings.clearModelThinking(model);
		expect(settings.defaults().modelThinking).toEqual({});
	});

	it("reads changes others made after a reload", async () => {
		const settings = new ModelSettings(agentDir);
		await new ModelSettings(agentDir).setDefaultThinking("low");
		expect(settings.defaults().thinking).toBeNull();
		await settings.reload();
		expect(settings.defaults().thinking).toBe("low");
	});

	it("reports a settings file it cannot parse instead of dropping the change", async () => {
		writeFileSync(join(agentDir, "settings.json"), "{ not json");
		await expect(new ModelSettings(agentDir).setDefaultThinking("low")).rejects.toThrow();
		expect(readFileSync(join(agentDir, "settings.json"), "utf8")).toBe("{ not json");
	});
});
