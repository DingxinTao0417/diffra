// Project trust as the CLI decides it, plus the answers of the desktop's trust dialog: saved to the CLI's
// trust store (shared with the terminal), or kept for this app run only.
import { resolve } from "node:path";
import {
	findTrustRequiringProjectResources,
	getProjectTrustOptions,
	getProjectTrustParentPath,
	type ProjectTrustOption,
	ProjectTrustStore,
	SettingsManager,
} from "@diffra-ai/cli";
import type { TrustChoice, TrustPrompt } from "../shared/ipc.ts";

/** Trust decisions of one app run, over the CLI's stored ones. */
export class ProjectTrust {
	private readonly agentDir: string;
	// Folders trusted or not "for this session only"; forgotten when the app quits.
	private readonly forThisRun = new Map<string, boolean>();

	constructor(agentDir: string) {
		this.agentDir = agentDir;
	}

	/**
	 * Whether sessions in the folder load its project resources: this run's answer, else the stored decision
	 * (the closest folder wins), else trusted without resources that need it, else the "always" default.
	 */
	trusted(cwd: string): boolean {
		const answer = this.forThisRun.get(resolve(cwd));
		if (answer !== undefined) return answer;
		const decision = new ProjectTrustStore(this.agentDir).get(cwd);
		if (decision !== null) return decision;
		if (findTrustRequiringProjectResources(cwd).length === 0) return true;
		return this.defaultTrust(cwd) === "always";
	}

	/** What the trust dialog asks about the folder, or null when nothing needs asking. */
	prompt(folder: string): TrustPrompt | null {
		if (this.forThisRun.has(resolve(folder))) return null;
		if (new ProjectTrustStore(this.agentDir).get(folder) !== null) return null;
		const resources = findTrustRequiringProjectResources(folder);
		if (resources.length === 0 || this.defaultTrust(folder) !== "ask") return null;
		return { folder, resources, parent: getProjectTrustParentPath(folder) ?? null };
	}

	/** Applies the dialog's answer: saved for the folder or its parent, or kept for this run. */
	decide(folder: string, choice: TrustChoice): void {
		const parent = getProjectTrustParentPath(folder);
		const option = getProjectTrustOptions(folder, { includeSessionOnly: true }).find(matches(choice, parent));
		if (!option) throw new Error(`"${choice}" is not offered for ${folder}.`);
		if (option.updates.length > 0) new ProjectTrustStore(this.agentDir).setMany(option.updates);
		else this.forThisRun.set(resolve(folder), option.trusted);
	}

	private defaultTrust(cwd: string): string {
		return SettingsManager.create(cwd, this.agentDir, { projectTrusted: false }).getDefaultProjectTrust();
	}
}

// The SDK's options differ by what they trust and where they save it; session-only ones save nowhere.
function matches(choice: TrustChoice, parent: string | undefined): (option: ProjectTrustOption) => boolean {
	switch (choice) {
		case "trust":
			return (option) => option.trusted && option.savedPath !== undefined && option.savedPath !== parent;
		case "trust-parent":
			return (option) => option.trusted && parent !== undefined && option.savedPath === parent;
		case "session":
			return (option) => option.trusted && option.savedPath === undefined;
		case "deny":
			return (option) => !option.trusted && option.savedPath !== undefined;
		case "deny-session":
			return (option) => !option.trusted && option.savedPath === undefined;
	}
}
