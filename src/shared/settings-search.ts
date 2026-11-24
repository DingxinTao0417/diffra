// Search over the settings pages' fields: each field the pages show, by the page it is on, its label and its help.
// The navigation's search box lists the fields whose label or help holds the text, in the language shown.
import type { SettingsPage } from "./settings.ts";
import type { StringKey } from "./strings.ts";

/** A field of a settings page; `id` names its row on the page (`setting-<id>`), so a result can scroll to it. */
export interface SettingsField {
	page: SettingsPage;
	id: string;
	label: StringKey;
	help?: StringKey;
}

export const SETTINGS_FIELDS: readonly SettingsField[] = [
	{ page: "general", id: "language", label: "general.language", help: "general.languageHelp" },
	{ page: "general", id: "close", label: "general.close", help: "general.closeHelp" },
	{ page: "general", id: "login", label: "general.login", help: "general.loginHelp" },
	{ page: "general", id: "notifications", label: "general.notifications", help: "general.notificationsHelp" },
	{ page: "general", id: "default-folder", label: "general.defaultFolder", help: "general.defaultFolderHelp" },
	{ page: "general", id: "detail", label: "general.detail", help: "general.detailHelp" },
	{ page: "general", id: "send", label: "general.sendWhileRunning", help: "general.sendWhileRunningHelp" },
	{ page: "general", id: "queue", label: "general.queue", help: "general.queueHelp" },
	{ page: "general", id: "enter", label: "general.enter" },
	{ page: "general", id: "questions", label: "general.questions", help: "general.questionsHelp" },
	{ page: "general", id: "escape", label: "general.escape", help: "general.escapeHelp" },
	{ page: "general", id: "editor", label: "general.editor", help: "general.editorHelp" },
	{ page: "general", id: "tools", label: "general.defaultTools", help: "general.defaultToolsHelp" },
	{ page: "general", id: "codemode", label: "general.codemode", help: "general.codemodeHelp" },
	{ page: "general", id: "fast-model", label: "general.fastModel", help: "general.fastModelHelp" },
	{ page: "general", id: "web-search", label: "general.webSearchTool", help: "general.webSearchToolHelp" },
	{ page: "general", id: "search-model", label: "general.searchModel", help: "general.searchModelHelp" },
	{ page: "general", id: "open-pages", label: "general.openPages", help: "general.openPagesHelp" },
	{ page: "general", id: "search-limits", label: "general.limits", help: "general.limitsHelp" },
	{ page: "general", id: "session-dir", label: "general.sessionDir", help: "general.sessionDirHelp" },
	{ page: "general", id: "compact", label: "general.compact", help: "general.compactHelp" },
	{ page: "general", id: "branch-summary", label: "general.branchSummary" },
	{ page: "general", id: "resize", label: "general.resize" },
	{ page: "general", id: "block-images", label: "general.blockImages" },
	{ page: "general", id: "mermaid", label: "general.mermaid", help: "general.mermaidHelp" },
	{ page: "general", id: "cost-notices", label: "general.costNotices" },
	{ page: "general", id: "transport", label: "general.transport" },
	{ page: "general", id: "proxy", label: "general.proxy" },
	{ page: "general", id: "retry", label: "general.retry", help: "general.retryHelp" },
	{ page: "general", id: "shell", label: "general.shell", help: "general.shellHelp" },
	{ page: "general", id: "analytics", label: "general.analytics" },
	{ page: "appearance", id: "mode", label: "appearance.mode", help: "appearance.modeHelp" },
	{ page: "appearance", id: "theme", label: "appearance.theme", help: "appearance.themeHelp" },
	{ page: "appearance", id: "accent", label: "appearance.accent" },
	{ page: "appearance", id: "ui-font", label: "appearance.uiFont" },
	{ page: "appearance", id: "code-font", label: "appearance.codeFont" },
	{ page: "appearance", id: "density", label: "appearance.density", help: "appearance.densityHelp" },
	{ page: "appearance", id: "theme-files", label: "appearance.files" },
	{ page: "models", id: "default-model", label: "defaults.model", help: "defaults.modelHelp" },
	{ page: "models", id: "default-thinking", label: "defaults.thinking", help: "defaults.thinkingHelp" },
	{ page: "models", id: "model-thinking", label: "defaults.perModel", help: "defaults.perModelHelp" },
	{ page: "models", id: "cache-warming", label: "defaults.warming", help: "defaults.warmingHelp" },
	{ page: "permissions", id: "approval-mode", label: "permissions.defaultMode" },
	{ page: "permissions", id: "auto-rules", label: "permissions.autoRules" },
	{ page: "permissions", id: "classify-all", label: "permissions.classifyAll", help: "permissions.classifyAllHelp" },
	{ page: "permissions", id: "sandbox", label: "permissions.sandbox", help: "permissions.sandboxModeHelp" },
	{ page: "permissions", id: "network", label: "permissions.network" },
	{ page: "permissions", id: "writable", label: "permissions.writable", help: "permissions.writableHelp" },
	{ page: "permissions", id: "sites", label: "permissions.sites", help: "permissions.sitesHelp" },
	{ page: "trust", id: "default-trust", label: "trust.defaultLabel", help: "trust.defaultHelp" },
	{ page: "trust", id: "saved-trust", label: "trust.saved" },
	{ page: "subagents", id: "agents-background", label: "subagents.background" },
	{ page: "subagents", id: "agents-depth", label: "subagents.depth" },
	{ page: "subagents", id: "agents-parallel", label: "subagents.parallel" },
	{ page: "memory", id: "memory-auto", label: "memory.auto", help: "memory.autoHelp" },
	{ page: "memory", id: "memory-dream", label: "memory.dream", help: "memory.dreamHelp" },
	{ page: "memory", id: "memory-limits", label: "memory.limits", help: "memory.limitsHelp" },
	{ page: "worktrees", id: "worktree-links", label: "worktrees.links", help: "worktrees.linksHelp" },
	{ page: "worktrees", id: "worktree-indicator", label: "worktrees.indicator" },
	{ page: "worktrees", id: "lsp", label: "worktrees.lsp", help: "worktrees.lspNote" },
	{ page: "instructions", id: "instruction-files", label: "instructions.order", help: "instructions.intro" },
	{ page: "extensions", id: "packages", label: "extensions.packages", help: "extensions.searchPackages" },
	{ page: "extensions", id: "builtin", label: "extensions.builtin", help: "extensions.searchBuiltin" },
	{ page: "extensions", id: "skills", label: "extensions.skills" },
	{ page: "extensions", id: "prompts", label: "extensions.prompts" },
	{ page: "extensions", id: "issues", label: "extensions.issues", help: "extensions.desktopNote" },
	{ page: "mcp", id: "mcp-servers", label: "extensions.mcp", help: "mcp.searchHelp" },
	{ page: "mcp", id: "mcp-exposure", label: "mcp.exposure", help: "mcp.exposureHelp" },
	{ page: "hooks", id: "hooks-list", label: "settings.hooks", help: "hooks.intro" },
	{ page: "hooks", id: "run-hooks", label: "hooks.run", help: "hooks.runLabel" },
	{ page: "about", id: "auto-update", label: "about.autoCheck", help: "about.autoCheckHelp" },
	{ page: "about", id: "environment", label: "about.environment" },
	{ page: "report", id: "report-logs", label: "report.logs" },
];

/** The fields whose label or help, as `translate` gives them, holds `query` (any case); none for an empty query. */
export function searchFields(query: string, translate: (key: StringKey) => string): SettingsField[] {
	const needle = query.trim().toLocaleLowerCase();
	if (needle === "") return [];
	return SETTINGS_FIELDS.filter((field) =>
		[field.label, field.help].some((key) => key !== undefined && translate(key).toLocaleLowerCase().includes(needle)),
	);
}
