// The subagent definition files Settings › Subagents lists: Markdown files with frontmatter in the agent folder's
// `agents/` and, in a trusted project, `.diffra/agents/` (the folders docs/subagents.md names). The SDK shares
// neither its loaded definitions nor its built-in agents with apps (proposed core prerequisite C37), so the page
// lists the files with what their frontmatter says, read-only.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { parseFrontmatter } from "@diffra-ai/cli";
import type { SubagentFile, SubagentFiles } from "../shared/settings.ts";

/** The user's definition files and, when `project` is a trusted folder, the project's. */
export function readSubagentFiles(
	agentDir: string,
	project: { folder: string; trusted: boolean } | null,
): SubagentFiles {
	const userFolder = join(agentDir, "agents");
	const projectFolder = project?.trusted ? join(project.folder, ".diffra", "agents") : null;
	return {
		userFolder,
		projectFolder,
		files: [...(projectFolder ? readFolder(projectFolder, "project") : []), ...readFolder(userFolder, "user")],
	};
}

function readFolder(folder: string, level: SubagentFile["level"]): SubagentFile[] {
	if (!existsSync(folder)) return [];
	return readdirSync(folder)
		.filter((name) => name.endsWith(".md"))
		.sort()
		.map((name) => readFile(join(folder, name), level));
}

// Trust boundary: definition files are written by hand; a file the frontmatter parser rejects keeps its file name.
function readFile(path: string, level: SubagentFile["level"]): SubagentFile {
	const fallback = basename(path, ".md");
	let frontmatter: Record<string, unknown> = {};
	let unreadable = false;
	try {
		frontmatter = parseFrontmatter(readFileSync(path, "utf8").replace(/\r\n?/g, "\n")).frontmatter;
	} catch {
		// Listed by its file name; the agent tool reports why it skips the file.
		unreadable = true;
	}
	const text = (value: unknown) => (typeof value === "string" && value.trim() !== "" ? value.trim() : null);
	const tools = frontmatter.tools;
	return {
		name: text(frontmatter.name) ?? fallback,
		description: text(frontmatter.description),
		tools: Array.isArray(tools)
			? tools.filter((tool): tool is string => typeof tool === "string")
			: typeof tools === "string"
				? tools
						.split(",")
						.map((tool) => tool.trim())
						.filter(Boolean)
				: null,
		model: text(frontmatter.model),
		level,
		path,
		unreadable: unreadable || text(frontmatter.description) === null,
	};
}
