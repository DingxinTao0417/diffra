// Project trust as the CLI decides it, plus the answers of the desktop's trust dialog: saved to the CLI's
// trust store (shared with the terminal), or kept for this app run only; and what Settings › Project trust shows and
// changes: a folder's state, the saved decisions and the default for folders without one.
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import {
	findTrustRequiringProjectResources,
	getProjectTrustOptions,
	getProjectTrustParentPath,
	type ProjectTrustOption,
	ProjectTrustStore,
	SettingsManager,
} from "@diffra-ai/cli";
import type { TrustChoice, TrustPrompt } from "../shared/ipc.ts";
import type { DefaultTrust, TrustDecision, TrustOverview } from "../shared/settings.ts";
import { samePath } from "./paths.ts";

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

	/** Whether a folder has a saved decision, its own or a parent's. */
	decided(folder: string): boolean {
		return new ProjectTrustStore(this.agentDir).get(folder) !== null;
	}

	/** What the settings page shows: the folder's state, the default, and every saved decision. */
	overview(folder: string | null): TrustOverview {
		const file = join(this.agentDir, "trust.json");
		let decisions: TrustDecision[] = [];
		let error: string | null = null;
		try {
			decisions = savedDecisions(file);
		} catch (failure) {
			error = failure instanceof Error ? failure.message : String(failure);
		}
		const entry = folder !== null && error === null ? new ProjectTrustStore(this.agentDir).getEntry(folder) : null;
		return {
			current:
				folder === null
					? null
					: {
							folder,
							trusted: this.trusted(folder),
							thisRun: this.forThisRun.has(resolve(folder)),
							saved: entry && { path: entry.path, trusted: entry.decision, own: samePath(folder)(entry.path) },
							resources: findTrustRequiringProjectResources(folder),
						},
			defaultTrust: SettingsManager.create(this.agentDir, this.agentDir, {
				projectTrusted: false,
			}).getDefaultProjectTrust(),
			decisions,
			file,
			error,
		};
	}

	/** Saves a decision for a folder in the CLI's trust store, or removes the folder's own decision with null. */
	save(folder: string, trusted: boolean | null): void {
		this.forThisRun.delete(resolve(folder));
		new ProjectTrustStore(this.agentDir).set(folder, trusted);
	}

	/** Sets what folders without a decision get, in the user's settings (the CLI reads it from there only). */
	async setDefault(value: DefaultTrust): Promise<void> {
		const manager = SettingsManager.create(this.agentDir, this.agentDir, { projectTrusted: false });
		manager.setDefaultProjectTrust(value);
		await manager.flush();
		const errors = manager.drainErrors();
		if (errors.length > 0) throw new Error(errors.map(({ error }) => error.message).join("\n"));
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

/**
 * The trust store's saved decisions, sorted by folder. The SDK's store can look one folder up but not list them
 * (proposed core prerequisite C36), so this reads its file: an object of folders to true, false or null (removed).
 */
function savedDecisions(file: string): TrustDecision[] {
	if (!existsSync(file)) return [];
	// Trust boundary: the file is shared with the CLI and may be edited by hand.
	const parsed: unknown = JSON.parse(readFileSync(file, "utf8").replace(/^﻿/, ""));
	if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
		throw new Error(`${file} is not a JSON object.`);
	}
	return Object.entries(parsed)
		.filter((entry): entry is [string, boolean] => typeof entry[1] === "boolean")
		.map(([path, trusted]) => ({ path, trusted }))
		.sort((a, b) => a.path.localeCompare(b.path));
}
