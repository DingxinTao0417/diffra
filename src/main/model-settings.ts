// The model settings the desktop changes in the CLI's user settings (~/.diffra/agent/settings.json): the
// default model and thinking level, the thinking level per model, cache warming and the extra-usage warning.
// Sessions keep their own copy of the settings and read the file again after each change here.
import { SettingsManager } from "@diffra-ai/cli";
import type { CacheWarming, ModelDefaults, ModelRef, ThinkingLevel } from "../shared/models.ts";

/** The user's model settings, shared with the CLI. */
export class ModelSettings {
	private readonly manager: SettingsManager;

	constructor(agentDir: string) {
		// Only user settings: no project is open here, so project settings are never read.
		this.manager = SettingsManager.create(agentDir, agentDir, { projectTrusted: false });
	}

	/** Reads the file again, for changes sessions or the CLI made. */
	async reload(): Promise<void> {
		await this.manager.reload();
	}

	defaults(): ModelDefaults {
		const provider = this.manager.getDefaultProvider();
		const id = this.manager.getDefaultModel();
		return {
			model: provider && id ? { provider, id } : null,
			thinking: this.manager.getDefaultThinkingLevel() ?? null,
			modelThinking: this.manager.getAllModelThinkingLevels(),
			cacheWarming: this.manager.getCacheWarmingMode(),
		};
	}

	/** The `fastModel` setting as written: `provider/id`, an id alone, or null when unset. */
	fastModel(): string | null {
		return this.manager.getSettings().fastModel?.trim() || null;
	}

	/** Whether the warning about Anthropic subscription sign-ins is on. */
	extraUsageWarning(): boolean {
		return this.manager.getWarnings().anthropicExtraUsage !== false;
	}

	/** The stable id of this installation that some sign-ins send; created on first use. */
	deviceId(): string {
		return this.manager.getOrCreateDeviceId();
	}

	setDefaultModel(model: ModelRef): Promise<void> {
		return this.write((manager) => manager.setDefaultModelAndProvider(model.provider, model.id));
	}

	setDefaultThinking(level: ThinkingLevel): Promise<void> {
		return this.write((manager) => manager.setDefaultThinkingLevel(level));
	}

	setModelThinking(model: ModelRef, level: ThinkingLevel): Promise<void> {
		return this.write((manager) => manager.setModelThinkingLevel(model.provider, model.id, level));
	}

	clearModelThinking(model: ModelRef): Promise<void> {
		return this.write((manager) => manager.removeModelThinkingLevel(model.provider, model.id));
	}

	setCacheWarming(mode: CacheWarming): Promise<void> {
		return this.write((manager) => manager.setCacheWarmingMode(mode));
	}

	hideExtraUsageWarning(): Promise<void> {
		return this.write((manager) => manager.setWarnings({ ...manager.getWarnings(), anthropicExtraUsage: false }));
	}

	// The SDK queues writes and records failures (such as a settings file it could not parse) instead of
	// throwing: wait for the write and report what it recorded.
	private async write(change: (manager: SettingsManager) => void): Promise<void> {
		await this.manager.reload();
		change(this.manager);
		await this.manager.flush();
		const errors = this.manager.drainErrors();
		if (errors.length > 0) throw new Error(errors.map(({ error }) => error.message).join("\n"));
	}
}
