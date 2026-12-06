// Settings › Worktrees & LSP: the worktrees of the project's repository with their branch, the session in each and
// their changes, and Remove for a clean one no session uses (after asking); the worktree and language server
// settings, read-only until the SDK can change them, and .lsp.json. Language servers' status waits for the SDK to
// report it to apps (proposed core prerequisite C39).
import { useCallback, useState } from "react";
import type { WorktreeInfo } from "../../shared/settings.ts";
import { useActions } from "../actions.tsx";
import { useT } from "../i18n.tsx";
import { request } from "../request.ts";
import { useWorkspaces } from "../streams.ts";
import {
	Page,
	PageHeader,
	type PageProps,
	SettingRow,
	SettingsSection,
	SharedToggle,
	scopedValue,
	useFieldFocus,
	usePageData,
} from "./controls.tsx";

export function WorktreesPage({ project, field }: PageProps) {
	const t = useT();
	const actions = useActions();
	const workspaces = useWorkspaces();
	const folder = project?.folder ?? null;
	const load = useCallback(
		() =>
			Promise.all([
				folder === null ? Promise.resolve(null) : request("settings.worktrees", { folder }),
				request("settings.shared", { folder: null }),
			]),
		[folder],
	);
	const { data, error, reload, fail } = usePageData(load);
	const [removing, setRemoving] = useState<string | null>(null);
	useFieldFocus(field, data !== null);
	const [list, view] = data ?? [null, null];
	const sessionIn = (worktree: WorktreeInfo) => workspaces?.sessions.find(({ id }) => id === worktree.sessionId);
	const links = view && scopedValue(view.settings.worktreeLinks, "user");
	return (
		<Page wide error={error}>
			<PageHeader
				title={t("worktrees.heading")}
				actions={list?.root ? <span className="xs muted mono">{list.root}</span> : undefined}
			/>
			{project === null && <p className="note">{t("instructions.noProject")}</p>}
			{list && list.root === null && project && (
				<p className="note">{t("worktrees.notRepo", { folder: project.folder })}</p>
			)}
			{(list?.root || view) && (
				<SettingsSection title={t("worktrees.worktree")}>
					{list?.root && (
						<div className="box scrollx">
							{list.worktrees.length === 0 ? (
								<p className="faint list-empty">{t("worktrees.empty")}</p>
							) : (
								<table className="tbl">
									<thead>
										<tr>
											<th>{t("worktrees.worktree")}</th>
											<th>{t("worktrees.branch")}</th>
											<th>{t("worktrees.session")}</th>
											<th>{t("worktrees.state")}</th>
											<th>
												<span className="sr-only">{t("trust.actions")}</span>
											</th>
										</tr>
									</thead>
									<tbody>
										{list.worktrees.map((worktree) => {
											const session = sessionIn(worktree);
											return (
												<tr key={worktree.path}>
													<td className="mono b">{worktree.name}</td>
													<td className="mono xs">{worktree.branch ?? t("settings.notSet")}</td>
													<td>
														{session ? (
															<button
																type="button"
																className="link accent"
																onClick={() => actions.openSession(session.id)}
															>
																{session.title ?? t("session.untitled")}
															</button>
														) : (
															<span className="muted">{t("worktrees.noSession")}</span>
														)}
													</td>
													<td className="xs">
														{worktree.changes > 0 ? (
															<span className="warn">
																{t("worktrees.uncommitted", { count: String(worktree.changes) })}
															</span>
														) : (
															<span className="ok">{t("worktrees.clean")}</span>
														)}
													</td>
													<td>
														<span className="row">
															<button
																type="button"
																className="btn sm"
																aria-label={t("worktrees.removeLabel", { name: worktree.name })}
																disabled={session !== undefined || worktree.changes > 0}
																onClick={() => setRemoving(worktree.path)}
															>
																{t("worktrees.remove")}
															</button>
															{(session || worktree.changes > 0) && (
																<span className="xs faint">
																	{t(session ? "worktrees.inUse" : "worktrees.dirty")}
																</span>
															)}
														</span>
													</td>
												</tr>
											);
										})}
									</tbody>
								</table>
							)}
						</div>
					)}
					{removing && list && folder && (
						<div className="note warn sm row wrap">
							<span className="grow">
								{t("worktrees.confirm", {
									name: list.worktrees.find(({ path }) => path === removing)?.name ?? removing,
									branch: list.worktrees.find(({ path }) => path === removing)?.branch ?? t("settings.notSet"),
								})}
							</span>
							<button
								type="button"
								className="btn sm danger"
								onClick={() => {
									setRemoving(null);
									request("settings.removeWorktree", { folder, path: removing }).then(reload).catch(fail);
								}}
							>
								{t("worktrees.remove")}
							</button>
							<button type="button" className="btn sm ghost" onClick={() => setRemoving(null)}>
								{t("worktrees.keep")}
							</button>
						</div>
					)}
					{view && (
						<>
							<div className="box">
								<SettingRow
									id="worktree-links"
									label={t("worktrees.links")}
									help={t("worktrees.linksHelp")}
									readOnly
									top
								>
									<div className="col g4">
										{links && links.length > 0 ? (
											links.map((link) => (
												<span key={link} className="mono xs">
													{link}
												</span>
											))
										) : (
											<span className="xs faint">{t("permissions.none")}</span>
										)}
									</div>
								</SettingRow>
								<SettingRow id="worktree-indicator" label={t("worktrees.indicator")} readOnly>
									<SharedToggle
										setting={view.settings.hideWorktree}
										scope="user"
										label={t("worktrees.indicator")}
										invert
									/>
								</SettingRow>
							</div>
							<p className="xs faint">{t("worktrees.readOnly", { file: view.userFile })}</p>
						</>
					)}
				</SettingsSection>
			)}
			{view && (
				<SettingsSection title={t("worktrees.lsp")} description={t("worktrees.lspNote")} id="setting-lsp">
					<div className="row wrap">
						<span className="badge">{t("worktrees.lspBadge")}</span>
						<SharedToggle setting={view.settings.lsp} scope="user" label={t("worktrees.lsp")} />
						<span className="grow" />
						<button
							type="button"
							className="btn sm"
							disabled={folder === null}
							onClick={() => request("settings.openFile", { folder, file: { kind: "lsp" } }).catch(fail)}
						>
							{t("worktrees.openLsp")}
						</button>
					</div>
				</SettingsSection>
			)}
		</Page>
	);
}
