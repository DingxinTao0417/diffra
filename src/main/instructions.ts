// The instruction files Diffra adds to the prompt in a folder, for Settings › Instruction files: the context files
// (AGENTS.md, CLAUDE.md and their overrides) from the agent folder and the folder and its parents, through the SDK's
// own loader, and SYSTEM.md and APPEND_SYSTEM.md, which replace and extend the system prompt.
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { loadProjectContextFiles } from "@diffra-ai/cli";
import type { InstructionFile, InstructionFiles } from "../shared/settings.ts";

/** The files that apply in `folder`, in the order the prompt gets them; `.diffra` files only when it is trusted. */
export function readInstructionFiles(folder: string, agentDir: string, trusted: boolean): InstructionFiles {
	const root = resolve(folder);
	const files: InstructionFile[] = loadProjectContextFiles({ cwd: folder, agentDir }).map(({ path, content }) => ({
		kind: "context",
		level:
			resolve(dirname(path)) === resolve(agentDir) ? "user" : resolve(dirname(path)) === root ? "folder" : "parent",
		path,
		content,
	}));
	const missing: InstructionFiles["missing"] = [];
	for (const [kind, name] of [
		["system", "SYSTEM.md"],
		["append", "APPEND_SYSTEM.md"],
	] as const) {
		const file = systemPromptFile(name, folder, agentDir, trusted);
		if (file) files.push({ kind, ...file, content: readFileSync(file.path, "utf8") });
		else missing.push(kind);
	}
	return { folder, files, missing };
}

/**
 * Where a system prompt file comes from. The SDK's resource loader finds it only while loading every resource (which
 * may install packages), so this follows its documented rule (docs/configuration.md): the trusted project's file
 * takes precedence over the agent folder's, and the two are not combined.
 */
function systemPromptFile(
	name: string,
	folder: string,
	agentDir: string,
	trusted: boolean,
): Pick<InstructionFile, "level" | "path"> | null {
	const project = join(folder, ".diffra", name);
	if (trusted && existsSync(project)) return { level: "project", path: project };
	const user = join(agentDir, name);
	return existsSync(user) ? { level: "user", path: user } : null;
}

/** Whether `path` is one of the files that apply in the folder, so a window can only open those. */
export function isInstructionFile(files: InstructionFiles, path: string): boolean {
	return files.files.some((file) => file.path === path);
}
