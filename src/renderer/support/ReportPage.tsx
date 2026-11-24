// Settings › Report a problem: what went wrong, the open session the report is about, and whether it carries the
// transcript, a summary the session's model writes (which the user can edit) or neither. Upload report shows every
// file of the report in full, redacted, before anything leaves the machine, and sends it only on Send report, to
// the host the CLI's `/bug` sends to; Save as zip keeps it on disk instead. Beside it: the outcome, offline mode, and
// the logs and diagnostics to look at.
import { useCallback, useState } from "react";
import type { ReportBundle, ReportConversation, ReportInfo } from "../../shared/support.ts";
import { useActions } from "../actions.tsx";
import { useT } from "../i18n.tsx";
import { request } from "../request.ts";
import { Page, useFieldFocus, usePageData } from "../settings/controls.tsx";

type Outcome =
	| { kind: "uploaded"; id: string }
	| { kind: "upload-failed"; message: string }
	| { kind: "saved"; file: string };

export function ReportPage({ field }: { field: string | undefined }) {
	const t = useT();
	const load = useCallback(() => request("report.info", {}), []);
	const { data: info, error, fail } = usePageData(load);
	useFieldFocus(field, info !== null);
	return (
		<Page error={error}>
			<div className="col g4">
				<h1 className="h1">{t("settings.report")}</h1>
				<p className="muted sm">{t("report.intro")}</p>
			</div>
			{info && <ReportForm info={info} fail={fail} />}
		</Page>
	);
}

function ReportForm({ info, fail }: { info: ReportInfo; fail: (failure: unknown) => void }) {
	const t = useT();
	const actions = useActions();
	const [description, setDescription] = useState("");
	const [sessionId, setSessionId] = useState<string | null>(info.sessions[0]?.id ?? null);
	const session = info.sessions.find(({ id }) => id === sessionId) ?? null;
	const [conversation, setConversation] = useState<ReportConversation>(session ? "summary" : "none");
	const [summary, setSummary] = useState<string | null>(null);
	const [summaryState, setSummaryState] = useState<"idle" | "writing" | "editing">("idle");
	const [review, setReview] = useState<ReportBundle | null>(null);
	const [busy, setBusy] = useState(false);
	const [outcome, setOutcome] = useState<Outcome | null>(null);
	const shown: ReportConversation = session ? conversation : "none";
	const model = session?.model ?? t("report.sessionModel");
	const ready = shown !== "summary" || summary !== null;

	const build = (carry: ReportConversation = shown) =>
		request("report.build", {
			sessionId,
			description,
			conversation: carry,
			summary: carry === "summary" ? summary : null,
		});
	const save = (bundle: Promise<ReportBundle>) => {
		setBusy(true);
		bundle
			.then((built) => request("report.save", { reportId: built.id }))
			.then((saved) => {
				if (saved) setOutcome({ kind: "saved", file: saved.file });
			})
			.catch(fail)
			.finally(() => setBusy(false));
	};
	const send = (bundle: ReportBundle) => {
		setBusy(true);
		request("report.send", { reportId: bundle.id })
			.then(({ id }) => {
				setOutcome({ kind: "uploaded", id });
				setReview(null);
			})
			.catch((failure: unknown) =>
				setOutcome({
					kind: "upload-failed",
					message: (failure instanceof Error ? failure.message : String(failure)).replace(
						/^report\.send failed: /,
						"",
					),
				}),
			)
			.finally(() => setBusy(false));
	};
	const writeSummary = () => {
		if (!sessionId) return;
		setSummaryState("writing");
		request("report.summarize", { sessionId, description })
			.then((text) => setSummary(text))
			.catch(fail)
			.finally(() => setSummaryState("idle"));
	};

	return (
		<div className="row top wrap g16">
			<div className="box report-main">
				{review ? (
					<div className="box-b col g12">
						<h2 className="h2">{t("report.reviewTitle", { host: info.host })}</h2>
						<p className="xs muted">{t("report.reviewHelp")}</p>
						{review.files.map((file) => (
							<details key={file.name} className="report-file" open>
								<summary className="sm b">
									{t("report.file", { name: file.name, size: sizeText(file.text) })}
								</summary>
								<pre className="pre report-text">{file.text}</pre>
							</details>
						))}
						<div className="row wrap">
							<span className="xs faint grow">{t("report.host", { host: info.host })}</span>
							<button type="button" className="btn ghost" disabled={busy} onClick={() => setReview(null)}>
								{t("common.back")}
							</button>
							<button
								type="button"
								className="btn"
								disabled={busy}
								onClick={() => save(Promise.resolve(review))}
							>
								{t("report.save")}
							</button>
							<button
								type="button"
								className="btn primary"
								disabled={busy || info.offline}
								onClick={() => send(review)}
							>
								{t(busy ? "report.sending" : "report.send")}
							</button>
						</div>
					</div>
				) : (
					<div className="box-b col g16">
						{info.crash && (
							<p className="note warn sm">
								{t("report.crash", {
									when: new Date(info.crash.at).toLocaleString(),
									message: info.crash.message,
								})}
							</p>
						)}
						<label className="field">
							<span className="label">
								{t("report.description")} <span className="faint">{t("report.optional")}</span>
							</span>
							<textarea
								className="input area"
								rows={3}
								value={description}
								maxLength={10_000}
								onChange={(event) => setDescription(event.target.value)}
							/>
						</label>
						<label className="field">
							<span className="label">{t("report.session")}</span>
							<select
								className="input"
								value={sessionId ?? ""}
								onChange={(event) => {
									setSessionId(event.target.value || null);
									setSummary(null);
								}}
							>
								{info.sessions.map((each) => (
									<option key={each.id} value={each.id}>
										{each.title ?? t("session.untitled")}
									</option>
								))}
								<option value="">{t("report.noSession")}</option>
							</select>
						</label>
						<fieldset className="col g8" aria-label={t("report.conversation")}>
							<span className="label">{t("report.conversation")}</span>
							<Option
								checked={shown === "transcript"}
								disabled={!session}
								onChange={() => setConversation("transcript")}
								label={t("report.transcript")}
								help={t("report.transcriptHelp")}
							/>
							<Option
								checked={shown === "summary"}
								disabled={!session}
								onChange={() => setConversation("summary")}
								label={t("report.summary", { model })}
								help={t("report.summaryHelp")}
							/>
							<Option
								checked={shown === "none"}
								onChange={() => setConversation("none")}
								label={t("report.neither")}
							/>
						</fieldset>
						{shown === "summary" && (
							<div className="boxed col g4 sm">
								<span className="row">
									<span className="b grow">{t("report.summaryBox")}</span>
									{summary !== null && (
										<button
											type="button"
											className="btn ghost sm"
											onClick={() => setSummaryState(summaryState === "editing" ? "idle" : "editing")}
										>
											{t(summaryState === "editing" ? "report.editDone" : "report.edit")}
										</button>
									)}
								</span>
								{summaryState === "writing" ? (
									<span className="muted">{t("report.writing", { model })}</span>
								) : summaryState === "editing" ? (
									<textarea
										className="input area"
										rows={8}
										aria-label={t("report.summaryBox")}
										value={summary ?? ""}
										onChange={(event) => setSummary(event.target.value || null)}
									/>
								) : summary !== null ? (
									<span className="muted report-summary">{summary}</span>
								) : (
									<button type="button" className="btn sm report-write" onClick={writeSummary}>
										{t("report.write")}
									</button>
								)}
							</div>
						)}
						<div className="row wrap">
							<span className="xs faint grow">{t("report.host", { host: info.host })}</span>
							<button type="button" className="btn" disabled={busy || !ready} onClick={() => save(build())}>
								{t("report.save")}
							</button>
							<button
								type="button"
								className="btn primary"
								disabled={busy || !ready || info.offline}
								onClick={() => {
									setBusy(true);
									build()
										.then(setReview)
										.catch(fail)
										.finally(() => setBusy(false));
								}}
							>
								{t("report.upload")}
							</button>
						</div>
					</div>
				)}
			</div>
			<div className="col g12 report-side">
				{outcome?.kind === "uploaded" && (
					<div className="note row sm">
						<span className="ok">✓</span>
						<span className="grow">{t("report.uploaded", { id: outcome.id })}</span>
						<button
							type="button"
							className="btn ghost sm"
							onClick={() => request("app.copy", { text: outcome.id }).catch(actions.report)}
						>
							{t("report.copy")}
						</button>
					</div>
				)}
				{outcome?.kind === "upload-failed" && (
					<div className="note err col g8 sm" role="alert">
						<span>{t("report.uploadFailed", { message: outcome.message })}</span>
						<div className="row">
							<button
								type="button"
								className="btn sm"
								disabled={busy || !review}
								onClick={() => review && save(Promise.resolve(review))}
							>
								{t("report.save")}
							</button>
						</div>
					</div>
				)}
				{outcome?.kind === "saved" && <p className="note sm">{t("report.saved", { file: outcome.file })}</p>}
				{info.offline && <p className="note sm">{t("report.offline")}</p>}
				<div id="setting-report-logs" className="box">
					<div className="box-h">
						<span className="h3">{t("report.logs")}</span>
					</div>
					<div className="list sm">
						<div className="li">
							<span className="grow">{t("report.agentLogs")}</span>
							<button
								type="button"
								className="btn ghost sm"
								onClick={() => request("about.openFolder", { folder: "agent" }).catch(actions.report)}
							>
								{t("report.openFolder")}
							</button>
						</div>
						<div className="li">
							<span className="grow">
								{t("report.mcpLog")} <span className="mono xs faint">mcp.log</span>
							</span>
							<button
								type="button"
								className="btn ghost sm"
								onClick={() =>
									request("settings.openFile", { folder: null, file: { kind: "mcp-log" } }).catch(
										actions.report,
									)
								}
							>
								{t("report.view")}
							</button>
						</div>
						<div className="li">
							<span className="grow">
								{t("report.extensionErrors")}{" "}
								{info.extensionErrors > 0 && <span className="badge b-err">{info.extensionErrors}</span>}
							</span>
							<button
								type="button"
								className="btn ghost sm"
								onClick={() => actions.navigate({ kind: "extensions", tab: "packages", field: "issues" })}
							>
								{t("report.view")}
							</button>
						</div>
						<div className="li">
							<span className="grow">{t("report.diagnostics")}</span>
							<button
								type="button"
								className="btn ghost sm"
								disabled={busy || !session}
								onClick={() => save(build("none"))}
							>
								{t("report.export")}
							</button>
						</div>
					</div>
				</div>
			</div>
		</div>
	);
}

function Option({
	checked,
	disabled,
	onChange,
	label,
	help,
}: {
	checked: boolean;
	disabled?: boolean;
	onChange: () => void;
	label: string;
	help?: string;
}) {
	return (
		<label className="opt">
			<input
				type="radio"
				className="radio"
				name="report-conversation"
				checked={checked}
				disabled={disabled}
				onChange={onChange}
			/>
			<span className="col">
				<span>{label}</span>
				{help && <span className="xs muted">{help}</span>}
			</span>
		</label>
	);
}

// A file's size as the review lists it.
function sizeText(text: string): string {
	const bytes = new TextEncoder().encode(text).length;
	return bytes < 1024 ? `${bytes} B` : `${(bytes / 1024).toFixed(1)} KB`;
}
