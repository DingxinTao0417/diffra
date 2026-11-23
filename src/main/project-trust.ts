// Whether a session folder is trusted: whether its project settings, extensions and packages load.
import { hasTrustRequiringProjectResources, ProjectTrustStore, SettingsManager } from "@diffra-ai/cli";

/**
 * Until S2 asks the user, a folder is trusted only as far as the CLI already decided: its stored decision
 * wins; a folder without project extensions or settings is trusted; one with them needs the "always"
 * default. Untrusted folders still run, without their project resources.
 */
export function projectTrusted(cwd: string, agentDir: string): boolean {
	const decision = new ProjectTrustStore(agentDir).get(cwd);
	if (decision !== null) return decision;
	if (!hasTrustRequiringProjectResources(cwd)) return true;
	return SettingsManager.create(cwd, agentDir, { projectTrusted: false }).getDefaultProjectTrust() === "always";
}
