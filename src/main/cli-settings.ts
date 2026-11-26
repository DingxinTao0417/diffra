// The CLI's settings the settings pages show, from the user's settings.json and a project's .diffra/settings.json,
// and the ones they change, through the SDK's setters only (which hold the file lock). The SDK has no setters for
// the rest (proposed core prerequisites C32 to C34 and C37 to C39), so the pages show them read-only.
import { join } from "node:path";
import { SettingsManager } from "@diffra-ai/cli";
import { Compile } from "typebox/compile";
import {
	SHARED_SETTINGS,
	type SharedChange,
	type SharedKey,
	type SharedSettings,
	type SharedSettingsView,
	type SharedValues,
} from "../shared/settings.ts";

/** Where each setting sits in settings.json, and the SDK's getter that adds its default, where it has one. */
const FIELDS: {
	[K in SharedKey]: { path: readonly string[]; value?: (manager: SettingsManager) => SharedValues[K] | undefined };
} = {
	steeringMode: { path: ["steeringMode"], value: (manager) => manager.getSteeringMode() },
	doubleEscapeAction: { path: ["doubleEscapeAction"], value: (manager) => manager.getDoubleEscapeAction() },
	externalEditor: { path: ["externalEditor"] },
	defaultTools: { path: ["defaultTools"], value: (manager) => manager.getDefaultTools() },
	codemodeMode: { path: ["codemode", "mode"] },
	codemodeBudget: { path: ["codemode", "inlineBudget"] },
	fastModel: { path: ["fastModel"] },
	webSearch: { path: ["webSearch", "enabled"] },
	webSearchModel: { path: ["webSearch", "model"] },
	webExtractor: { path: ["webSearch", "webExtractor"] },
	webSearchTimeoutMs: { path: ["webSearch", "timeoutMs"] },
	webSearchMax: { path: ["webSearch", "maxPerSession"] },
	sessionDir: { path: ["sessionDir"], value: (manager) => manager.getSessionDir() },
	compaction: { path: ["compaction", "enabled"], value: (manager) => manager.getCompactionEnabled() },
	compactionReserve: {
		path: ["compaction", "reserveTokens"],
		value: (manager) => manager.getCompactionReserveTokens(),
	},
	compactionKeep: {
		path: ["compaction", "keepRecentTokens"],
		value: (manager) => manager.getCompactionKeepRecentTokens(),
	},
	branchSummarySkip: {
		path: ["branchSummary", "skipPrompt"],
		value: (manager) => manager.getBranchSummarySkipPrompt(),
	},
	imageResize: { path: ["images", "autoResize"], value: (manager) => manager.getImageAutoResize() },
	blockImages: { path: ["images", "blockImages"], value: (manager) => manager.getBlockImages() },
	mermaid: { path: ["markdown", "mermaid"], value: (manager) => manager.getMermaidRenderingMode() },
	cacheNotices: { path: ["showCacheMissNotices"], value: (manager) => manager.getShowCacheMissNotices() },
	transport: { path: ["transport"], value: (manager) => manager.getTransport() },
	httpProxy: { path: ["httpProxy"] },
	retry: { path: ["retry", "enabled"], value: (manager) => manager.getRetryEnabled() },
	maxRetries: { path: ["retry", "maxRetries"], value: (manager) => manager.getRetrySettings().maxRetries },
	idleTimeoutMs: { path: ["httpIdleTimeoutMs"], value: (manager) => manager.getHttpIdleTimeoutMs() },
	shellPath: { path: ["shellPath"], value: (manager) => manager.getShellPath() },
	shellPrefix: { path: ["shellCommandPrefix"], value: (manager) => manager.getShellCommandPrefix() },
	analytics: { path: ["enableAnalytics"], value: (manager) => manager.getEnableAnalytics() },
	installTelemetry: { path: ["enableInstallTelemetry"], value: (manager) => manager.getEnableInstallTelemetry() },
	outputPad: { path: ["outputPad"], value: (manager) => manager.getOutputPad() },
	theme: { path: ["theme"], value: (manager) => manager.getThemeSetting() },
	agentsBackground: { path: ["agents", "defaultBackground"] },
	agentsDepth: { path: ["agents", "maxSubagentDepth"] },
	agentsParallel: { path: ["agents", "maxParallelAgents"] },
	memoryAuto: { path: ["memory", "enableManagedAutoMemory"] },
	memoryDream: { path: ["memory", "enableManagedAutoDream"] },
	memoryTurns: { path: ["memory", "agentMaxTurns"] },
	memoryMinutes: { path: ["memory", "agentTimeoutMinutes"] },
	worktreeLinks: { path: ["worktree", "symlinkDirectories"] },
	hideWorktree: { path: ["ui", "hideBuiltinWorktreeIndicator"] },
	lsp: { path: ["tools", "lspEnabled"] },
};

// Object.keys types its result as string[]; these are the literal object's own keys.
const KEYS = Object.keys(SHARED_SETTINGS) as SharedKey[];
const validators = new Map(KEYS.map((key) => [key, Compile(SHARED_SETTINGS[key])]));

/** The project a page asks about, with whether sessions there load its project settings. */
export interface ProjectContext {
	folder: string;
	trusted: boolean;
	decided: boolean;
}

/** The CLI's settings as the pages read and change them. */
export class CliSettings {
	private readonly agentDir: string;
	private readonly user: SettingsManager;

	constructor(agentDir: string) {
		this.agentDir = agentDir;
		// Only user settings: the user scope never reads a project's file.
		this.user = SettingsManager.create(agentDir, agentDir, { projectTrusted: false });
	}

	/** Reads both files again, for changes the CLI or an editor made, and returns every setting in both scopes. */
	async read(project: ProjectContext | null): Promise<SharedSettingsView> {
		await this.user.reload();
		const errors = this.user.drainErrors().map(({ error }) => error.message);
		const userSettings = this.user.getGlobalSettings();
		// The project's file is shown whether or not the folder is trusted; only sessions in trusted folders load it.
		const projectManager = project && SettingsManager.create(project.folder, this.agentDir, { projectTrusted: true });
		if (projectManager) {
			for (const { scope, error } of projectManager.drainErrors())
				if (scope === "project") errors.push(error.message);
		}
		const projectSettings = projectManager?.getProjectSettings();
		// Object.fromEntries cannot keep each key's own value type; every key gets its entry here.
		const settings = Object.fromEntries(
			KEYS.map((key) => [
				key,
				{
					user: valueAt(key, userSettings),
					project: projectSettings === undefined ? null : valueAt(key, projectSettings),
					value: this.effective(key) ?? valueAt(key, userSettings),
				},
			]),
		) as SharedSettings;
		return {
			settings,
			userFile: join(this.agentDir, "settings.json"),
			project: project && { ...project, file: join(project.folder, ".diffra", "settings.json") },
			editor: this.editorCommand(project),
			// The SDK records a file it could not parse each time it reads it.
			errors: [...new Set(errors)],
		};
	}

	/** Saves a change to the user's settings through its SDK setter; throws what the SDK reported. */
	async change(change: SharedChange): Promise<void> {
		await this.user.reload();
		const manager = this.user;
		switch (change.key) {
			case "steeringMode":
				// The board has one control for both queues.
				manager.setSteeringMode(change.value);
				manager.setFollowUpMode(change.value);
				break;
			case "doubleEscapeAction":
				manager.setDoubleEscapeAction(change.value);
				break;
			case "compaction":
				manager.setCompactionEnabled(change.value);
				break;
			case "imageResize":
				manager.setImageAutoResize(change.value);
				break;
			case "blockImages":
				manager.setBlockImages(change.value);
				break;
			case "mermaid":
				manager.setMermaidRenderingMode(change.value);
				break;
			case "cacheNotices":
				manager.setShowCacheMissNotices(change.value);
				break;
			case "transport":
				manager.setTransport(change.value);
				break;
			case "retry":
				manager.setRetryEnabled(change.value);
				break;
			case "idleTimeoutMs":
				manager.setHttpIdleTimeoutMs(change.value);
				break;
			case "shellPath":
				manager.setShellPath(change.value ?? undefined);
				break;
			case "shellPrefix":
				manager.setShellCommandPrefix(change.value ?? undefined);
				break;
			case "analytics":
				manager.setEnableAnalytics(change.value);
				break;
			case "installTelemetry":
				manager.setEnableInstallTelemetry(change.value);
				break;
			case "outputPad":
				manager.setOutputPad(change.value);
				break;
		}
		// The SDK queues writes and records failures (such as a file it could not parse) instead of throwing.
		await manager.flush();
		const errors = manager.drainErrors();
		if (errors.length > 0) throw new Error(errors.map(({ error }) => error.message).join("\n"));
	}

	/** The `externalEditor` a settings file sets (the project's when trusted, else the user's); "" when unset. */
	editorSetting(project: ProjectContext | null): string {
		const settings = project
			? SettingsManager.create(project.folder, this.agentDir, { projectTrusted: project.trusted }).getSettings()
			: this.user.getSettings();
		return typeof settings.externalEditor === "string" ? settings.externalEditor : "";
	}

	/** The external editor for a project (its settings when trusted) or the user: the setting, $VISUAL, $EDITOR, … */
	editorCommand(project: ProjectContext | null): string {
		if (!project) return this.user.getExternalEditorCommand();
		return SettingsManager.create(project.folder, this.agentDir, {
			projectTrusted: project.trusted,
		}).getExternalEditorCommand();
	}

	/** The transcripts' spacing, from the user's `outputPad` as last read. */
	outputPad(): 0 | 1 {
		return this.user.getOutputPad();
	}

	// The SDK's getters pass some invalid values through and throw on others (a negative token count); the page
	// shows both as unset.
	private effective<K extends SharedKey>(key: K): SharedValues[K] | null {
		const getter = FIELDS[key].value;
		if (!getter) return null;
		let value: SharedValues[K] | undefined;
		try {
			value = getter(this.user);
		} catch {
			return null;
		}
		return value !== undefined && validators.get(key)?.Check(value) ? value : null;
	}
}

// Trust boundary: settings files are written by hand and the SDK does not validate them.
function valueAt<K extends SharedKey>(key: K, settings: object): SharedValues[K] | null {
	let value: unknown = settings;
	for (const step of FIELDS[key].path) {
		if (typeof value !== "object" || value === null) return null;
		value = (value as Record<string, unknown>)[step];
	}
	// The validator checked the value against this key's schema.
	return validators.get(key)?.Check(value) ? (value as SharedValues[K]) : null;
}
