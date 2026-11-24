// What the Extensions view, its MCP servers tab and Settings › Hooks show: the
// packages and resources the CLI's package manager resolves for a scope, the built-in extensions, skills and prompt
// templates, the issues sessions report, the MCP servers of the user's and a project's mcp.json with what a session
// shows of them, and the hooks of both settings files. Install, update, remove and every resource switch go through
// the SDK; the MCP files are edited as the SDK's own helpers edit them (it has no lock on them and does not export the
// helpers: proposed C40).
import { type Static, Type } from "typebox";

/** Where a package or a resource is declared: the user's settings or the project's `.diffra/settings.json`. */
export type ResourceScope = "user" | "project";
export const ResourceScopeSchema = Type.Union([Type.Literal("user"), Type.Literal("project")]);

/** The kinds of resources a package provides, as the SDK's settings name them. */
export const RESOURCE_KINDS = ["extensions", "skills", "prompts", "themes"] as const;
export type ResourceKind = (typeof RESOURCE_KINDS)[number];

/** One file a package provides, and whether its settings load it. */
export interface PackageResource {
	kind: ResourceKind;
	path: string;
	/** As `diffra config` names it: a skill by its folder, an extension by its file (and folder). */
	name: string;
	enabled: boolean;
}

/** A configured package: npm, git or a local folder, the way `diffra install` takes them. */
export interface ExtensionPackage {
	source: string;
	scope: ResourceScope;
	kind: "npm" | "git" | "local";
	/** The settings narrow what it loads ("filtered"). */
	filtered: boolean;
	/** Where it is on disk; null when it is not installed (it installs when a session starts). */
	installedPath: string | null;
	/** Its package.json version. */
	version: string | null;
	/** A git checkout's commit, short. */
	commit: string | null;
	resources: PackageResource[];
}

/** One of the CLI's built-in extensions (`builtin:<name>`), and the scope whose settings decide it. */
export interface BuiltinExtension {
	name: string;
	enabled: boolean;
	scope: ResourceScope;
}

/** Where a skill or prompt template comes from. */
export type ResourceOrigin =
	| { kind: "package"; source: string; scope: ResourceScope }
	/** The conventional folder: `<agent dir>/skills`, `.diffra/prompts` and the like. */
	| { kind: "folder"; scope: ResourceScope }
	/** A path the settings' own `skills` or `prompts` list names. */
	| { kind: "settings"; scope: ResourceScope };

export interface SkillInfo {
	name: string;
	description: string;
	/** Its SKILL.md (or Markdown file), to open. */
	path: string;
	/** The resource the settings name and its switch writes: the skill's folder or file. */
	resource: string;
	origin: ResourceOrigin;
	enabled: boolean;
	/** False when its frontmatter says `disable-model-invocation`: only `/skill:<name>` runs it. */
	modelInvocation: boolean;
	/** Another enabled skill of the same name loads instead: where that one comes from. */
	shadowedBy: ResourceOrigin | null;
}

export interface PromptInfo {
	name: string;
	description: string;
	argumentHint: string | null;
	path: string;
	origin: ResourceOrigin;
	enabled: boolean;
	/** Another enabled template of the same name loads instead: where that one comes from. */
	shadowedBy: ResourceOrigin | null;
}

/** A problem sessions report about their extensions, for the issues list. */
export type ExtensionIssue =
	| { kind: "load-error"; path: string; error: string }
	| { kind: "warning"; text: string }
	| { kind: "conflict"; text: string }
	/** An extension asked for terminal-only UI the desktop cannot host; `what` names the call. */
	| { kind: "desktop"; what: DesktopUnsupported; key: string | null }
	| { kind: "runtime-error"; path: string; event: string; error: string; stack: string | null };

/** The extension UI calls the desktop does not host (design §5). */
export type DesktopUnsupported = "custom" | "widget" | "header" | "footer" | "editor" | "terminal-input";

/** What the Extensions view shows for a scope. */
export interface ExtensionsView {
	scope: ResourceScope;
	userFile: string;
	/** The project the Project scope is about; null in the User scope. */
	project: { folder: string; file: string; trusted: boolean } | null;
	packages: ExtensionPackage[];
	builtins: BuiltinExtension[];
	skills: SkillInfo[];
	prompts: PromptInfo[];
	/** What the open sessions (of the project, in its scope) reported, each issue once. */
	issues: ExtensionIssue[];
	/** DIFFRA_OFFLINE is set: installs and updates skip the network, as in the CLI. */
	offline: boolean;
}

/** Where a package source would land, said before it runs. */
export interface InstallPlan {
	source: string;
	scope: ResourceScope;
	kind: ExtensionPackage["kind"];
	/** The folder it is installed into (npm, git), or the folder it loads from without copying (local). */
	folder: string;
	/** The settings file that declares it. */
	settingsFile: string;
}

/** The install, update or removal that runs or ran last, on the `packages` stream. */
export type PackageTask =
	| { kind: "idle" }
	| { kind: "running"; action: PackageAction; source: string; scope: ResourceScope | null; message: string | null }
	| { kind: "done"; action: PackageAction; source: string; scope: ResourceScope | null; results: string[] }
	| { kind: "failed"; action: PackageAction; source: string; scope: ResourceScope | null; error: string };

export type PackageAction = "install" | "update" | "remove";

/** A package update the registry or the remote has, by source and scope. */
export interface PackageUpdateInfo {
	source: string;
	scope: ResourceScope;
}

/** A resource switch: a package's file, a skill or prompt template, or a built-in extension. */
export const ResourceToggleSchema = Type.Object({
	kind: Type.Enum([...RESOURCE_KINDS]),
	path: Type.String({ minLength: 1, maxLength: 4096 }),
	enabled: Type.Boolean(),
});
export type ResourceToggle = Static<typeof ResourceToggleSchema>;

/** How an MCP server's tools reach the model. */
export const MCP_EXPOSURES = ["codemode", "deferred", "direct", "hidden"] as const;
export type McpExposure = (typeof MCP_EXPOSURES)[number];

/** An MCP server as the Add and Edit dialogs write it: a command (stdio) or a URL (streamable HTTP). */
export const McpServerSpecSchema = Type.Union([
	Type.Object({
		kind: Type.Literal("stdio"),
		command: Type.String({ minLength: 1, maxLength: 4096 }),
		args: Type.Array(Type.String({ maxLength: 4096 }), { maxItems: 100 }),
		env: Type.Record(Type.String({ minLength: 1, maxLength: 200 }), Type.String({ maxLength: 4096 })),
	}),
	Type.Object({
		kind: Type.Literal("http"),
		url: Type.String({ minLength: 1, maxLength: 4096 }),
		headers: Type.Record(Type.String({ minLength: 1, maxLength: 200 }), Type.String({ maxLength: 4096 })),
	}),
]);
export type McpServerSpec = Static<typeof McpServerSpecSchema>;

/** Server names mcp.json allows: letters, digits, `_` and `-`. */
export const MCP_SERVER_NAME = "^[A-Za-z0-9_-]{1,64}$";

/** What a session shows of a server: the tools its MCP extension registered, or none yet. */
export type McpSessionState =
	| { kind: "tools"; count: number }
	/** No tools registered: still connecting, failed, waiting for a sign-in or unused; the SDK does not say (C40). */
	| { kind: "none" };

/** One server of the user's or the project's mcp.json. */
export interface McpServerInfo {
	name: string;
	/** "global" is the user's `<agent dir>/mcp.json`; a project entry replaces a global one of the same name. */
	scope: "global" | "project";
	/** The file that defines it. */
	file: string;
	spec: McpServerSpec;
	enabled: boolean;
	exposure: McpExposure;
	description: string | null;
	/** The project's mcp.json overrides this global server's `enabled` or `exposure`. */
	override: { enabled: boolean | null; exposure: McpExposure | null } | null;
	/** An HTTP server without an Authorization header signs in with OAuth when it asks. */
	oauth: boolean;
	/** What the page's session shows of it; null without an open session. */
	session: McpSessionState | null;
}

/** What the MCP servers tab shows. */
export interface McpView {
	userFile: string;
	/** The project's mcp.json, when the project is trusted (the SDK reads it only then). */
	project: { folder: string; file: string; trusted: boolean } | null;
	servers: McpServerInfo[];
	/** Files or entries the SDK would skip, with why. */
	errors: string[];
	/** The session whose state the page shows and where Sign in runs; null without an open session there. */
	session: { id: string; title: string | null } | null;
	/** The log file servers write to. */
	logFile: string;
	/** Codemode and tool search are both off, so codemode and deferred tools cannot be called. */
	unreachable: boolean;
}

/** The end of the log lines one server wrote to mcp.log. */
export interface McpLog {
	file: string;
	lines: string[];
}

/** The hook events the CLI runs. */
export const HOOK_EVENTS = [
	"PreToolUse",
	"PostToolUse",
	"PostToolUseFailure",
	"UserPromptSubmit",
	"SessionStart",
	"SessionEnd",
	"Stop",
	"StopFailure",
	"SubagentStart",
	"SubagentStop",
	"PreCompact",
	"PostCompact",
	"FileChanged",
] as const;
export type HookEvent = (typeof HOOK_EVENTS)[number];

/** One configured hook, as its settings file has it. */
export interface HookInfo {
	event: HookEvent;
	matcher: string | null;
	sequential: boolean;
	type: "command" | "http" | "prompt";
	/** The command, URL or prompt. */
	target: string;
	name: string | null;
	statusMessage: string | null;
	timeoutSeconds: number | null;
	async: boolean;
	once: boolean;
	model: string | null;
	scope: ResourceScope;
}

/** What Settings › Hooks shows. */
export interface HooksView {
	hooks: HookInfo[];
	/** `disableAllHooks` in the user's settings, or the project's when it sets it. */
	disabled: boolean;
	userFile: string;
	project: { folder: string; file: string; trusted: boolean } | null;
	/** Entries the hooks extension would skip, with why. */
	warnings: string[];
}
