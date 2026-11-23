// Settings › Extensions › MCP servers: the servers of the user's and a trusted project's mcp.json with what the
// page's session shows of each (the tools it registered; the SDK reports no connection or sign-in state yet: C40),
// add, edit and remove, Disable and Disable in this project, the exposure, Sign in, Reconnect and Sign out through the
// MCP extension's own `/mcp` in that session, and each server's lines of mcp.log. After a change the sessions there
// load their resources again, which connects the servers as the files now say.
import { useCallback, useEffect, useState } from "react";
import { MCP_EXPOSURES, type McpServerInfo, type McpView } from "../../shared/extensions.ts";
import { useActions } from "../actions.tsx";
import { useT } from "../i18n.tsx";
import { request } from "../request.ts";
import { Choice, Page, type PageProps, useFieldFocus, usePageData } from "./controls.tsx";
import { ExtensionsTabs } from "./ExtensionsPage.tsx";
import { McpServerDialog } from "./McpServerDialog.tsx";

const POLL_MS = 2000;

/** `field` names a server to show first, as ＋ › MCP servers in the composer opens the page at one. */
export function McpPage({ project, field }: PageProps) {
	const t = useT();
	const actions = useActions();
	const folder = project?.folder ?? null;
	const load = useCallback(
		() =>
			Promise.all([
				request("mcp.read", { folder, sessionId: project?.sessionId ?? null }),
				request("extensions.read", { folder: null }),
			]),
		[folder, project],
	);
	const { data, error, reload, fail } = usePageData(load);
	const [view, extensions] = data ?? [null, null];
	useFieldFocus(field, data !== null);
	const [selected, setSelected] = useState<string | null>(field ?? null);
	const [dialog, setDialog] = useState<{ kind: "add" } | { kind: "edit"; server: McpServerInfo } | null>(null);
	const server = view?.servers.find(({ name }) => name === selected) ?? view?.servers[0] ?? null;
	// A session connects its servers in the background: while one shows none of an enabled server's tools yet, the page
	// reads again every few seconds.
	const connecting = view?.servers.some((entry) => entry.enabled && entry.session?.kind === "none") ?? false;
	useEffect(() => {
		if (!connecting) return;
		const timer = setInterval(reload, POLL_MS);
		return () => clearInterval(timer);
	}, [connecting, reload]);
	// A change to a project server reloads the project's sessions, to a global one every session, so they connect
	// the servers as the files now say.
	const changed = (scope: McpServerInfo["scope"]) =>
		request("extensions.reloadSessions", { folder: scope === "project" ? folder : null })
			.then(reload)
			.catch(fail);
	return (
		<Page error={error}>
			<div className="row wrap">
				<h1 className="h1 grow">{t("settings.extensions")}</h1>
				<button
					type="button"
					className="btn sm"
					onClick={() => request("settings.openFile", { folder, file: { kind: "mcp-log" } }).catch(fail)}
				>
					{t("mcp.viewLog")}
				</button>
				<button type="button" className="btn sm primary" onClick={() => setDialog({ kind: "add" })}>
					{t("mcp.add")}
				</button>
			</div>
			<ExtensionsTabs
				current="mcp"
				skills={extensions?.skills.length ?? null}
				prompts={extensions?.prompts.length ?? null}
				servers={view?.servers.length ?? null}
			/>
			{view?.unreachable && (
				<p className="note warn sm">
					{t("mcp.unreachable")}{" "}
					<button
						type="button"
						className="link accent"
						onClick={() => actions.navigate({ kind: "settings", page: "general", field: "tools" })}
					>
						{t("mcp.turnOn")}
					</button>
				</p>
			)}
			{view?.errors.map((message) => (
				<p key={message} className="note err sm mono">
					{message}
				</p>
			))}
			{view && view.servers.length === 0 && (
				<p className="note">{t("mcp.none", { file: view.project?.trusted ? view.project.file : view.userFile })}</p>
			)}
			{view && server && (
				<div className="row top wrap g16">
					<ul id="setting-mcp-servers" className="box list sm mcp-list" aria-label={t("mcp.servers")}>
						{view.servers.map((entry) => (
							<li key={entry.name} className={entry.name === server.name ? "li sel" : "li"}>
								<button type="button" className="mcp-item" onClick={() => setSelected(entry.name)}>
									<span className={`dot ${stateDot(entry)}`} />
									<span className="grow col mcp-item-text">
										<span className={entry.enabled ? "b" : "b faint"}>{entry.name}</span>
										<span className="xs muted">
											{stateText(entry, t)} · {scopeText(entry, t)}
										</span>
									</span>
								</button>
							</li>
						))}
					</ul>
					<ServerCard
						key={server.name}
						server={server}
						view={view}
						folder={folder}
						onEdit={() => setDialog({ kind: "edit", server })}
						onChanged={changed}
						onFail={fail}
					/>
				</div>
			)}
			{dialog && view && (
				<McpServerDialog
					server={dialog.kind === "edit" ? dialog.server : null}
					projectFile={view.project?.trusted ? view.project.file : null}
					userFile={view.userFile}
					onSave={(scope, name, spec) =>
						request("mcp.save", { folder, scope, name, spec }).then(() => {
							setDialog(null);
							setSelected(name);
							return changed(scope);
						})
					}
					onClose={() => setDialog(null)}
				/>
			)}
		</Page>
	);
}

function ServerCard({
	server,
	view,
	folder,
	onEdit,
	onChanged,
	onFail,
}: {
	server: McpServerInfo;
	view: McpView;
	folder: string | null;
	onEdit: () => void;
	onChanged: (scope: McpServerInfo["scope"]) => Promise<unknown>;
	onFail: (failure: unknown) => void;
}) {
	const t = useT();
	const [removing, setRemoving] = useState(false);
	const [log, setLog] = useState<string[] | null>(null);
	const readLog = useCallback(() => {
		request("mcp.log", { name: server.name })
			.then((read) => setLog(read.lines))
			.catch(onFail);
	}, [server.name, onFail]);
	// The log is read again when the session's state of the server changes, as a server logs when it connects.
	const state = server.session?.kind === "tools" ? server.session.count : server.session?.kind;
	// biome-ignore lint/correctness/useExhaustiveDependencies: `state` is the reason to read again, not an input
	useEffect(() => readLog(), [readLog, state]);
	const enable = (enabled: boolean, where: "server" | "project") =>
		request("mcp.setEnabled", { folder, name: server.name, enabled, where })
			.then(() => onChanged(server.scope))
			.catch(onFail);
	const command = (action: "login" | "logout" | "reconnect") => {
		if (view.session) request("mcp.command", { sessionId: view.session.id, name: server.name, action }).catch(onFail);
	};
	const projectOverride = server.scope === "global" && view.project?.trusted === true;
	const disabledHere = server.override?.enabled === false;
	return (
		<section className="box mcp-card" aria-label={server.name}>
			<div className="box-h">
				<span className="h3">{server.name}</span>
				<span className={`badge ${stateBadge(server)}`}>{stateText(server, t)}</span>
				<span className="sp" />
				<button type="button" className="btn sm ghost" onClick={() => enable(!server.enabled, "server")}>
					{t(server.enabled ? "mcp.disable" : "mcp.enable")}
				</button>
				{projectOverride && (
					<button type="button" className="btn sm ghost" onClick={() => enable(disabledHere, "project")}>
						{t(disabledHere ? "mcp.enableHere" : "mcp.disableHere")}
					</button>
				)}
				<button type="button" className="btn sm ghost" onClick={onEdit}>
					{t("mcp.edit")}
				</button>
				<button type="button" className="btn sm ghost danger" onClick={() => setRemoving(true)}>
					{t("mcp.remove")}
				</button>
			</div>
			<div className="box-b col g16 sm">
				{removing && (
					<div className="note warn sm row wrap">
						<span className="grow">{t("mcp.confirmRemove", { name: server.name, file: server.file })}</span>
						<button
							type="button"
							className="btn sm danger"
							onClick={() =>
								request("mcp.remove", { folder, scope: server.scope, name: server.name })
									.then(() => onChanged(server.scope))
									.catch(onFail)
							}
						>
							{t("mcp.remove")}
						</button>
						<button type="button" className="btn sm ghost" onClick={() => setRemoving(false)}>
							{t("worktrees.keep")}
						</button>
					</div>
				)}
				<div className="grid2 mcp-facts">
					<div className="col g4">
						<span className="xs faint">{t("mcp.transport")}</span>
						<span className="mono xs mcp-wrap">{transportText(server)}</span>
					</div>
					<div className="col g4">
						<span className="xs faint">{t("mcp.definedIn")}</span>
						<span className="mono xs mcp-wrap">
							{server.file}
							{server.override && ` · ${t("mcp.overridden")}`}
						</span>
					</div>
				</div>
				{server.description && <p className="muted">{server.description}</p>}
				<div className="col g4">
					<span className="label">{t("mcp.inSession")}</span>
					<span className="muted">{sessionLine(server, view, t)}</span>
				</div>
				{server.oauth && (
					<div className="col g4">
						<span className="label">{t("mcp.signIn")}</span>
						<div className="row wrap">
							<button type="button" className="btn sm" disabled={!view.session} onClick={() => command("login")}>
								{t("mcp.signInAction")}
							</button>
							<button
								type="button"
								className="btn sm ghost"
								disabled={!view.session}
								onClick={() => command("logout")}
							>
								{t("mcp.signOut")}
							</button>
						</div>
						<span className="help">
							{view.session
								? t("mcp.signInHelp", { session: view.session.title ?? t("session.untitled") })
								: t("mcp.signInNoSession", { name: server.name })}
						</span>
					</div>
				)}
				<div className="row wrap">
					<button type="button" className="btn sm" disabled={!view.session} onClick={() => command("reconnect")}>
						{t("mcp.reconnect")}
					</button>
				</div>
				<div className="col g4" id="setting-mcp-exposure">
					<span className="label">{t("mcp.exposure")}</span>
					<Choice
						label={t("mcp.exposure")}
						value={server.exposure}
						options={MCP_EXPOSURES.map((exposure) => ({ value: exposure, label: exposure }))}
						onChange={(exposure) =>
							request("mcp.setExposure", { folder, name: server.name, exposure })
								.then(() => onChanged(server.scope))
								.catch(onFail)
						}
					/>
					<span className="help">
						{t("mcp.exposureHelp", { file: server.override && view.project ? view.project.file : server.file })}
					</span>
				</div>
				<div className="col g4">
					<span className="row">
						<span className="label grow">{t("mcp.log")}</span>
						<button type="button" className="btn ghost sm" onClick={readLog}>
							{t("mcp.refreshLog")}
						</button>
					</span>
					{log && log.length > 0 ? (
						<pre className="mono xs mcp-log" role="log" aria-label={t("mcp.logOf", { name: server.name })}>
							{log.join("\n")}
						</pre>
					) : (
						<span className="xs faint">{t("mcp.noLog", { name: server.name, file: view.logFile })}</span>
					)}
				</div>
			</div>
		</section>
	);
}

function transportText(server: McpServerInfo): string {
	if (server.spec.kind === "http") return server.spec.url;
	return [server.spec.command, ...server.spec.args].join(" ");
}

function stateText(server: McpServerInfo, t: ReturnType<typeof useT>): string {
	if (!server.enabled) return t("mcp.disabled");
	if (server.session === null) return t("mcp.noSession");
	if (server.session.kind === "tools") return toolCount(server.session.count, t);
	return t("mcp.noTools");
}

/** "1 tool", "3 tools". */
export function toolCount(count: number, t: ReturnType<typeof useT>): string {
	return count === 1 ? t("mcp.tool") : t("mcp.tools", { count: String(count) });
}

function stateDot(server: McpServerInfo): string {
	if (!server.enabled) return "hollow";
	if (server.session?.kind === "tools") return "ok";
	return server.session === null ? "" : "warn";
}

function stateBadge(server: McpServerInfo): string {
	if (server.enabled && server.session?.kind === "tools") return "b-ok";
	return server.enabled && server.session ? "b-warn" : "";
}

function scopeText(server: McpServerInfo, t: ReturnType<typeof useT>): string {
	if (server.scope === "project") return t("mcp.scopeProject");
	return server.override ? t("mcp.scopeOverridden") : t("mcp.scopeGlobal");
}

function sessionLine(server: McpServerInfo, view: McpView, t: ReturnType<typeof useT>): string {
	if (!view.session) return t("mcp.sessionNone");
	const session = view.session.title ?? t("session.untitled");
	if (!server.enabled) return t("mcp.sessionDisabled", { session });
	if (server.session?.kind === "tools") {
		return t("mcp.sessionTools", { session, count: String(server.session.count) });
	}
	return t("mcp.sessionNoTools", { session });
}
