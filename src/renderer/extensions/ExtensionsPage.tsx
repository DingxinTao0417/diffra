// The Extensions view, opened from the sidebar: packages (install by the sources `diffra install` takes, after saying
// where they land and that they run code; update, choose resources, remove), the built-in extensions, skills and
// prompt templates with their switches, and the issues the open sessions report, all of the user's (a project's own
// stay in its .diffra folder, managed there); and the MCP servers tab (McpServers). Every write goes through the SDK in main, which then reloads the open sessions
// the change concerns; an install runs in main and the view follows it on the `packages` stream.
import { useCallback, useEffect, useState } from "react";
import {
	type BuiltinExtension,
	type ExtensionIssue,
	type ExtensionPackage,
	type ExtensionsView,
	type InstallPlan,
	type PackageTask,
	type PackageUpdateInfo,
	type PromptInfo,
	RESOURCE_KINDS,
	type ResourceOrigin,
	type ResourceScope,
	type ResourceToggle,
	type SkillInfo,
} from "../../shared/extensions.ts";
import type { SettingsProject } from "../../shared/settings-project.ts";
import type { StringKey } from "../../shared/strings.ts";
import { useT } from "../i18n.tsx";
import { request } from "../request.ts";
import { Page, type Scope, Toggle, useFieldFocus, usePageData } from "../settings/controls.tsx";
import { usePackageTask } from "../streams.ts";
import { ChooseResourcesDialog } from "./ChooseResourcesDialog.tsx";
import { extensionsChanged, useExtensionsChanged } from "./changes.ts";
import { McpServers } from "./McpServers.tsx";

/** The view's tabs: Packages also lists the built-in extensions, skills, prompt templates and issues. */
export type ExtensionsTab = "packages" | "skills" | "prompts" | "mcp";

/** The board's names of the CLI's built-in extensions, in its order; others show their own name. */
const BUILTIN_LABELS: Record<string, StringKey> = {
	mcp: "builtin.mcp",
	approval: "builtin.approval",
	agents: "builtin.agents",
	memory: "builtin.memory",
	goals: "builtin.goals",
	cron: "builtin.cron",
	worktree: "builtin.worktree",
	"web-fetch": "builtin.webFetch",
	"web-search": "builtin.webSearch",
	hooks: "builtin.hooks",
	skills: "builtin.skills",
	todo: "builtin.todo",
	codemode: "builtin.codemode",
	"tool-search": "builtin.toolSearch",
	lsp: "builtin.lsp",
	questions: "builtin.questions",
	"llama.cpp": "builtin.llama",
};

/**
 * `project` is the folder the user works in, whose session the MCP servers tab shows; `tab` and `field` open the view at
 * an item a link names (a package or a built-in extension by its row, an MCP server by its name).
 */
export function ExtensionsPage({
	project,
	tab: startTab,
	field,
}: {
	project: SettingsProject | null;
	tab: ExtensionsTab;
	field: string | undefined;
}) {
	const t = useT();
	const [tab, setTab] = useState<ExtensionsTab>(startTab);
	// The user's extensions only: a null folder is the User scope everywhere below.
	const scope: Scope = "user";
	const folder = null;
	const projectFolder = project?.folder ?? null;
	const sessionId = project?.sessionId ?? null;
	const load = useCallback(
		() =>
			Promise.all([
				request("extensions.read", { folder }),
				request("mcp.read", { folder: projectFolder, sessionId }),
			]),
		[projectFolder, sessionId],
	);
	const { data, error, reload, fail } = usePageData(load);
	const [view, mcp] = data ?? [null, null];
	useFieldFocus(tab === "mcp" ? undefined : field, data !== null);
	useExtensionsChanged(reload);
	const task = usePackageTask();
	const [updates, setUpdates] = useState<PackageUpdateInfo[]>([]);
	const [reloaded, setReloaded] = useState<{ reloaded: number; busy: number } | null>(null);

	// The table reads again once a task ends; the registry and the remotes are asked for updates once.
	const ended = task && task.kind !== "running" && task.kind !== "idle" ? task : null;
	useEffect(() => {
		if (ended) reload();
	}, [ended, reload]);
	useEffect(() => {
		request("extensions.checkUpdates", { folder })
			.then(setUpdates)
			.catch(() => setUpdates([]));
	}, []);

	const toggle = (change: ResourceToggle, itemScope: ResourceScope) =>
		request("extensions.toggle", { change, scope: itemScope, folder }).then(extensionsChanged).catch(fail);
	const openFile = (kind: "skill" | "prompt", path: string) =>
		request("settings.openFile", { folder, file: { kind, path } }).catch(fail);

	return (
		<Page error={error}>
			<div className="row wrap g12">
				<h1 className="h1 grow">{t("extensions.title")}</h1>
				<button
					type="button"
					className="btn sm"
					onClick={() =>
						request("extensions.reloadSessions", { folder }).then(setReloaded).then(extensionsChanged).catch(fail)
					}
				>
					{t("extensions.reloadAll")}
				</button>
			</div>
			{reloaded && (
				<p className="note sm row">
					<span className="grow">
						{t("extensions.reloaded", { count: String(reloaded.reloaded), busy: String(reloaded.busy) })}
					</span>
					<button type="button" className="btn ghost sm" onClick={() => setReloaded(null)}>
						{t("common.dismiss")}
					</button>
				</p>
			)}
			<ExtensionsTabs
				current={tab}
				skills={view?.skills.length ?? null}
				prompts={view?.prompts.length ?? null}
				servers={mcp?.servers.length ?? null}
				onTab={setTab}
			/>
			{mcp && tab === "mcp" && (
				<McpServers view={mcp} folder={projectFolder} field={field} onReload={reload} onFail={fail} />
			)}
			{view && tab === "packages" && (
				<>
					<div id="setting-packages">
						<InstallBox view={view} scope={scope} folder={folder} task={task} />
					</div>
					<PackagesTable
						view={view}
						folder={folder}
						task={task}
						updates={updates}
						onFail={fail}
						onChanged={extensionsChanged}
					/>
					<h2 className="h2" id="setting-builtin">
						{t("extensions.builtin")}
					</h2>
					<div className="box">
						<div className="box-b builtin-grid">
							{builtinOrder(view.builtins).map((builtin) => {
								const name = builtinName(builtin, t);
								return (
									<span key={builtin.name} id={`setting-builtin-${builtin.name}`} className="row sm">
										<Toggle
											label={name}
											checked={builtin.enabled}
											onChange={(enabled) =>
												toggle({ kind: "extensions", path: `builtin:${builtin.name}`, enabled }, scope)
											}
										/>
										<span className="grow">
											{name}
											{builtin.name === "lsp" && <span className="badge">{t("builtin.experimental")}</span>}
										</span>
									</span>
								);
							})}
						</div>
					</div>
					<p className="xs faint">{t("extensions.builtinUser", { file: view.userFile })}</p>
				</>
			)}
			{view && (tab === "packages" || tab === "skills") && (
				<SkillsTable
					skills={view.skills}
					view={view}
					onToggle={toggle}
					onOpen={(path) => openFile("skill", path)}
				/>
			)}
			{view && (tab === "packages" || tab === "prompts") && (
				<PromptsTable
					prompts={view.prompts}
					view={view}
					onToggle={toggle}
					onOpen={(path) => openFile("prompt", path)}
				/>
			)}
			{view && tab === "packages" && <IssuesList issues={view.issues} />}
		</Page>
	);
}

/** The view's tabs, with how many each lists. */
function ExtensionsTabs({
	current,
	skills,
	prompts,
	servers,
	onTab,
}: {
	current: ExtensionsTab;
	skills: number | null;
	prompts: number | null;
	servers: number | null;
	onTab: (tab: ExtensionsTab) => void;
}) {
	const t = useT();
	const count = (value: number | null) => (value === null ? "" : ` ${value}`);
	const tabs = [
		{ tab: "packages", label: t("extensions.packages") },
		{ tab: "skills", label: `${t("extensions.skills")}${count(skills)}` },
		{ tab: "prompts", label: `${t("extensions.prompts")}${count(prompts)}` },
		{ tab: "mcp", label: `${t("extensions.mcp")}${count(servers)}` },
	] as const;
	return (
		<div className="tabs" role="tablist" aria-label={t("extensions.title")}>
			{tabs.map((entry) => (
				<button
					type="button"
					key={entry.tab}
					role="tab"
					aria-selected={current === entry.tab}
					className={current === entry.tab ? "tab on" : "tab"}
					onClick={() => onTab(entry.tab)}
				>
					{entry.label}
				</button>
			))}
		</div>
	);
}

// The source field, then what the install will do (where it lands, that it runs code) before it runs; while a task
// runs, what it does.
function InstallBox({
	view,
	scope,
	folder,
	task,
}: {
	view: ExtensionsView;
	scope: Scope;
	folder: string | null;
	task: PackageTask | null;
}) {
	const t = useT();
	const [source, setSource] = useState("");
	const [plan, setPlan] = useState<InstallPlan | null>(null);
	const [problem, setProblem] = useState<string | null>(null);
	const running = task?.kind === "running";
	const untrusted = scope === "project" && !view.project?.trusted;
	const review = () => {
		setProblem(null);
		request("extensions.plan", { source: source.trim(), scope, folder })
			.then(setPlan)
			.catch((failure: unknown) => setProblem(failure instanceof Error ? failure.message : String(failure)));
	};
	return (
		<div className="box">
			<form
				className="box-b row wrap g12"
				onSubmit={(event) => {
					event.preventDefault();
					if (source.trim() !== "") review();
				}}
			>
				<input
					className="input mono install-source"
					aria-label={t("extensions.source")}
					placeholder={t("extensions.sourcePlaceholder")}
					value={source}
					disabled={untrusted}
					onChange={(event) => {
						setSource(event.target.value);
						setPlan(null);
					}}
				/>
				<button type="submit" className="btn primary" disabled={source.trim() === "" || running || untrusted}>
					{t("extensions.install")}
				</button>
			</form>
			{untrusted && <p className="note warn sm install-note">{t("extensions.projectUntrusted")}</p>}
			{problem && <p className="note err sm install-note">{problem}</p>}
			{plan && !running && (
				<div className="note warn sm install-note col g4" role="alert">
					<span className="b">{t("extensions.runsCode")}</span>
					<span>
						{t(plan.kind === "local" ? "extensions.whereLocal" : "extensions.whereInstalled", {
							folder: plan.folder,
							kind: plan.kind,
						})}
					</span>
					<span>
						{t(plan.scope === "project" ? "extensions.declaredProject" : "extensions.declaredUser", {
							file: plan.settingsFile,
						})}
					</span>
					{plan.kind !== "local" && <span>{t("extensions.scriptsRun")}</span>}
					<span className="row wrap">
						<button
							type="button"
							className="btn sm primary"
							onClick={() => {
								setPlan(null);
								setSource("");
								request("extensions.install", { source: plan.source, scope: plan.scope, folder }).catch(
									(failure: unknown) =>
										setProblem(failure instanceof Error ? failure.message : String(failure)),
								);
							}}
						>
							{t("extensions.installNow", { source: plan.source })}
						</button>
						<button type="button" className="btn sm ghost" onClick={() => setPlan(null)}>
							{t("common.cancel")}
						</button>
					</span>
				</div>
			)}
			{task?.kind === "running" && (
				<div className="row sm install-note">
					<span className="dot run" />
					<span className="grow muted ell">
						{t(`extensions.running.${task.action}`, { source: task.source })}
						{task.message ? ` · ${task.message}` : ""}
					</span>
					<span className="bar busy" aria-hidden="true">
						<i />
					</span>
				</div>
			)}
			{task?.kind === "done" && (
				<div className="row sm install-note">
					<span className="grow">
						<TaskOutcome task={task} offline={view.offline} />
					</span>
					<button type="button" className="btn ghost sm" onClick={() => request("extensions.dismissTask", {})}>
						{t("common.dismiss")}
					</button>
				</div>
			)}
		</div>
	);
}

/** What a finished install, update or removal did. */
function TaskOutcome({ task, offline }: { task: Extract<PackageTask, { kind: "done" }>; offline: boolean }) {
	const t = useT();
	if (task.action === "install") return <>{t("extensions.installed", { source: task.source })}</>;
	if (task.action === "remove") return <>{t("extensions.removed", { source: task.source })}</>;
	// As `diffra update`: offline nothing was checked; else what changed, or that it is up to date.
	if (offline) return <>{t("extensions.updateOffline")}</>;
	if (task.results.length === 0) return <>{t("extensions.upToDate", { source: task.source })}</>;
	return <span className="mono xs">{task.results.join(" · ")}</span>;
}

function PackagesTable({
	view,
	folder,
	task,
	updates,
	onFail,
	onChanged,
}: {
	view: ExtensionsView;
	folder: string | null;
	task: PackageTask | null;
	updates: PackageUpdateInfo[];
	onFail: (failure: unknown) => void;
	onChanged: () => void;
}) {
	const t = useT();
	const [choosing, setChoosing] = useState<ExtensionPackage | null>(null);
	const [removing, setRemoving] = useState<ExtensionPackage | null>(null);
	const running = task?.kind === "running";
	const failed = task?.kind === "failed" ? task : null;
	const act = (name: "extensions.update" | "extensions.remove", pkg: ExtensionPackage) =>
		request(name, { source: pkg.source, scope: pkg.scope, folder }).catch(onFail);
	return (
		<>
			<div className="box scrollx">
				{view.packages.length === 0 && !failed ? (
					<p className="faint list-empty">{t("extensions.noPackages")}</p>
				) : (
					<table className="tbl">
						<thead>
							<tr>
								<th>{t("extensions.package")}</th>
								<th>{t("extensions.version")}</th>
								<th>{t("extensions.provides")}</th>
								<th>
									<span className="sr-only">{t("trust.actions")}</span>
								</th>
							</tr>
						</thead>
						<tbody>
							{view.packages.map((pkg) => {
								const update = updates.some(
									(entry) => entry.source === pkg.source && entry.scope === pkg.scope,
								);
								return (
									<tr key={`${pkg.scope}/${pkg.source}`} id={`setting-package-${pkg.scope}-${pkg.source}`}>
										<td>
											<div className="mono b">{pkg.source}</div>
											<div className="xs faint">{packageLine(pkg, t)}</div>
										</td>
										<td className="xs">
											{pkg.commit ? (
												<span className="mono">{pkg.commit}</span>
											) : (
												<span className={pkg.version ? "" : "muted"}>{pkg.version ?? "—"}</span>
											)}{" "}
											{update && <span className="badge b-acc">{t("extensions.updateAvailable")}</span>}
										</td>
										<td className="xs muted">{provides(pkg, t)}</td>
										<td>
											<span className="row">
												{pkg.kind !== "local" && (
													<button
														type="button"
														className="btn sm"
														disabled={running}
														aria-label={t("extensions.updateLabel", { source: pkg.source })}
														onClick={() => act("extensions.update", pkg)}
													>
														{t("extensions.update")}
													</button>
												)}
												<button
													type="button"
													className="btn sm ghost"
													disabled={pkg.resources.length === 0}
													aria-label={t("extensions.chooseLabel", { source: pkg.source })}
													onClick={() => setChoosing(pkg)}
												>
													{t("extensions.choose")}
												</button>
												<button
													type="button"
													className="btn sm ghost danger"
													disabled={running}
													aria-label={t("extensions.removeLabel", { source: pkg.source })}
													onClick={() => setRemoving(pkg)}
												>
													{t("extensions.remove")}
												</button>
											</span>
										</td>
									</tr>
								);
							})}
							{failed && (
								<tr>
									<td>
										<div className="mono b">{failed.source}</div>
										<div className="xs err">
											{t(`extensions.failed.${failed.action}`, { error: failed.error })}
										</div>
									</td>
									<td className="muted">—</td>
									<td />
									<td>
										<span className="row">
											{failed.scope && (
												<button
													type="button"
													className="btn sm"
													onClick={() =>
														request(`extensions.${failed.action}`, {
															source: failed.source,
															scope: failed.scope ?? "user",
															folder,
														}).catch(onFail)
													}
												>
													{t("extensions.retry")}
												</button>
											)}
											<button
												type="button"
												className="btn sm ghost"
												onClick={() => request("extensions.dismissTask", {}).catch(onFail)}
											>
												{t("common.dismiss")}
											</button>
										</span>
									</td>
								</tr>
							)}
						</tbody>
					</table>
				)}
			</div>
			{removing && (
				<div className="note warn sm row wrap">
					<span className="grow">
						{t(removing.kind === "local" ? "extensions.confirmRemoveLocal" : "extensions.confirmRemove", {
							source: removing.source,
						})}
					</span>
					<button
						type="button"
						className="btn sm danger"
						onClick={() => {
							act("extensions.remove", removing);
							setRemoving(null);
						}}
					>
						{t("extensions.remove")}
					</button>
					<button type="button" className="btn sm ghost" onClick={() => setRemoving(null)}>
						{t("worktrees.keep")}
					</button>
				</div>
			)}
			{choosing && (
				<ChooseResourcesDialog
					pkg={choosing}
					onSave={(choices) =>
						request("extensions.choose", { source: choosing.source, scope: choosing.scope, folder, choices })
							.then(() => {
								setChoosing(null);
								onChanged();
							})
							.catch(onFail)
					}
					onClose={() => setChoosing(null)}
				/>
			)}
		</>
	);
}

/** "user · filtered", "project · local path", "not installed". */
function packageLine(pkg: ExtensionPackage, t: ReturnType<typeof useT>): string {
	return [
		t(pkg.scope === "user" ? "extensions.user" : "extensions.project"),
		pkg.kind === "local" && t("extensions.localPath"),
		pkg.filtered && t("extensions.filtered"),
		pkg.installedPath === null && t("extensions.notInstalled"),
	]
		.filter(Boolean)
		.join(" · ");
}

/** "1 extension · 1 skill · 2 prompts", counting what loads. */
export function provides(pkg: ExtensionPackage, t: ReturnType<typeof useT>): string {
	const parts = RESOURCE_KINDS.flatMap((kind) => {
		const count = pkg.resources.filter((resource) => resource.kind === kind && resource.enabled).length;
		if (count === 0) return [];
		return [count === 1 ? t(`extensions.one.${kind}`) : t(`extensions.count.${kind}`, { count: String(count) })];
	});
	return parts.join(" · ");
}

/** A built-in extension's name as the board says it, else its own. */
function builtinName(builtin: BuiltinExtension, t: ReturnType<typeof useT>): string {
	const label = BUILTIN_LABELS[builtin.name];
	return label ? t(label) : builtin.name;
}

/** The board's order (its labels' order), the others after them. */
function builtinOrder(builtins: ExtensionsView["builtins"]): ExtensionsView["builtins"] {
	const order = Object.keys(BUILTIN_LABELS);
	const rank = (name: string) => (order.includes(name) ? order.indexOf(name) : order.length);
	return [...builtins].sort((a, b) => rank(a.name) - rank(b.name));
}

/** Where a skill or template comes from: its package's source, else its scope. */
function originLabel(origin: ResourceOrigin, t: ReturnType<typeof useT>): string {
	if (origin.kind === "package") return origin.source;
	return t(origin.scope === "user" ? "extensions.user" : "extensions.project");
}

/** Whether a resource of this scope can be switched: the project's only in a trusted project. */
function switchable(view: ExtensionsView, scope: ResourceScope): boolean {
	return scope === "user" || view.project?.trusted === true;
}

function SkillsTable({
	skills,
	view,
	onToggle,
	onOpen,
}: {
	skills: SkillInfo[];
	view: ExtensionsView;
	onToggle: (change: ResourceToggle, scope: ResourceScope) => void;
	onOpen: (path: string) => void;
}) {
	const t = useT();
	return (
		<>
			<h2 className="h2" id="setting-skills">
				{t("extensions.skills")}
			</h2>
			<div className="box scrollx">
				{skills.length === 0 ? (
					<p className="faint list-empty">{t("extensions.noSkills")}</p>
				) : (
					<table className="tbl">
						<thead>
							<tr>
								<th>{t("extensions.skill")}</th>
								<th>{t("extensions.from")}</th>
								<th>{t("extensions.loaded")}</th>
								<th>
									<span className="sr-only">{t("trust.actions")}</span>
								</th>
							</tr>
						</thead>
						<tbody>
							{skills.map((skill) => (
								<tr key={skill.path}>
									<td>
										<div className={skill.enabled ? "b" : "b faint"}>{skill.name}</div>
										<div className="xs muted">{skill.description}</div>
										{skill.shadowedBy && (
											<div className="xs warn">
												{t("extensions.shadowed", { source: originLabel(skill.shadowedBy, t) })}
											</div>
										)}
										{!skill.modelInvocation && (
											<div className="xs faint">{t("extensions.commandOnly", { name: skill.name })}</div>
										)}
									</td>
									<td>
										<span className="badge">{originLabel(skill.origin, t)}</span>
									</td>
									<td>
										<Toggle
											label={t("extensions.loadSkill", { name: skill.name })}
											checked={skill.enabled}
											onChange={
												switchable(view, skill.origin.scope)
													? (enabled) =>
															onToggle(
																{ kind: "skills", path: skill.resource, enabled },
																skill.origin.scope,
															)
													: undefined
											}
										/>
									</td>
									<td>
										<span className="row">
											<span className="mono xs nowrap">/skill:{skill.name}</span>
											<button
												type="button"
												className="btn ghost sm"
												aria-label={t("extensions.openSkill", { name: skill.name })}
												onClick={() => onOpen(skill.path)}
											>
												{t("settings.openInEditor")}
											</button>
										</span>
									</td>
								</tr>
							))}
						</tbody>
					</table>
				)}
			</div>
		</>
	);
}

function PromptsTable({
	prompts,
	view,
	onToggle,
	onOpen,
}: {
	prompts: PromptInfo[];
	view: ExtensionsView;
	onToggle: (change: ResourceToggle, scope: ResourceScope) => void;
	onOpen: (path: string) => void;
}) {
	const t = useT();
	return (
		<>
			<h2 className="h2" id="setting-prompts">
				{t("extensions.prompts")}
			</h2>
			<div className="box scrollx">
				{prompts.length === 0 ? (
					<p className="faint list-empty">{t("extensions.noPrompts")}</p>
				) : (
					<table className="tbl">
						<thead>
							<tr>
								<th>{t("extensions.template")}</th>
								<th>{t("extensions.from")}</th>
								<th>{t("extensions.arguments")}</th>
								<th>{t("extensions.loaded")}</th>
								<th>
									<span className="sr-only">{t("trust.actions")}</span>
								</th>
							</tr>
						</thead>
						<tbody>
							{prompts.map((prompt) => (
								<tr key={prompt.path}>
									<td>
										<div className={prompt.enabled ? "b mono" : "b mono faint"}>/{prompt.name}</div>
										<div className="xs muted">{prompt.description}</div>
										{prompt.shadowedBy && (
											<div className="xs warn">
												{t("extensions.shadowed", { source: originLabel(prompt.shadowedBy, t) })}
											</div>
										)}
									</td>
									<td>
										<span className="badge">{originLabel(prompt.origin, t)}</span>
									</td>
									<td className="mono xs">{prompt.argumentHint ?? "—"}</td>
									<td>
										<Toggle
											label={t("extensions.loadPrompt", { name: prompt.name })}
											checked={prompt.enabled}
											onChange={
												switchable(view, prompt.origin.scope)
													? (enabled) =>
															onToggle(
																{ kind: "prompts", path: prompt.path, enabled },
																prompt.origin.scope,
															)
													: undefined
											}
										/>
									</td>
									<td>
										<button
											type="button"
											className="btn ghost sm"
											aria-label={t("extensions.openPrompt", { name: prompt.name })}
											onClick={() => onOpen(prompt.path)}
										>
											{t("settings.openInEditor")}
										</button>
									</td>
								</tr>
							))}
						</tbody>
					</table>
				)}
			</div>
			<p className="xs faint">{t("extensions.resourcesNote")}</p>
		</>
	);
}

function IssuesList({ issues }: { issues: ExtensionIssue[] }) {
	const t = useT();
	const [stack, setStack] = useState<number | null>(null);
	return (
		<>
			<h2 className="h2" id="setting-issues">
				{t("extensions.issues")}
			</h2>
			<div className="box">
				{issues.length === 0 ? (
					<p className="faint list-empty">{t("extensions.noIssues")}</p>
				) : (
					<ul className="list sm" aria-label={t("extensions.issues")}>
						{issues.map((issue, index) => (
							// Issues have no id of their own; the list is rebuilt whenever the page reads.
							// biome-ignore lint/suspicious/noArrayIndexKey: see above
							<li key={index} className="li col top issue">
								<span className="row top">
									<span
										className={
											issue.kind === "load-error" || issue.kind === "runtime-error"
												? "badge b-err"
												: "badge b-warn"
										}
									>
										{t(`extensions.issue.${issue.kind}`)}
									</span>
									<span className="grow">{issueText(issue, t)}</span>
									{issue.kind === "runtime-error" && issue.stack && (
										<button
											type="button"
											className="btn ghost sm"
											aria-expanded={stack === index}
											onClick={() => setStack(stack === index ? null : index)}
										>
											{t("extensions.stack")}
										</button>
									)}
								</span>
								{issue.kind === "runtime-error" && stack === index && (
									<pre className="mono xs issue-stack">{issue.stack}</pre>
								)}
							</li>
						))}
					</ul>
				)}
			</div>
			<p className="xs muted">{t("extensions.desktopNote")}</p>
		</>
	);
}

function issueText(issue: ExtensionIssue, t: ReturnType<typeof useT>): string {
	switch (issue.kind) {
		case "load-error":
			return t("extensions.loadError", { path: issue.path, error: issue.error });
		case "runtime-error":
			return t("extensions.runtimeError", { path: issue.path, event: issue.event, error: issue.error });
		case "desktop":
			return t(`extensions.unsupported.${issue.what}`, { key: issue.key ?? "" });
		case "warning":
		case "conflict":
			return issue.text;
	}
}
