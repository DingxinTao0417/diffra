// Settings › General: the desktop's common settings in one unified configuration, with the CLI's advanced
// settings kept under a disclosure. The CLI's settings change through the SDK's setters; those it has none for
// show read-only, dimmed.
import { useCallback, useState } from "react";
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
	AdvancedSection,
	Choice,
	Page,
	PageHeader,
	type PageProps,
	SettingRow,
	SettingsSection,
	SharedChoice,
	SharedText,
	SharedToggle,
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

export function GeneralPage({ field }: PageProps) {
	const t = useT();
	const desktop = useDesktopSettings();
	const defaultFolder = useWorkspaces()?.workspaces.find(({ isDefault }) => isDefault)?.folder ?? null;
	const load = useCallback(() => request("settings.shared", { folder: null }), []);
	const { data: view, error, reload, fail } = usePageData(load);
	useFieldFocus(field, view !== null && desktop !== null);
	return (
		<Page error={error}>
			<PageHeader
				title={t("settings.general")}
				description={t("general.description")}
				actions={
					<button
						type="button"
						className="btn sm"
						onClick={() =>
							request("settings.openFile", { folder: null, file: { kind: "user-settings" } }).catch(fail)
						}
					>
						{t("settings.openFile")}
					</button>
				}
			/>
			{view && desktop && (
				<GeneralRows
					view={view}
					desktop={desktop}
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
				/>
			)}
		</Page>
	);
}

function GeneralRows({
	view,
	desktop,
	setShared,
	setDesktop,
	setDetail,
	setLogin,
	defaultFolder,
	changeDefaultFolder,
	changeDataFolder,
	resetDataFolder,
}: {
	view: SharedSettingsView;
	desktop: DesktopSettings;
	setShared: (change: SharedChange) => void;
	setDesktop: (change: DesktopChange) => void;
	setDetail: (detail: TranscriptDetail) => void;
	setLogin: (open: boolean) => void;
	defaultFolder: string | null;
	changeDefaultFolder: () => void;
	changeDataFolder: (copy: boolean) => void;
	resetDataFolder: () => void;
}) {
	const t = useT();
	const { settings } = view;
	const [copyData, setCopyData] = useState(true);
	const readOnly = (...keys: SharedKey[]) => keys.some((key) => !WRITABLE_SETTINGS.has(key));
	const options = <T extends string>(values: readonly T[], keys: Record<T, StringKey>) =>
		values.map((value) => ({ value, label: t(keys[value]) }));
	const onOff = (value: boolean | null) =>
		value === null ? t("general.auto") : t(value ? "general.on" : "general.off");
	const tools = settings.defaultTools.value;
	const fastModel = settings.fastModel.value;
	const mod = window.diffra.platform === "darwin" ? "⌘" : "Ctrl";
	return (
		<>
			<div className="scope-bar">
				<span className="badge b-ok">{t("settings.unifiedConfig")}</span>
				<span className="sp" />
				<span className="path" title={view.userFile}>
					{view.userFile}
				</span>
			</div>
			{view.errors.length > 0 && (
				<p className="note err">{t("settings.fileErrors", { errors: view.errors.join(" · ") })}</p>
			)}

			<SettingsSection title={t("general.startup")} description={t("general.startupHelp")}>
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
					<SettingRow id="notifications" label={t("general.notifications")} help={t("general.notificationsHelp")}>
						<Toggle
							label={t("general.notifications")}
							checked={desktop.notifications}
							onChange={(value) => setDesktop({ kind: "notifications", value })}
						/>
					</SettingRow>
				</div>
			</SettingsSection>

			<SettingsSection title={t("general.sessionInteraction")} description={t("general.sessionInteractionHelp")}>
				<div className="box">
					<SettingRow id="default-folder" label={t("general.defaultFolder")} help={t("general.defaultFolderHelp")}>
						<span className="xs mono muted ell" title={defaultFolder ?? undefined}>
							{defaultFolder}
						</span>
						<button type="button" className="btn sm" onClick={changeDefaultFolder}>
							{t("general.changeFolder")}
						</button>
					</SettingRow>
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
					<SettingRow id="questions" label={t("general.questions")} help={t("general.questionsHelp")}>
						<Choice
							label={t("general.questions")}
							value={desktop.questionTimeout}
							options={options(QUESTION_TIMEOUTS, QUESTION_TIMEOUT_KEYS)}
							onChange={(value) => setDesktop({ kind: "questionTimeout", value })}
						/>
					</SettingRow>
					<SettingRow id="editor" label={t("general.editor")} help={t("general.editorHelp")}>
						<EditorChoice current={desktop.editor} onChange={(value) => setDesktop({ kind: "editor", value })} />
					</SettingRow>
				</div>
			</SettingsSection>

			<SettingsSection title={t("general.data")} description={t("general.dataHelp")}>
				<div className="box">
					<SettingRow id="data-folder" label={t("general.dataFolder")} help={t("general.dataFolderHelp")}>
						<span
							className="xs mono muted ell"
							title={desktop.dataFolder.pending ?? desktop.dataFolder.folder ?? desktop.dataFolder.agent}
						>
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
			</SettingsSection>

			<AdvancedSection title={t("general.advanced")} description={t("general.advancedHelp")}>
				<p className="xs faint">{t("settings.readOnlyNote")}</p>
				<SettingsSection title={t("general.interaction")}>
					<div className="box">
						<SettingRow id="queue" label={t("general.queue")} help={t("general.queueHelp")}>
							<SharedChoice
								setting={settings.steeringMode}
								scope="user"
								label={t("general.queue")}
								options={[
									{ value: "one-at-a-time", label: t("general.queueOne") },
									{ value: "all", label: t("general.queueAll") },
								]}
								onChange={(value) => setShared({ key: "steeringMode", value })}
							/>
						</SettingRow>
						<SettingRow id="escape" label={t("general.escape")} help={t("general.escapeHelp")}>
							<SharedChoice
								setting={settings.doubleEscapeAction}
								scope="user"
								label={t("general.escape")}
								options={options(DOUBLE_ESCAPE_ACTIONS, ESCAPE_KEYS)}
								onChange={(value) => setShared({ key: "doubleEscapeAction", value })}
							/>
						</SettingRow>
					</div>
				</SettingsSection>

				<SettingsSection title={t("general.tools")}>
					<div className="box">
						<SettingRow
							id="tools"
							label={t("general.defaultTools")}
							help={t("general.defaultToolsHelp")}
							readOnly
							top
						>
							<div className="chips wide">
								{tools === null ? (
									<span className="xs faint">{t("general.defaultToolsUnset")}</span>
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
								scope="user"
								label={t("general.codemode")}
								options={[
									{ value: "on", label: "on" },
									{ value: "only", label: "only" },
								]}
								fallback="on"
							/>
							<SharedText
								setting={settings.codemodeBudget}
								scope="user"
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
				</SettingsSection>

				<SettingsSection title={t("general.webSearch")}>
					<div className="box">
						<SettingRow
							id="web-search"
							label={t("general.webSearchTool")}
							help={t("general.webSearchToolHelp")}
							readOnly
						>
							<Choice
								label={t("general.webSearchTool")}
								value={onOff(settings.webSearch.value)}
								options={[t("general.auto"), t("general.on"), t("general.off")].map((label) => ({
									value: label,
									label,
								}))}
							/>
						</SettingRow>
						<SettingRow
							id="search-model"
							label={t("general.searchModel")}
							help={t("general.searchModelHelp")}
							readOnly
						>
							<SharedText
								setting={settings.webSearchModel}
								scope="user"
								label={t("general.searchModel")}
								className="input mono mid"
							/>
						</SettingRow>
						<SettingRow id="open-pages" label={t("general.openPages")} help={t("general.openPagesHelp")} readOnly>
							<SharedToggle
								setting={settings.webExtractor}
								scope="user"
								label={t("general.openPages")}
								fallback
							/>
						</SettingRow>
						<SettingRow id="search-limits" label={t("general.limits")} help={t("general.limitsHelp")} readOnly>
							<SharedText
								setting={settings.webSearchTimeoutMs}
								scope="user"
								label={t("general.searchTime")}
								className="input narrow"
							/>
							<SharedText
								setting={settings.webSearchMax}
								scope="user"
								label={t("general.searchCount")}
								className="input narrow"
							/>
						</SettingRow>
					</div>
				</SettingsSection>

				<SettingsSection title={t("general.sessions")}>
					<div className="box">
						<SettingRow
							id="session-dir"
							label={t("general.sessionDir")}
							help={t("general.sessionDirHelp")}
							readOnly
						>
							<SharedText
								setting={settings.sessionDir}
								scope="user"
								label={t("general.sessionDir")}
								placeholder="~/.diffra/agent/sessions"
								className="input mono mid"
							/>
						</SettingRow>
						<SettingRow
							id="compact"
							label={t("general.compact")}
							help={t("general.compactHelp")}
							readOnly={readOnly("compaction", "compactionPercent")}
						>
							<SharedToggle
								setting={settings.compaction}
								scope="user"
								label={t("general.compact")}
								onChange={(value) => setShared({ key: "compaction", value })}
							/>
							<SharedText
								setting={settings.compactionPercent}
								scope="user"
								label={t("general.compactPercent")}
								placeholder="80"
								className="input narrow"
								onSave={(text) => {
									const value = Number(text.trim().replace(/%$/, ""));
									if (Number.isInteger(value) && value >= 1 && value <= 100)
										setShared({ key: "compactionPercent", value });
								}}
							/>
							<span className="xs faint">%</span>
						</SettingRow>
						<SettingRow id="branch-summary" label={t("general.branchSummary")} readOnly>
							<SharedToggle
								setting={settings.branchSummarySkip}
								scope="user"
								label={t("general.branchSummary")}
								invert
							/>
						</SettingRow>
					</div>
				</SettingsSection>

				<SettingsSection title={t("general.images")}>
					<div className="box">
						<SettingRow id="resize" label={t("general.resize")} readOnly={readOnly("imageResize")}>
							<SharedToggle
								setting={settings.imageResize}
								scope="user"
								label={t("general.resize")}
								onChange={(value) => setShared({ key: "imageResize", value })}
							/>
						</SettingRow>
						<SettingRow id="block-images" label={t("general.blockImages")} readOnly={readOnly("blockImages")}>
							<SharedToggle
								setting={settings.blockImages}
								scope="user"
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
								scope="user"
								label={t("general.mermaid")}
								options={options(MERMAID_MODES, MERMAID_KEYS)}
								onChange={(value) => setShared({ key: "mermaid", value })}
							/>
						</SettingRow>
						<SettingRow id="cost-notices" label={t("general.costNotices")} readOnly={readOnly("cacheNotices")}>
							<SharedToggle
								setting={settings.cacheNotices}
								scope="user"
								label={t("general.costNotices")}
								onChange={(value) => setShared({ key: "cacheNotices", value })}
							/>
						</SettingRow>
					</div>
				</SettingsSection>

				<SettingsSection title={t("general.network")}>
					<div className="box">
						<SettingRow id="transport" label={t("general.transport")} readOnly={readOnly("transport")}>
							<SharedChoice
								setting={settings.transport}
								scope="user"
								label={t("general.transport")}
								options={options(TRANSPORTS, TRANSPORT_KEYS)}
								onChange={(value) => setShared({ key: "transport", value })}
							/>
						</SettingRow>
						<SettingRow id="proxy" label={t("general.proxy")} readOnly>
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
								scope="user"
								label={t("general.retry")}
								onChange={(value) => setShared({ key: "retry", value })}
							/>
							<SharedText
								setting={settings.maxRetries}
								scope="user"
								label={t("general.maxRetries")}
								className="input tiny"
							/>
							<SharedText
								setting={settings.idleTimeoutMs}
								scope="user"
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
								scope="user"
								label={t("general.shell")}
								placeholder={
									window.diffra.platform === "win32" ? "C:\\Program Files\\Git\\bin\\bash.exe" : "/bin/zsh"
								}
								className="input mono mid"
								onSave={(text) => setShared({ key: "shellPath", value: text.trim() || null })}
							/>
							<SharedText
								setting={settings.shellPrefix}
								scope="user"
								label={t("general.shellPrefix")}
								placeholder={t("general.shellPrefix")}
								className="input mono short"
								onSave={(text) => setShared({ key: "shellPrefix", value: text.trim() || null })}
							/>
						</SettingRow>
						<SettingRow id="analytics" label={t("general.analytics")} readOnly={readOnly("analytics")}>
							<SharedToggle
								setting={settings.analytics}
								scope="user"
								label={t("general.analyticsLabel")}
								onChange={(value) => setShared({ key: "analytics", value })}
							/>
							<SharedToggle
								setting={settings.installTelemetry}
								scope="user"
								label={t("general.installLabel")}
								onChange={(value) => setShared({ key: "installTelemetry", value })}
							/>
						</SettingRow>
					</div>
				</SettingsSection>
				<TrayPreview />
			</AdvancedSection>
		</>
	);
}

// The editor Open in editor starts: the ones main found on this machine (VS Code first, "自动" for the best one), or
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
