// The permission settings the desktop shows from the CLI's user settings (~/.diffra/agent/settings.json): the
// approval mode new sessions start in, which it also changes, and Auto-approve's classifier hints and the
// sandbox, which the SDK reads but has no setters for yet (proposed core prerequisite C13).
import { join } from "node:path";
import { SettingsManager } from "@diffra-ai/cli";
import type { ApprovalTier } from "../shared/decisions.ts";
import type { PermissionSettings } from "../shared/ipc.ts";

// The CLI's default time limit of one classifier request (settings-defaults.ts in the SDK).
const CLASSIFIER_TIMEOUT_MS = 10_000;

/** The user's permission settings, shared with the CLI. */
export class Permissions {
	private readonly manager: SettingsManager;
	private readonly file: string;

	constructor(agentDir: string) {
		// Only user settings: the sandbox is read from them alone, and no project is open here.
		this.manager = SettingsManager.create(agentDir, agentDir, { projectTrusted: false });
		this.file = join(agentDir, "settings.json");
	}

	/** Reads the file again, for changes the CLI made, and returns what the settings page shows. */
	async read(): Promise<PermissionSettings> {
		await this.manager.reload();
		const autoMode = this.manager.getGlobalSettings().permissions?.autoMode;
		const hints = autoMode?.hints;
		return {
			approvalMode: this.manager.getApprovalMode(),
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

	/** Saves the mode new sessions start in, for the user; the CLI starts in it too. */
	async setApprovalMode(mode: ApprovalTier): Promise<void> {
		await this.manager.reload();
		this.manager.setApprovalMode(mode, "global");
		await this.manager.flush();
		const errors = this.manager.drainErrors();
		if (errors.length > 0) throw new Error(errors.map(({ error }) => error.message).join("\n"));
	}
}
