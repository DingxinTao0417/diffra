// Settings › General: the desktop's own settings (language, closing the last window, start at login, notifications,
// the default folder, transcript detail, sending while Diffra works, the Enter key, how long the agent's questions
// wait before their recommended options are taken) with the tray menu's preview, and
// the CLI's settings the board lists, in the user's scope or the project's. The CLI's settings change through the
// SDK's setters; those it has none for show read-only, dimmed.
import { type ReactNode, useCallback, useState } from "react";
import type { DesktopSettings, TranscriptDetail } from "../../shared/ipc.ts";
import {
	type DesktopChange,
	DOUBLE_ESCAPE_ACTIONS,
	MERMAID_MODES,
	QUESTION_TIMEOUTS,
	type QuestionTimeout,
	type SharedChange,
	type SharedKey,
	type SharedSettingsView,
	TRANSPORTS,
	WRITABLE_SETTINGS,
} from "../../shared/settings.ts";
import type { StringKey } from "../../shared/strings.ts";
import { useT } from "../i18n.tsx";
import { request } from "../request.ts";
import { useDesktopSettings, useWorkspaces } from "../streams.ts";
import { TrayPreview } from "../support/TrayPreview.tsx";
import {
	Choice,
	Page,
	type PageProps,
	ProjectLine,
	type Scope,
	ScopeControl,
	SettingRow,
	SharedChoice,
	SharedText,
	SharedToggle,
	scopedValue,
	TextField,
	Toggle,
	useFieldFocus,
	usePageData,
} from "./controls.tsx";

const DETAIL_KEYS: Record<TranscriptDetail, StringKey> = {
	normal: "general.detailNormal",
	thinking: "general.detailThinking",
	verbose: "general.detailVerbose",
};
const QUESTION_TIMEOUT_KEYS: Record<QuestionTimeout, StringKey> = {
	off: "general.questionsOff",
	"30": "general.questions30",
	"60": "general.questions60",
	"300": "general.questions300",
};
const ESCAPE_KEYS: Record<(typeof DOUBLE_ESCAPE_ACTIONS)[number], StringKey> = {
	tree: "general.escapeTree",
	fork: "general.escapeFork",
	none: "general.escapeNone",
};
const MERMAID_KEYS: Record<(typeof MERMAID_MODES)[number], StringKey> = {
	off: "general.mermaidOff",
	final: "general.mermaidFinal",
	streaming: "general.mermaidStreaming",
};
const TRANSPORT_KEYS: Record<(typeof TRANSPORTS)[number], StringKey> = {
	auto: "general.auto",
	sse: "general.transportSse",
	websocket: "general.transportWebsocket",
	"websocket-cached": "general.transportCached",
};

export function GeneralPage({ project, field }: PageProps) {
	const t = useT();
	const desktop = useDesktopSettings();
	const defaultFolder = useWorkspaces()?.workspaces.find(({ isDefault }) => isDefault)?.folder ?? null;
	const [scope, setScope] = useState<Scope>("user");
	const folder = project?.folder ?? null;
	const load = useCallback(() => request("settings.shared", { folder }), [folder]);
	const { data: view, error, reload, fail } = usePageData(load);
	useFieldFocus(field, view !== null && desktop !== null);
	const shown: Scope = project ? scope : "user";
	return (
		<Page error={error}>
			<div className="row wrap g12">
				<h1 className="h1 grow">{t("settings.general")}</h1>
				<ScopeControl scope={shown} project={project} onChange={setScope} />
				<button
					type="button"
					className="btn sm"
					onClick={() =>
						request("settings.openFile", {
							folder,
							file: { kind: shown === "user" ? "user-settings" : "project-settings" },
						}).catch(fail)
					}
				>
					{t("settings.openFile")}
				</button>
			</div>
			{view && desktop && (
				<GeneralRows
					view={view}
					desktop={desktop}
					scope={shown}
					setShared={(change) => request("settings.setShared", { change }).then(reload).catch(fail)}
					setDesktop={(change) => request("settings.setDesktop", { change }).catch(fail)}
					setDetail={(detail) => request("settings.setTranscriptDetail", { detail }).catch(fail)}
					setLogin={(open) => request("app.setStartAtLogin", { open }).catch(fail)}
					defaultFolder={defaultFolder}
					changeDefaultFolder={() =>
						request("workspace.pickFolder", {})
							.then((picked) => (picked ? request("workspace.setDefaultFolder", { folder: picked }) : null))
							.catch(fail)
					}
					changeDataFolder={(copy) =>
						request("workspace.pickFolder", {})
							.then((picked) => (picked ? request("settings.setDataFolder", { folder: picked, copy }) : null))
							.catch(fail)
					}
					resetDataFolder={() => request("settings.setDataFolder", { folder: null, copy: false }).catch(fail)}
					projectLine={project && <ProjectLine project={project} />}
				/>
			)}
		</Page>
	);
}

function GeneralRows({
	view,
	desktop,
	scope,
	setShared,
	setDesktop,
	setDetail,
	setLogin,
	defaultFolder,
	changeDefaultFolder,
	changeDataFolder,
	resetDataFolder,
	projectLine,
}: {
	view: SharedSettingsView;
	desktop: DesktopSettings;
	scope: Scope;
	setShared: (change: SharedChange) => void;
	setDesktop: (change: DesktopChange) => void;
	setDetail: (detail: TranscriptDetail) => void;
	setLogin: (open: boolean) => void;
	/** Where sessions without a folder start; null until main has sent the workspaces. */
	defaultFolder: string | null;
	changeDefaultFolder: () => void;
	changeDataFolder: (copy: boolean) => void;
	resetDataFolder: () => void;
	projectLine: ReactNode;
}) {
	const t = useT();
	const { settings } = view;
	const user = scope === "user";
	const [copyData, setCopyData] = useState(true);
	// A CLI setting can be changed only in the user's scope, and only when the SDK has a setter for it.
	const readOnly = (...keys: SharedKey[]) => !user || keys.some((key) => !WRITABLE_SETTINGS.has(key));
	const options = <T extends string>(values: readonly T[], keys: Record<T, StringKey>) =>
		values.map((value) => ({ value, label: t(keys[value]) }));
	const onOff = (value: boolean | null) =>
		value === null ? t("general.auto") : t(value ? "general.on" : "general.off");
	const tools = scopedValue(settings.defaultTools, scope);
	const fastModel = scopedValue(settings.fastModel, scope);
	const mod = window.diffra.platform === "darwin" ? "⌘" : "Ctrl";
	return (
		<>
			{user ? (
				<p className="xs muted mono">{t("settings.userFileLine", { file: view.userFile })}</p>
			) : (
				view.project && (
					<div className="col g4">
						{projectLine}
						<p className="note">{t("settings.projectNote", { file: view.project.file })}</p>
						{!view.project.trusted && (
							<p className="note warn">
								{t(view.project.decided ? "settings.projectUntrusted" : "settings.projectUndecided")}
							</p>
						)}
					</div>
				)
			)}
			{view.errors.length > 0 && (
				<p className="note err">{t("settings.fileErrors", { errors: view.errors.join(" · ") })}</p>
			)}
			{user && <p className="xs faint">{t("settings.readOnlyNote")}</p>}

			{user && (
				<>
					<h2 className="h2">{t("general.app")}</h2>
					<div className="box">
						<SettingRow id="language" label={t("general.language")} help={t("general.languageHelp")}>
							<Choice
								label={t("general.language")}
								value={desktop.languageSetting}
								options={[
									{ value: "system", label: t("general.languageSystem") },
									{ value: "zh-CN", label: t("general.languageZh") },
									{ value: "en", label: t("general.languageEn") },
								]}
								onChange={(value) => setDesktop({ kind: "language", value })}
							/>
						</SettingRow>
						<SettingRow id="close" label={t("general.close")} help={t("general.closeHelp")}>
							<Choice
								label={t("general.close")}
								value={desktop.closeLastWindow}
								options={[
									{ value: "tray", label: t("general.closeTray") },
									{ value: "quit", label: t("general.closeQuit") },
								]}
								onChange={(value) => setDesktop({ kind: "closeLastWindow", value })}
							/>
						</SettingRow>
						<SettingRow
							id="login"
							label={t("general.login")}
							help={t(desktop.startAtLogin === null ? "general.loginUnavailable" : "general.loginHelp")}
							readOnly={desktop.startAtLogin === null}
						>
							<Toggle
								label={t("general.login")}
								checked={desktop.startAtLogin ?? false}
								onChange={desktop.startAtLogin === null ? undefined : setLogin}
							/>
						</SettingRow>
						<SettingRow
							id="notifications"
							label={t("general.notifications")}
							help={t("general.notificationsHelp")}
						>
							<Toggle
								label={t("general.notifications")}
								checked={desktop.notifications}
								onChange={(value) => setDesktop({ kind: "notifications", value })}
							/>
						</SettingRow>
						<SettingRow
							id="default-folder"
							label={t("general.defaultFolder")}
							help={t("general.defaultFolderHelp")}
						>
							<span className="xs mono muted ell" title={defaultFolder ?? undefined}>
								{defaultFolder}
							</span>
							<button type="button" className="btn sm" onClick={changeDefaultFolder}>
								{t("general.changeFolder")}
							</button>
						</SettingRow>
						<SettingRow id="data-folder" label={t("general.dataFolder")} help={t("general.dataFolderHelp")}>
							<span className="xs mono muted ell" title={desktop.dataFolder.folder ?? desktop.dataFolder.agent}>
								{desktop.dataFolder.pending ?? desktop.dataFolder.folder ?? desktop.dataFolder.agent}
							</span>
							{desktop.dataFolder.pending === null && (
								<label className="xs muted row g6">
									<input
										type="checkbox"
										checked={copyData}
										onChange={(event) => setCopyData(event.target.checked)}
									/>
									{t("general.dataFolderCopy")}
								</label>
							)}
							<button type="button" className="btn sm" onClick={() => changeDataFolder(copyData)}>
								{t("general.changeFolder")}
							</button>
							{desktop.dataFolder.folder !== null && (
								<button type="button" className="btn sm" onClick={resetDataFolder}>
									{t("general.dataFolderDefault")}
								</button>
							)}
						</SettingRow>
						{desktop.dataFolder.pending !== null && (
							<p className="muted xs" id="data-folder-restart">
								{t("general.dataFolderPending", { folder: desktop.dataFolder.pending })}
							</p>
						)}
					</div>
					<TrayPreview />
				</>
			)}

			<h2 className="h2">{t("general.interaction")}</h2>
			<div className="box">
				{user && (
					<>
						<SettingRow id="detail" label={t("general.detail")} help={t("general.detailHelp")}>
							<Choice
								label={t("general.detail")}
								value={desktop.transcriptDetail}
								options={options(["normal", "thinking", "verbose"], DETAIL_KEYS)}
								onChange={setDetail}
							/>
						</SettingRow>
						<SettingRow id="send" label={t("general.sendWhileRunning")} help={t("general.sendWhileRunningHelp")}>
							<Choice
								label={t("general.sendWhileRunning")}
								value={desktop.sendWhileRunning}
								options={[
									{ value: "steer", label: t("general.steer") },
									{ value: "follow-up", label: t("general.followUp") },
								]}
								onChange={(value) => setDesktop({ kind: "sendWhileRunning", value })}
							/>
						</SettingRow>
					</>
				)}
				<SettingRow
					id="queue"
					label={t("general.queue")}
					help={t("general.queueHelp")}
					readOnly={readOnly("steeringMode")}
				>
					<SharedChoice
						setting={settings.steeringMode}
						scope={scope}
						label={t("general.queue")}
						options={[
							{ value: "one-at-a-time", label: t("general.queueOne") },
							{ value: "all", label: t("general.queueAll") },
						]}
						onChange={(value) => setShared({ key: "steeringMode", value })}
					/>
				</SettingRow>
				{user && (
					<SettingRow id="enter" label={t("general.enter")}>
						<Choice
							label={t("general.enter")}
							value={desktop.enterKey}
							options={[
								{ value: "enter", label: t("general.enterSends") },
								{ value: "mod-enter", label: t("general.modEnterSends", { key: mod }) },
							]}
							onChange={(value) => setDesktop({ kind: "enterKey", value })}
						/>
					</SettingRow>
				)}
				{user && (
					<SettingRow id="questions" label={t("general.questions")} help={t("general.questionsHelp")}>
						<Choice
							label={t("general.questions")}
							value={desktop.questionTimeout}
							options={options(QUESTION_TIMEOUTS, QUESTION_TIMEOUT_KEYS)}
							onChange={(value) => setDesktop({ kind: "questionTimeout", value })}
						/>
					</SettingRow>
				)}
				<SettingRow
					id="escape"
					label={t("general.escape")}
					help={t("general.escapeHelp")}
					readOnly={readOnly("doubleEscapeAction")}
				>
					<SharedChoice
						setting={settings.doubleEscapeAction}
						scope={scope}
						label={t("general.escape")}
						options={options(DOUBLE_ESCAPE_ACTIONS, ESCAPE_KEYS)}
						onChange={(value) => setShared({ key: "doubleEscapeAction", value })}
					/>
				</SettingRow>
				{user && (
					<SettingRow id="editor" label={t("general.editor")} help={t("general.editorHelp")}>
						<EditorChoice current={desktop.editor} onChange={(value) => setDesktop({ kind: "editor", value })} />
					</SettingRow>
				)}
			</div>

			<h2 className="h2">{t("general.tools")}</h2>
			<div className="box">
				<SettingRow id="tools" label={t("general.defaultTools")} help={t("general.defaultToolsHelp")} readOnly top>
					<div className="chips wide">
						{tools === null ? (
							<span className="xs faint">
								{scope === "user" ? t("general.defaultToolsUnset") : t("settings.notSet")}
							</span>
						) : (
							tools.map((tool) => (
								<span key={tool} className="chip">
									{tool}
								</span>
							))
						)}
					</div>
				</SettingRow>
				<SettingRow id="codemode" label={t("general.codemode")} help={t("general.codemodeHelp")} readOnly>
					<SharedChoice
						setting={settings.codemodeMode}
						scope={scope}
						label={t("general.codemode")}
						options={[
							{ value: "on", label: "on" },
							{ value: "only", label: "only" },
						]}
						fallback="on"
					/>
					<SharedText
						setting={settings.codemodeBudget}
						scope={scope}
						label={t("general.codemodeBudget")}
						placeholder="3000"
						className="input narrow"
					/>
				</SettingRow>
				<SettingRow id="fast-model" label={t("general.fastModel")} help={t("general.fastModelHelp")} readOnly>
					<span className={fastModel === null ? "chip" : "chip mono"}>
						{fastModel ?? t("general.sameAsSession")}
					</span>
				</SettingRow>
			</div>

			<h2 className="h2">{t("general.webSearch")}</h2>
			<div className="box">
				<SettingRow
					id="web-search"
					label={t("general.webSearchTool")}
					help={t("general.webSearchToolHelp")}
					readOnly
				>
					<Choice
						label={t("general.webSearchTool")}
						value={onOff(scopedValue(settings.webSearch, scope))}
						options={[t("general.auto"), t("general.on"), t("general.off")].map((label) => ({
							value: label,
							label,
						}))}
					/>
				</SettingRow>
				<SettingRow id="search-model" label={t("general.searchModel")} help={t("general.searchModelHelp")} readOnly>
					<SharedText
						setting={settings.webSearchModel}
						scope={scope}
						label={t("general.searchModel")}
						className="input mono mid"
					/>
				</SettingRow>
				<SettingRow id="open-pages" label={t("general.openPages")} help={t("general.openPagesHelp")} readOnly>
					<SharedToggle setting={settings.webExtractor} scope={scope} label={t("general.openPages")} fallback />
				</SettingRow>
				<SettingRow id="search-limits" label={t("general.limits")} help={t("general.limitsHelp")} readOnly>
					<SharedText
						setting={settings.webSearchTimeoutMs}
						scope={scope}
						label={t("general.searchTime")}
						className="input narrow"
					/>
					<SharedText
						setting={settings.webSearchMax}
						scope={scope}
						label={t("general.searchCount")}
						className="input narrow"
					/>
				</SettingRow>
			</div>

			<h2 className="h2">{t("general.sessions")}</h2>
			<div className="box">
				<SettingRow id="session-dir" label={t("general.sessionDir")} help={t("general.sessionDirHelp")} readOnly>
					<SharedText
						setting={settings.sessionDir}
						scope={scope}
						label={t("general.sessionDir")}
						placeholder="~/.diffra/agent/sessions"
						className="input mono mid"
					/>
				</SettingRow>
				<SettingRow
					id="compact"
					label={t("general.compact")}
					help={t("general.compactHelp")}
					readOnly={readOnly("compaction")}
				>
					<SharedToggle
						setting={settings.compaction}
						scope={scope}
						label={t("general.compact")}
						onChange={(value) => setShared({ key: "compaction", value })}
					/>
					<SharedText
						setting={settings.compactionReserve}
						scope={scope}
						label={t("general.reserve")}
						className="input narrow"
					/>
					<SharedText
						setting={settings.compactionKeep}
						scope={scope}
						label={t("general.keep")}
						className="input narrow"
					/>
				</SettingRow>
				<SettingRow id="branch-summary" label={t("general.branchSummary")} readOnly>
					<SharedToggle
						setting={settings.branchSummarySkip}
						scope={scope}
						label={t("general.branchSummary")}
						invert
					/>
				</SettingRow>
			</div>

			<h2 className="h2">{t("general.images")}</h2>
			<div className="box">
				<SettingRow id="resize" label={t("general.resize")} readOnly={readOnly("imageResize")}>
					<SharedToggle
						setting={settings.imageResize}
						scope={scope}
						label={t("general.resize")}
						onChange={(value) => setShared({ key: "imageResize", value })}
					/>
				</SettingRow>
				<SettingRow id="block-images" label={t("general.blockImages")} readOnly={readOnly("blockImages")}>
					<SharedToggle
						setting={settings.blockImages}
						scope={scope}
						label={t("general.blockImages")}
						onChange={(value) => setShared({ key: "blockImages", value })}
					/>
				</SettingRow>
				<SettingRow
					id="mermaid"
					label={t("general.mermaid")}
					help={t("general.mermaidHelp")}
					readOnly={readOnly("mermaid")}
				>
					<SharedChoice
						setting={settings.mermaid}
						scope={scope}
						label={t("general.mermaid")}
						options={options(MERMAID_MODES, MERMAID_KEYS)}
						onChange={(value) => setShared({ key: "mermaid", value })}
					/>
				</SettingRow>
				<SettingRow id="cost-notices" label={t("general.costNotices")} readOnly={readOnly("cacheNotices")}>
					<SharedToggle
						setting={settings.cacheNotices}
						scope={scope}
						label={t("general.costNotices")}
						onChange={(value) => setShared({ key: "cacheNotices", value })}
					/>
				</SettingRow>
			</div>

			<h2 className="h2">{t("general.network")}</h2>
			<div className="box">
				<SettingRow id="transport" label={t("general.transport")} readOnly={readOnly("transport")}>
					<SharedChoice
						setting={settings.transport}
						scope={scope}
						label={t("general.transport")}
						options={options(TRANSPORTS, TRANSPORT_KEYS)}
						onChange={(value) => setShared({ key: "transport", value })}
					/>
				</SettingRow>
				<SettingRow id="proxy" label={t("general.proxy")} readOnly>
					<span className="badge">{t("general.userOnly")}</span>
					<TextField
						label={t("general.proxy")}
						value={settings.httpProxy.user ?? ""}
						placeholder="http://127.0.0.1:7890"
						className="input mono mid"
					/>
				</SettingRow>
				<SettingRow
					id="retry"
					label={t("general.retry")}
					help={t("general.retryHelp")}
					readOnly={readOnly("retry")}
				>
					<SharedToggle
						setting={settings.retry}
						scope={scope}
						label={t("general.retry")}
						onChange={(value) => setShared({ key: "retry", value })}
					/>
					<SharedText
						setting={settings.maxRetries}
						scope={scope}
						label={t("general.maxRetries")}
						className="input tiny"
					/>
					<SharedText
						setting={settings.idleTimeoutMs}
						scope={scope}
						label={t("general.idleTimeout")}
						className="input narrow"
						onSave={(text) => {
							const value = Number(text);
							if (Number.isInteger(value) && value >= 0) setShared({ key: "idleTimeoutMs", value });
						}}
					/>
				</SettingRow>
				<SettingRow
					id="shell"
					label={t("general.shell")}
					help={t("general.shellHelp")}
					readOnly={readOnly("shellPath")}
				>
					<SharedText
						setting={settings.shellPath}
						scope={scope}
						label={t("general.shell")}
						placeholder={
							window.diffra.platform === "win32" ? "C:\\Program Files\\Git\\bin\\bash.exe" : "/bin/zsh"
						}
						className="input mono mid"
						onSave={(text) => setShared({ key: "shellPath", value: text.trim() || null })}
					/>
					<SharedText
						setting={settings.shellPrefix}
						scope={scope}
						label={t("general.shellPrefix")}
						placeholder={t("general.shellPrefix")}
						className="input mono short"
						onSave={(text) => setShared({ key: "shellPrefix", value: text.trim() || null })}
					/>
				</SettingRow>
				<SettingRow id="analytics" label={t("general.analytics")} readOnly={readOnly("analytics")}>
					<SharedToggle
						setting={settings.analytics}
						scope={scope}
						label={t("general.analyticsLabel")}
						onChange={(value) => setShared({ key: "analytics", value })}
					/>
					<SharedToggle
						setting={settings.installTelemetry}
						scope={scope}
						label={t("general.installLabel")}
						onChange={(value) => setShared({ key: "installTelemetry", value })}
					/>
				</SettingRow>
			</div>
		</>
	);
}

// The editor Open in editor starts: the ones main found on this machine (VS Code first), "自动" for the best one, or
// a command the user types. A terminal editor opens in a Terminal tab.
function EditorChoice({ current, onChange }: { current: string; onChange: (value: string) => void }) {
	const t = useT();
	const load = useCallback(() => request("settings.editors", { chosen: current }), [current]);
	const { data: view, error } = usePageData(load);
	const [custom, setCustom] = useState(false);
	if (error) return <span className="xs err">{error}</span>;
	if (!view) return <span className="xs faint">{t("settings.loading")}</span>;
	const best = view.candidates[0];
	const isCandidate = view.candidates.some(({ command }) => command === current);
	const typed = custom || (current !== "" && !isCandidate);
	const set = (value: string) => {
		setCustom(false);
		onChange(value);
	};
	return (
		<div className="col g6">
			<select
				className="input mid"
				aria-label={t("general.editor")}
				value={typed ? "custom" : current}
				onChange={(event) => {
					const value = event.target.value;
					if (value === "custom") setCustom(true);
					else set(value);
				}}
			>
				<option value="">{t("general.editorAuto", { name: best ? best.name : t("general.editorNone") })}</option>
				{view.candidates.map((candidate) => (
					<option key={candidate.command} value={candidate.command}>
						{candidate.terminal ? t("general.editorInTerminal", { name: candidate.name }) : candidate.name}
					</option>
				))}
				<option value="custom">{t("general.editorCustom")}</option>
			</select>
			{typed && (
				<TextField
					label={t("general.editorCommand")}
					value={current}
					placeholder="code --wait"
					className="input mono mid"
					onSave={(text) => onChange(text)}
				/>
			)}
			<span className="xs faint mono ell" title={view.resolved}>
				{t("general.editorNow", { command: view.resolved })}
			</span>
		</div>
	);
}
