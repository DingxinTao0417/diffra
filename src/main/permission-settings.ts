// The permission settings the desktop shows from the CLI's settings: the approval mode new sessions start in, for
// the user (~/.diffra/agent/settings.json) or a project (.diffra/settings.json), which it also changes, and
// Auto-approve's classifier hints and the sandbox, which the SDK reads from the user's settings but has no setters
// for yet (proposed core prerequisite C13).
import { join } from "node:path";
import { SettingsManager } from "@diffra-ai/cli";
import { APPROVAL_MODES, type ApprovalTier } from "../shared/decisions.ts";
import type { PermissionSettings } from "../shared/ipc.ts";

// The CLI's default time limit of one classifier request (settings-defaults.ts in the SDK).
const CLASSIFIER_TIMEOUT_MS = 10_000;

/** The permission settings, shared with the CLI. */
export class Permissions {
	private readonly agentDir: string;
	private readonly manager: SettingsManager;
	private readonly file: string;

	constructor(agentDir: string) {
		this.agentDir = agentDir;
		// Only user settings: the sandbox is read from them alone.
		this.manager = SettingsManager.create(agentDir, agentDir, { projectTrusted: false });
		this.file = join(agentDir, "settings.json");
	}

	/**
	 * Reads the files again, for changes the CLI made, and returns what the settings page shows; with a project, also
	 * the approval mode its settings file holds, whether or not sessions there load it.
	 */
	async read(project: { folder: string; trusted: boolean } | null): Promise<PermissionSettings> {
		await this.manager.reload();
		const autoMode = this.manager.getGlobalSettings().permissions?.autoMode;
		const hints = autoMode?.hints;
		const projectMode =
			project &&
			SettingsManager.create(project.folder, this.agentDir, { projectTrusted: true }).getProjectSettings()
				.approvalMode;
		return {
			approvalMode: this.manager.getApprovalMode(),
			project: project && {
				folder: project.folder,
				file: join(project.folder, ".diffra", "settings.json"),
				trusted: project.trusted,
				// Trust boundary: the project's file is written by hand.
				approvalMode: APPROVAL_MODES.find((mode) => mode === projectMode) ?? null,
			},
			autoMode: {
				allow: hints?.allow ?? [],
				softDeny: [...(hints?.softDeny ?? []), ...(hints?.deny ?? [])],
				hardDeny: hints?.hardDeny ?? [],
				environment: autoMode?.environment ?? [],
				classifyAllShell: autoMode?.classifyAllShell === true,
				timeoutMs: autoMode?.classifier?.timeouts?.stage1Ms ?? CLASSIFIER_TIMEOUT_MS,
			},
			sandbox: this.manager.getSandboxSettings(),
			file: this.file,
		};
	}

	/** Saves the mode new sessions start in, for the user, or for a project the caller checked is trusted. */
	async setApprovalMode(mode: ApprovalTier, project: string | null): Promise<void> {
		// The SDK writes project settings only through a manager that trusts the project.
		const manager = project ? SettingsManager.create(project, this.agentDir, { projectTrusted: true }) : this.manager;
		await manager.reload();
		manager.setApprovalMode(mode, project ? "project" : "global");
		await manager.flush();
		const errors = manager.drainErrors();
		if (errors.length > 0) throw new Error(errors.map(({ error }) => error.message).join("\n"));
	}
}
