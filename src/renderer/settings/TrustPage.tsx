// Settings › Project trust: what trust decides, the project's state with Trust and Don't trust, the default for
// folders without a decision, and the decisions saved in the CLI's trust store, each to change or remove. The trust
// dialog itself (the board's left card) shows before a session's first message, as S2 built it.
import { useCallback } from "react";
import { DEFAULT_TRUST, type DefaultTrust, type TrustOverview } from "../../shared/settings.ts";
import type { StringKey } from "../../shared/strings.ts";
import { useT } from "../i18n.tsx";
import { request } from "../request.ts";
import {
	Choice,
	Page,
	PageHeader,
	type PageProps,
	SettingRow,
	SettingsSection,
	useFieldFocus,
	usePageData,
} from "./controls.tsx";

const DEFAULT_KEYS: Record<DefaultTrust, StringKey> = {
	ask: "trust.ask",
	always: "trust.always",
	never: "trust.never",
};
const NO_DECISION_KEYS: Record<DefaultTrust, StringKey> = {
	ask: "trust.byDefaultAsk",
	always: "trust.byDefaultAlways",
	never: "trust.byDefaultNever",
};

export function TrustPage({ project, field }: PageProps) {
	const t = useT();
	const folder = project?.folder ?? null;
	const load = useCallback(() => request("trust.overview", { folder }), [folder]);
	const { data: overview, error, reload, fail } = usePageData(load);
	useFieldFocus(field, overview !== null);
	const save = (path: string, trusted: boolean | null) =>
		request("trust.save", { folder: path, trusted }).then(reload).catch(fail);
	return (
		<Page error={error}>
			<PageHeader title={t("settings.trust")} description={t("trust.intro")} />
			{overview && (
				<>
					<div className="row top wrap g16">
						{project && overview.current && (
							<div className="box half">
								<div className="box-b col g12">
									<div className="row wrap">
										<span className="b grow">
											{t(project.source === "session" ? "trust.currentSession" : "trust.currentWorkspace", {
												name: project.name,
											})}
										</span>
										<span className={overview.current.trusted ? "badge b-ok" : "badge b-err"}>
											{t(overview.current.trusted ? "trust.trusted" : "trust.untrusted")}
										</span>
									</div>
									<p className="mono xs">{overview.current.folder}</p>
									<p className="xs muted">{stateText(overview, t)}</p>
									{overview.current.resources.length > 0 && (
										<p className="xs faint mono">
											{t("trust.resources", { list: overview.current.resources.join(", ") })}
										</p>
									)}
									<div className="row wrap">
										<button
											type="button"
											className="btn sm"
											disabled={savedHere(overview) === true}
											onClick={() => save(overview.current?.folder ?? "", true)}
										>
											{t("trust.trust")}
										</button>
										<button
											type="button"
											className="btn sm"
											disabled={savedHere(overview) === false}
											onClick={() => save(overview.current?.folder ?? "", false)}
										>
											{t("trust.distrust")}
										</button>
									</div>
									<p className="xs faint">{t("trust.reloadNote")}</p>
								</div>
							</div>
						)}
						<div className="box half">
							<SettingRow id="default-trust" label={t("trust.defaultLabel")} help={t("trust.defaultHelp")} top>
								<Choice
									label={t("trust.defaultLabel")}
									value={overview.defaultTrust}
									options={DEFAULT_TRUST.map((value) => ({ value, label: t(DEFAULT_KEYS[value]) }))}
									onChange={(value) => request("trust.setDefault", { value }).then(reload).catch(fail)}
								/>
							</SettingRow>
						</div>
					</div>

					<SettingsSection title={t("trust.saved")} id="setting-saved-trust">
						<div className="box scrollx">
							{overview.decisions.length === 0 ? (
								<p className="faint list-empty">{t("trust.none")}</p>
							) : (
								<table className="tbl narrow-table">
									<thead>
										<tr>
											<th>{t("trust.folder")}</th>
											<th>{t("trust.decision")}</th>
											<th>
												<span className="sr-only">{t("trust.actions")}</span>
											</th>
										</tr>
									</thead>
									<tbody>
										{overview.decisions.map((decision) => (
											<tr key={decision.path}>
												<td className="mono xs">{decision.path}</td>
												<td>
													<span className={decision.trusted ? "ok" : "err"}>
														{t(decision.trusted ? "trust.trustedRow" : "trust.untrustedRow")}
													</span>
												</td>
												<td>
													<div className="row">
														<button
															type="button"
															className="btn ghost sm"
															aria-label={t("trust.changeLabel", { path: decision.path })}
															onClick={() => save(decision.path, !decision.trusted)}
														>
															{t("trust.change")}
														</button>
														<button
															type="button"
															className="btn ghost sm"
															aria-label={t("trust.removeLabel", { path: decision.path })}
															onClick={() => save(decision.path, null)}
														>
															{t("trust.remove")}
														</button>
													</div>
												</td>
											</tr>
										))}
									</tbody>
								</table>
							)}
						</div>
						{overview.error && <p className="note err">{overview.error}</p>}
						<p className="xs muted">{t("trust.file", { file: overview.file })}</p>
					</SettingsSection>
				</>
			)}
		</Page>
	);
}

/** Why the project is trusted or not: this run's answer, a saved decision (its own or a parent's), or the rules. */
function stateText(overview: TrustOverview, t: (key: StringKey, values?: Record<string, string>) => string): string {
	const current = overview.current;
	if (!current) return "";
	if (current.thisRun) return t("trust.thisRun");
	if (current.saved) {
		return savedHere(overview) === null ? t("trust.inherited", { path: current.saved.path }) : t("trust.savedHere");
	}
	return current.resources.length === 0 ? t("trust.needsNothing") : t(NO_DECISION_KEYS[overview.defaultTrust]);
}

/** The decision saved for the project's folder itself (not a parent's), unless this run's answer overrides it. */
function savedHere(overview: TrustOverview): boolean | null {
	const current = overview.current;
	if (!current?.saved?.own || current.thisRun) return null;
	return current.saved.trusted;
}
