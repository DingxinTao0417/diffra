// The Extensions view: the packages, built-in extensions, skills and prompt templates the CLI's package manager
// resolves for a scope, as `diffra config` lists them (resolving installs nothing: a package that is not installed
// shows as such and installs when a session starts), and the writes, all through the SDK: install, update and
// remove with `DefaultPackageManager` (one at a time, followed on the `packages` stream), and every resource switch
// with the settings setters `diffra config` uses, written the way it writes them. After a change the open sessions it
// concerns load their resources again. The issues come from the open sessions, which load the extensions; this view
// never runs extension code.
import { readFileSync, statSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import {
	DefaultPackageManager,
	loadSkills,
	type PackageSource,
	parseFrontmatter,
	type ResolvedResource,
	SettingsManager,
} from "@diffra-ai/cli";
import {
	type BuiltinExtension,
	type ExtensionIssue,
	type ExtensionPackage,
	type ExtensionsView,
	type InstallPlan,
	type PackageAction,
	type PackageResource,
	type PackageTask,
	type PackageUpdateInfo,
	type PromptInfo,
	RESOURCE_KINDS,
	type ResourceKind,
	type ResourceOrigin,
	type ResourceScope,
	type ResourceToggle,
	type SkillInfo,
} from "../shared/extensions.ts";
import type { SlashCommand } from "../shared/ipc.ts";
import type { ProjectContext } from "./cli-settings.ts";
import { Stream } from "./streams.ts";

export interface ExtensionsOptions {
	agentDir: string;
	/** The names of the built-in extensions sessions load, resolved as `builtin:<name>`. */
	builtins: string[];
	/** The issues the open sessions reported: of the folder's sessions, or of every session (null). */
	issues: (folder: string | null) => ExtensionIssue[];
	/** A git checkout's commit, short; null when git cannot say. */
	commit: (folder: string) => Promise<string | null>;
	/**
	 * Makes the open sessions a change concerns load their resources again: those in the folder after a change to a
	 * project's settings, every one (null) after a change to the user's.
	 */
	reload: (folder: string | null) => Promise<unknown>;
}

const BUILTIN = "builtin:";

// The commands the composer recommends that built-in extensions register, with the descriptions they register
// (the approval extension's /plan, the goals extension's /goal), for a session that does not exist yet.
const BUILTIN_COMMANDS: Array<{ extension: string; command: SlashCommand }> = [
	{
		extension: "approval",
		command: {
			name: "plan",
			description: "Enter plan mode, optionally with a request to plan; /plan exit restores the previous mode",
			source: "extension",
			hint: null,
		},
	},
	{
		extension: "goals",
		command: {
			name: "goal",
			description:
				"Set or control a session goal: [<objective> | set <objective> | edit <objective> | pause | resume | clear]",
			source: "extension",
			hint: null,
		},
	},
];

/** The packages and resources of a scope, and the writes the page makes through the SDK. */
export class Extensions {
	readonly stream: Stream<"packages">;
	private readonly options: ExtensionsOptions;
	private task: PackageTask = { kind: "idle" };

	constructor(options: ExtensionsOptions) {
		this.options = options;
		this.stream = new Stream("packages", null, () => this.task);
	}

	/** What the page shows: the user's scope without a project, else the project's (with the user's beneath it). */
	async read(project: ProjectContext | null): Promise<ExtensionsView> {
		const { manager, packages } = this.open(project);
		const resolved = await packages.resolve(async () => "skip");
		const configured = await Promise.all(
			packages.listConfiguredPackages().map((entry) => this.describePackage(entry, resolved)),
		);
		const builtins = resolved.extensions
			.filter((resource) => resource.path.startsWith(BUILTIN))
			.map(
				(resource): BuiltinExtension => ({
					name: resource.path.slice(BUILTIN.length),
					enabled: resource.enabled,
					scope: resource.metadata.scope === "project" ? "project" : "user",
				}),
			);
		return {
			scope: project ? "project" : "user",
			userFile: join(this.options.agentDir, "settings.json"),
			project: project && {
				folder: project.folder,
				file: join(project.folder, ".diffra", "settings.json"),
				trusted: manager.isProjectTrusted(),
			},
			packages: configured,
			builtins,
			skills: readSkills(resolved.skills, project?.folder ?? this.options.agentDir, this.options.agentDir),
			prompts: readPrompts(resolved.prompts),
			issues: this.options.issues(project?.folder ?? null),
			offline: isOffline(),
		};
	}

	/**
	 * The `/` commands a session in the folder will have, read before it exists: the built-in extensions' commands the
	 * composer recommends (when those extensions are on), the prompt templates and, when the settings allow skill
	 * commands, the skills, as `SessionHost.commands` lists them. Other extensions' commands are known only once a
	 * session has loaded them.
	 */
	async commands(project: ProjectContext | null): Promise<SlashCommand[]> {
		const { manager, packages } = this.open(project);
		const resolved = await packages.resolve(async () => "skip");
		const on = (name: string) => resolved.extensions.some(({ path, enabled }) => enabled && path === BUILTIN + name);
		const folder = project?.folder ?? this.options.agentDir;
		const skills = manager.getEnableSkillCommands()
			? readSkills(resolved.skills, folder, this.options.agentDir).filter(
					(skill) => skill.enabled && !skill.shadowedBy,
				)
			: [];
		return [
			...BUILTIN_COMMANDS.filter(({ extension }) => on(extension)).map(({ command }) => command),
			...readPrompts(resolved.prompts)
				.filter((prompt) => prompt.enabled && !prompt.shadowedBy)
				.map(
					(prompt): SlashCommand => ({
						name: prompt.name,
						description: prompt.description || null,
						source: "prompt",
						hint: prompt.argumentHint,
					}),
				),
			...skills.map(
				(skill): SlashCommand => ({
					name: `skill:${skill.name}`,
					description: skill.description || null,
					source: "skill",
					hint: null,
				}),
			),
		];
	}

	/** Where a source would land and which settings file would declare it; throws for a source it cannot take. */
	plan(source: string, scope: ResourceScope, project: ProjectContext | null): InstallPlan {
		const base = this.scopeFolder(scope, project);
		const kind = sourceKind(source);
		const settingsFile = join(base, "settings.json");
		if (kind === "local") {
			const folder = localSource(source, project);
			return { source: folder, scope, kind, folder, settingsFile };
		}
		return { source, scope, kind, folder: join(base, kind), settingsFile };
	}

	/** Installs a source into a scope and declares it there, as `diffra install` does; the stream follows it. */
	install(source: string, scope: ResourceScope, project: ProjectContext | null): void {
		const plan = this.plan(source, scope, project);
		this.run("install", plan.source, scope, project, async (packages) => {
			await packages.installAndPersist(plan.source, { local: scope === "project" });
			return [];
		});
	}

	/** Updates a package, as `diffra update --extensions <source>` does; offline it checks nothing. */
	update(source: string, scope: ResourceScope, project: ProjectContext | null): void {
		this.run("update", source, scope, project, async (packages, results) => {
			await packages.update(source);
			return results;
		});
	}

	/** Removes a package and its declaration, as `diffra remove` does. */
	remove(source: string, scope: ResourceScope, project: ProjectContext | null): void {
		this.run("remove", source, scope, project, async (packages) => {
			if (!(await packages.removeAndPersist(source, { local: scope === "project" }))) {
				throw new Error(`No matching package found for ${source}`);
			}
			return [];
		});
	}

	/** Forgets a finished task, such as a failed install the user does not retry. */
	dismissTask(): void {
		if (this.task.kind !== "running") this.setTask({ kind: "idle" });
	}

	/** The configured packages that have a newer version or commit; nothing offline. */
	async checkUpdates(project: ProjectContext | null): Promise<PackageUpdateInfo[]> {
		const updates = await this.open(project).packages.checkForAvailableUpdates();
		return updates.map(({ source, scope }) => ({ source, scope }));
	}

	/**
	 * Turns a resource on or off in a scope, as `diffra config` does: a top-level resource or a built-in extension by
	 * a `+` or `-` entry in the settings' list of its kind, a package's file by one in the package's filter. In the
	 * Project scope a built-in extension gets a project override, removed again when it matches the user's choice.
	 */
	async toggle(change: ResourceToggle, scope: ResourceScope, project: ProjectContext | null): Promise<void> {
		const { manager, packages } = this.open(project);
		const resolved = await packages.resolve(async () => "skip");
		const resource = resolved[change.kind].find((candidate) => candidate.path === change.path);
		if (!resource) throw new Error(`${change.path} is not a ${change.kind} resource here.`);
		if (resource.path.startsWith(BUILTIN) && scope === "project") {
			setProjectBuiltin(manager, resource.path, change.enabled);
		} else {
			if (resource.metadata.scope !== scope) throw new Error(`${change.path} belongs to the other scope.`);
			if (resource.metadata.origin === "package") {
				writePackages(manager, scope, togglePackageFiles(packagesOf(manager, scope), [{ resource, ...change }]));
			} else {
				const base = scope === "project" && project ? join(project.folder, ".diffra") : this.options.agentDir;
				const entries = toggleEntry(listOf(manager, scope, change.kind), resource, change, base);
				writeList(manager, scope, change.kind, entries);
			}
		}
		await saved(manager);
		await this.reloadFor(scope, project);
	}

	/** Sets which files of a package load, in one write to the package's filter (the board's Choose resources). */
	async choose(
		source: string,
		scope: ResourceScope,
		choices: ResourceToggle[],
		project: ProjectContext | null,
	): Promise<void> {
		const { manager, packages } = this.open(project);
		const resolved = await packages.resolve(async () => "skip");
		const changes = choices.flatMap((choice) => {
			const resource = resolved[choice.kind].find(
				(candidate) =>
					candidate.path === choice.path &&
					candidate.metadata.origin === "package" &&
					candidate.metadata.source === source &&
					candidate.metadata.scope === scope,
			);
			if (!resource) throw new Error(`${choice.path} is not a file of ${source}.`);
			return resource.enabled === choice.enabled ? [] : [{ resource, ...choice }];
		});
		if (changes.length === 0) return;
		writePackages(manager, scope, togglePackageFiles(packagesOf(manager, scope), changes));
		await saved(manager);
		await this.reloadFor(scope, project);
	}

	private open(project: ProjectContext | null): { manager: SettingsManager; packages: DefaultPackageManager } {
		const { agentDir, builtins } = this.options;
		// The user's scope reads no project: the agent folder stands in for the working folder, as in cli-settings.ts.
		const cwd = project?.folder ?? agentDir;
		const manager = SettingsManager.create(cwd, agentDir, { projectTrusted: project?.trusted ?? false });
		const packages = new DefaultPackageManager({
			cwd,
			agentDir,
			settingsManager: manager,
			commandOutput: "capture",
			builtinExtensions: builtins,
		});
		return { manager, packages };
	}

	private reloadFor(scope: ResourceScope, project: ProjectContext | null): Promise<unknown> {
		return this.options.reload(scope === "project" ? (project?.folder ?? null) : null);
	}

	private scopeFolder(scope: ResourceScope, project: ProjectContext | null): string {
		if (scope === "user") return this.options.agentDir;
		if (!project) throw new Error("The Project scope needs a session's or workspace's folder.");
		if (!project.trusted) throw new Error(`${project.folder} is not trusted, so its project settings do not load.`);
		return join(project.folder, ".diffra");
	}

	private run(
		action: PackageAction,
		source: string,
		scope: ResourceScope,
		project: ProjectContext | null,
		work: (packages: DefaultPackageManager, results: string[]) => Promise<string[]>,
	): void {
		if (this.task.kind === "running") throw new Error(`Wait until ${this.task.source} is done.`);
		if (scope === "project") this.scopeFolder(scope, project);
		const { packages } = this.open(project);
		const results: string[] = [];
		packages.setProgressCallback((event) => {
			// `result` names a package an update changed ("npm:foo 1.2.0 -> 1.3.0"); the rest say what runs.
			if (event.type === "result" && event.message) results.push(event.message);
			else if ((event.type === "start" || event.type === "progress") && event.message) {
				this.setTask({ kind: "running", action, source, scope, message: event.message });
			}
		});
		this.setTask({ kind: "running", action, source, scope, message: null });
		work(packages, results)
			.then(async (done) => {
				// The task is done once the open sessions have it, so `/` lists what it brought; a session that fails to
				// reload does not undo the install.
				await this.reloadFor(scope, project).catch((error: unknown) =>
					console.error(`Sessions could not reload after the ${action} of ${source}`, error),
				);
				this.setTask({ kind: "done", action, source, scope, results: done });
			})
			.catch((error: unknown) =>
				this.setTask({
					kind: "failed",
					action,
					source,
					scope,
					error: error instanceof Error ? error.message : String(error),
				}),
			);
	}

	private setTask(task: PackageTask): void {
		this.task = task;
		this.stream.publish(task);
	}

	private async describePackage(
		entry: { source: string; scope: ResourceScope; filtered: boolean; installedPath?: string },
		resolved: Record<ResourceKind, ResolvedResource[]>,
	): Promise<ExtensionPackage> {
		const kind = sourceKind(entry.source);
		const installedPath = entry.installedPath ?? null;
		const resources = RESOURCE_KINDS.flatMap((resourceKind) =>
			resolved[resourceKind]
				.filter(
					(resource) =>
						resource.metadata.origin === "package" &&
						resource.metadata.source === entry.source &&
						resource.metadata.scope === entry.scope,
				)
				.map(
					(resource): PackageResource => ({
						kind: resourceKind,
						path: resource.path,
						name: resourceName(resourceKind, resource.path),
						enabled: resource.enabled,
					}),
				),
		);
		return {
			source: entry.source,
			scope: entry.scope,
			kind,
			filtered: entry.filtered,
			installedPath,
			version: installedPath ? packageVersion(installedPath) : null,
			commit: kind === "git" && installedPath ? await this.options.commit(installedPath) : null,
			resources,
		};
	}
}

/** npm, git or a local path, by the prefixes `diffra install` reads. */
export function sourceKind(source: string): ExtensionPackage["kind"] {
	if (source.startsWith("npm:")) return "npm";
	if (source.startsWith("git:") || /^(https?|ssh|git):\/\//i.test(source)) return "git";
	return "local";
}

/** Whether DIFFRA_OFFLINE turns the network off, read as the SDK reads it. */
function isOffline(): boolean {
	const value = process.env.DIFFRA_OFFLINE?.toLowerCase();
	return value === "1" || value === "true" || value === "yes";
}

// A local path the page installs: absolute, or relative to the project (the CLI's working folder); never relative
// to nothing, as the SDK would resolve it against the agent folder.
function localSource(source: string, project: ProjectContext | null): string {
	if (isAbsolute(source) || source.startsWith("~")) return source;
	if (!project) throw new Error(`Give the full path of ${source}, or open a project it is relative to.`);
	return resolve(project.folder, source);
}

// As `diffra config` names a resource: a skill by its folder, an extension by its folder and file.
function resourceName(kind: ResourceKind, path: string): string {
	if (path.startsWith(BUILTIN)) return path.slice(BUILTIN.length);
	const file = basename(path);
	const folder = basename(dirname(path));
	if (kind === "extensions" && folder !== "extensions") return `${folder}/${file}`;
	if (kind === "skills" && file === "SKILL.md") return folder;
	return file;
}

// Trust boundary: a package's package.json is a file on disk.
function packageVersion(folder: string): string | null {
	try {
		const parsed: unknown = JSON.parse(readFileSync(join(folder, "package.json"), "utf8"));
		if (typeof parsed !== "object" || parsed === null || !("version" in parsed)) return null;
		return typeof parsed.version === "string" ? parsed.version : null;
	} catch {
		return null;
	}
}

function originOf(resource: ResolvedResource): ResourceOrigin {
	const scope: ResourceScope = resource.metadata.scope === "project" ? "project" : "user";
	if (resource.metadata.origin === "package") return { kind: "package", source: resource.metadata.source, scope };
	return resource.metadata.source === "auto" ? { kind: "folder", scope } : { kind: "settings", scope };
}

// The skills of each resource through the SDK's loader; of two enabled skills with one name the first loads, as
// the resource loader keeps the first (project resources come first).
function readSkills(resources: ResolvedResource[], cwd: string, agentDir: string): SkillInfo[] {
	const skills: SkillInfo[] = [];
	const loaded = new Map<string, ResourceOrigin>();
	for (const resource of resources) {
		for (const skill of loadSkills({ cwd, agentDir, skillPaths: [resource.path], includeDefaults: false }).skills) {
			const winner = resource.enabled ? loaded.get(skill.name) : undefined;
			if (resource.enabled && winner === undefined) loaded.set(skill.name, originOf(resource));
			skills.push({
				name: skill.name,
				description: skill.description,
				path: skill.filePath,
				resource: resource.path,
				origin: originOf(resource),
				enabled: resource.enabled,
				modelInvocation: !skill.disableModelInvocation,
				shadowedBy: winner ?? null,
			});
		}
	}
	return skills;
}

// A template's name is its file's name; its description its frontmatter's or its first line (60 characters), as
// the SDK's loader reads them.
function readPrompts(resources: ResolvedResource[]): PromptInfo[] {
	const loaded = new Map<string, ResourceOrigin>();
	return resources.flatMap((resource): PromptInfo[] => {
		if (!isFile(resource.path)) return [];
		const name = basename(resource.path).replace(/\.md$/i, "");
		const { description, argumentHint } = promptFrontmatter(resource.path);
		const winner = resource.enabled ? loaded.get(name) : undefined;
		if (resource.enabled && winner === undefined) loaded.set(name, originOf(resource));
		return [
			{
				name,
				description,
				argumentHint,
				path: resource.path,
				origin: originOf(resource),
				enabled: resource.enabled,
				shadowedBy: winner ?? null,
			},
		];
	});
}

function isFile(path: string): boolean {
	try {
		return statSync(path).isFile();
	} catch {
		return false;
	}
}

// Trust boundary: templates are written by hand.
function promptFrontmatter(path: string): { description: string; argumentHint: string | null } {
	try {
		const { frontmatter, body } = parseFrontmatter(readFileSync(path, "utf8").replace(/\r\n?/g, "\n"));
		const hint = frontmatter["argument-hint"];
		let description = typeof frontmatter.description === "string" ? frontmatter.description : "";
		if (!description) {
			const first =
				body
					.split("\n")
					.find((line) => line.trim())
					?.trim() ?? "";
			description = first.length > 60 ? `${first.slice(0, 60)}...` : first;
		}
		return { description, argumentHint: typeof hint === "string" ? hint : null };
	} catch {
		return { description: "", argumentHint: null };
	}
}

// The settings writes below repeat `diffra config`'s (config-selector.ts in the SDK), which hosts cannot call.

function packagesOf(manager: SettingsManager, scope: ResourceScope): PackageSource[] {
	const settings = scope === "project" ? manager.getProjectSettings() : manager.getGlobalSettings();
	return [...(settings.packages ?? [])];
}

function writePackages(manager: SettingsManager, scope: ResourceScope, packages: PackageSource[]): void {
	if (scope === "project") manager.setProjectPackages(packages);
	else manager.setPackages(packages);
}

function listOf(manager: SettingsManager, scope: ResourceScope, kind: ResourceKind): string[] {
	const settings = scope === "project" ? manager.getProjectSettings() : manager.getGlobalSettings();
	return [...(settings[kind] ?? [])];
}

function writeList(manager: SettingsManager, scope: ResourceScope, kind: ResourceKind, entries: string[]): void {
	const project = scope === "project";
	switch (kind) {
		case "extensions":
			if (project) manager.setProjectExtensionPaths(entries);
			else manager.setExtensionPaths(entries);
			return;
		case "skills":
			if (project) manager.setProjectSkillPaths(entries);
			else manager.setSkillPaths(entries);
			return;
		case "prompts":
			if (project) manager.setProjectPromptTemplatePaths(entries);
			else manager.setPromptTemplatePaths(entries);
			return;
		case "themes":
			if (project) manager.setProjectThemePaths(entries);
			else manager.setThemePaths(entries);
			return;
	}
}

// What an entry of a resource list names, without its `+`, `-` or `!`.
function entryTarget(entry: string): string {
	return /^[+!-]/.test(entry) ? entry.slice(1) : entry;
}

/**
 * A top-level resource's list with its `+` or `-` entry replaced; `scopeBase` is the folder its settings resolve paths
 * from (the agent folder, or the project's `.diffra`).
 */
export function toggleEntry(
	entries: string[],
	resource: ResolvedResource,
	change: ResourceToggle,
	scopeBase: string,
): string[] {
	const pattern = resource.path.startsWith(BUILTIN)
		? resource.path
		: relative(resource.metadata.baseDir ?? scopeBase, resource.path);
	return [...entries.filter((entry) => entryTarget(entry) !== pattern), `${change.enabled ? "+" : "-"}${pattern}`];
}

/** The packages with each change's file turned on or off in its package's filter; an empty filter goes away. */
export function togglePackageFiles(
	packages: PackageSource[],
	changes: Array<{ resource: ResolvedResource; kind: ResourceKind; enabled: boolean }>,
): PackageSource[] {
	const next = [...packages];
	for (const { resource, kind, enabled } of changes) {
		const index = next.findIndex(
			(entry) => (typeof entry === "string" ? entry : entry.source) === resource.metadata.source,
		);
		const found = next[index];
		if (found === undefined) throw new Error(`${resource.metadata.source} is not declared in this scope.`);
		const entry = typeof found === "string" ? { source: found } : { ...found };
		const pattern = relative(resource.metadata.baseDir ?? dirname(resource.path), resource.path);
		const kept = (entry[kind] ?? []).filter((existing) => entryTarget(existing) !== pattern);
		entry[kind] = [...kept, `${enabled ? "+" : "-"}${pattern}`];
		next[index] = entry;
	}
	return next;
}

// A built-in extension in a project: a `+` or `-` override when it differs from the user's choice, else none.
function setProjectBuiltin(manager: SettingsManager, path: string, enabled: boolean): void {
	const kept = listOf(manager, "project", "extensions").filter((entry) => entryTarget(entry) !== path);
	const inherited = userBuiltinEnabled(manager.getGlobalSettings().extensions ?? [], path);
	writeList(
		manager,
		"project",
		"extensions",
		enabled === inherited ? kept : [...kept, `${enabled ? "+" : "-"}${path}`],
	);
}

// The user's last entry naming a built-in extension decides it; it loads unless one turns it off.
function userBuiltinEnabled(entries: readonly string[], path: string): boolean {
	const last = entries.findLast((entry) => entryTarget(entry) === path);
	return last === undefined || !/^[!-]/.test(last);
}

// The SDK queues writes and records failures (a file it could not parse) instead of throwing.
async function saved(manager: SettingsManager): Promise<void> {
	await manager.flush();
	const errors = manager.drainErrors();
	if (errors.length > 0) throw new Error(errors.map(({ error }) => error.message).join("\n"));
}
