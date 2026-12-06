// The main process: data folder, single instance, navigation rules, sessions, models and sign-in, git and gh for
// the Changes pane, the sessions' terminal tabs, the browser's profile, the Files pane's editor and file manager,
// the settings pages (with Hooks), the Extensions view, the app shell (tray,
// closing the last window, start at login, the question before quitting, notifications), the first-run setup,
// problem reports, updates, the SSH servers with the workspaces on them, IPC, menu and windows.
import { existsSync, readFileSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { homedir, userInfo } from "node:os";
import { basename, dirname, isAbsolute, join, relative } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
	builtInExtensions,
	createMcpExtension,
	getAgentDir,
	getPackageDir,
	type InlineExtension,
	type ModelRuntime,
	SettingsManager,
	VERSION,
} from "@diffra-ai/cli";
import {
	app,
	BrowserWindow,
	ClipboardItem,
	clipboard,
	dialog,
	type IpcMainEvent,
	type IpcMainInvokeEvent,
	ipcMain,
	Menu,
	nativeImage,
	nativeTheme,
	protocol,
	session,
	shell,
} from "electron";
import { quitQuestion, trayEntries } from "../shared/app-shell.ts";
import { CHANNEL_REQUEST, CHANNEL_SUBSCRIBE, CHANNEL_UNSUBSCRIBE } from "../shared/channels.ts";
import { DESIGN_PREFIX } from "../shared/design.ts";
import type { EditorCandidate, EditorsView } from "../shared/editors.ts";
import type { McpView } from "../shared/extensions.ts";
import { insideFolder } from "../shared/files.ts";
import type { AppCommand, DesktopSettings, Platform } from "../shared/ipc.ts";
import type { CatalogRefresh } from "../shared/models.ts";
import type { FolderChoice } from "../shared/onboarding.ts";
import type { PanelState } from "../shared/panes.ts";
import type { WorkspaceMachine } from "../shared/servers.ts";
import type { SettingsFile, SettingsPage } from "../shared/settings.ts";
import { type StringKey, translate } from "../shared/strings.ts";
import { type AboutInfo, parseChangelog } from "../shared/support.ts";
import { type Todo, titleText, todoRefs } from "../shared/todos.ts";
import { VISUAL_SCHEME } from "../shared/visual.ts";
import { BrowserService } from "./browser-service.ts";
import { BROWSER_PARTITION, browsingData, clearBrowsingData, setUpBrowserProfile } from "./browser-session.ts";
import { reportGateway, uploadReport } from "./bug-report.ts";
import { withUnpackedSkills } from "./bundled-skills.ts";
import { CliSettings, type ProjectContext } from "./cli-settings.ts";
import { copyData, DATA_FOLDER, dataLayout, readDataLocation, writeDataLocation } from "./data-location.ts";
import { DesignRenderer } from "./design-render.ts";
import { designResourceFolder, designSkill, readDesignResource } from "./design-resources.ts";
import { DesignService } from "./design-service.ts";
import { isDesignWindow } from "./design-windows.ts";
import { detectEditors, editorLaunch, startEditor } from "./editor.ts";
import { Extensions } from "./extensions.ts";
import { FileIndex } from "./file-index.ts";
import { opensInDefaultApp, resolveInside } from "./file-service.ts";
import { createBranch, readWorkspaceGit, readWorktrees, removeWorktree, switchBranch } from "./git.ts";
import { GitService } from "./git-service.ts";
import { createPullRequest, mergePullRequest, readPullRequest } from "./github.ts";
import { readHooks } from "./hooks.ts";
import { isInstructionFile, readInstructionFiles } from "./instructions.ts";
import { resolveLanguage } from "./language.ts";
import {
	patchMcpServer,
	projectMcpFile,
	readMcpServers,
	readServerLog,
	removeMcpServer,
	saveMcpServer,
	sessionState,
} from "./mcp-config.ts";
import { buildMenu, popupMenu } from "./menu.ts";
import { ModelCatalog, refreshCatalogs } from "./model-catalog.ts";
import { ModelSettings } from "./model-settings.ts";
import { type Notice, type SessionWindows, sessionNotifier, showNotice, showSession } from "./notifications.ts";
import { folderName, needsOnboarding, recentFolders } from "./onboarding.ts";
import { devtoolsDock, panelWidth } from "./panel.ts";
import { samePath } from "./paths.ts";
import { Permissions } from "./permission-settings.ts";
import { ProblemReports, type ReportUploader } from "./problem-reports.ts";
import { ProjectTrust } from "./project-trust.ts";
import { type ConfirmQuit, QuitGuard, quitDialog } from "./quitting.ts";
import { listRemoteFiles } from "./remote-files.ts";
import { machineRoot, makeLocalFolder, RemotePaths, remoteSessionDir } from "./remote-paths.ts";
import type { RemoteTarget } from "./remote-session.ts";
import { createDispatcher } from "./requests.ts";
import { defaultAgent, Servers } from "./servers.ts";
import { SessionCatalog } from "./session-catalog.ts";
import { type RunEnd, SessionHost } from "./session-host.ts";
import { previewImport, SessionDirectory } from "./sessions.ts";
import { loginShellPath } from "./shell-path.ts";
import { SignIns } from "./sign-in.ts";
import { DesktopStore, type StoredWorkspace } from "./store.ts";
import { Stream } from "./streams.ts";
import { readSubagentFiles } from "./subagent-files.ts";
import { draftTodoPrompt, draftTodoTitle, todoMessage } from "./todo-writing.ts";
import { Todos } from "./todos.ts";
import { checkTools } from "./tool-check.ts";
import { runTool, type ToolRunner } from "./tool-runner.ts";
import { type CreateTray, createSystemTray, type TrayActions, trayTemplate } from "./tray.ts";
import { changedFile, turnDiff } from "./turn-diff.ts";
import { electronUpdaterClient, UPDATE_FEEDS, type UpdateClient, Updater } from "./updater.ts";
import { visualResponse, visualTarget } from "./visuals.ts";
import {
	commandStreams,
	createMainWindow,
	createPanelWindow,
	createSessionWindow,
	type WindowOptions,
	windowStreams,
} from "./windows.ts";
import {
	allowedSites,
	allowSite,
	ensureDefaultWorkspace,
	isWorkspaceLocation,
	removeSite,
	removeWorkspace,
	requireWorkspace,
	saveRemoteWorkspace,
	saveWorkspace,
	setDefaultFolder,
	setWorkspaceFlags,
	toWorkspace,
	updateWorkspace,
	workspaceSites,
} from "./workspaces.ts";

/** The system dialogs main opens; the end-to-end entry answers them itself. */
export interface AppDialogs {
	/** Asks for a folder to open as a workspace. */
	pickFolder(window: BrowserWindow): Promise<string | undefined>;
	/** Asks where to save an exported session. */
	saveFile(window: BrowserWindow, defaultName: string): Promise<string | undefined>;
	/** Asks for a session file to import. */
	openSessionFile(window: BrowserWindow): Promise<string | undefined>;
	/** Asks for an SSH private key file, starting in `folder` (`~/.ssh`). */
	pickKeyFile(window: BrowserWindow, folder: string): Promise<string | undefined>;
}

export interface AppOptions {
	/** Registers extra providers in every model runtime; the end-to-end entry adds the faux model and fake providers. */
	registerProviders?: (runtime: ModelRuntime) => void;
	dialogs?: Partial<AppDialogs>;
	/** Moves a deleted session's files away; the system trash unless the end-to-end entry deletes them. */
	trash?: (path: string) => Promise<void>;
	/** Opens an http or https URL in the system browser; the end-to-end entry records it instead. */
	openExternal?: (url: string) => void;
	/** Opens a file or folder in the system's app for it, resolving to an error message or ""; recorded in e2e. */
	openPath?: (path: string) => Promise<string>;
	/** Shows a file in Explorer or the Finder; the end-to-end entry records it instead. */
	reveal?: (path: string) => void;
	/**
	 * The folder sessions without a folder start in until Settings › General changes it: Diffra in the user's
	 * documents, unless the end-to-end entry names one in the test's own folder. Made with the first such session.
	 */
	defaultFolder?: string;
	/** Puts text on the system clipboard; the end-to-end entry records it, so tests leave the clipboard alone. */
	copy?: (text: string) => void;
	/** Puts an image on the system clipboard, false for a format it cannot read; recorded in e2e like `copy`. */
	copyImage?: (image: { mimeType: string; data: Buffer }) => Promise<boolean>;
	/** Starts a GUI editor for Open in editor, in a folder; the end-to-end entry records it instead of starting one. */
	openEditor?: (launch: Extract<ReturnType<typeof editorLaunch>, { kind: "gui" }>, cwd: string) => Promise<void>;
	/** The editors this machine has, best first; the end-to-end entry names its own, so no test starts a real one. */
	findEditors?: (platform: NodeJS.Platform, env: NodeJS.ProcessEnv) => EditorCandidate[];
	/** Extensions every session loads besides the CLI's built-in ones; the end-to-end entry adds a test extension. */
	extensions?: InlineExtension[];
	/** Shows a system notification; the end-to-end entry records it instead. */
	notify?: (notice: Notice) => void;
	/** Runs git and gh for the Changes pane; the end-to-end entry answers gh itself, so no test reaches GitHub. */
	runTool?: ToolRunner;
	/** Variables terminal tabs get on top of the app's environment; the end-to-end entry gives them their own home. */
	terminalEnv?: Record<string, string>;
	/** What the gh sign-in terminal types (`gh auth login`); the end-to-end entry runs its fake gh instead. */
	ghSignIn?: string;
	/** Makes the tray icon; the end-to-end entry records its menu instead, so no test leaves an icon behind. */
	createTray?: CreateTray;
	/** Whether the system starts the app at login; the end-to-end entry records it. Unpackaged builds have none. */
	loginItem?: LoginItem;
	/** Asks before quitting while something goes on; the end-to-end entry records the question and answers it. */
	confirmQuit?: ConfirmQuit;
	/** The release feed; the end-to-end entry fakes it. Unpackaged builds and offline mode check nothing. */
	updates?: UpdateClient;
	/** Where problem reports go; the end-to-end entry records them, so no test uploads one. */
	reports?: ReportUploader;
	/**
	 * The ssh agent servers sign in with when the ssh config names none; undefined finds the user's (defaultAgent).
	 * The end-to-end entry passes null, so no test offers the user's keys to a test server.
	 */
	sshAgent?: string | null;
}

/** Whether the system starts the app at login, and changing it. */
export interface LoginItem {
	get(): boolean;
	set(open: boolean): void;
}

const APP_ID = "dev.diffra.desktop";
// The app's own folder in the default place, where the pointer to another data folder lives; set at start.
let defaultDataFolder = "";
// Windows and macOS are the targets; Linux runs with the default frame.
const platform = process.platform as Platform;
const here = fileURLToPath(new URL(".", import.meta.url));
const rendererUrl = process.env.ELECTRON_RENDERER_URL;
const rendererHtml = join(here, "../renderer/index.html");
const appUrlPrefix = rendererUrl ?? pathToFileURL(join(here, "../renderer/")).href;
// A window that gains focus re-reads the session files at most this often, to show sessions the CLI made.
const REFRESH_ON_FOCUS_MS = 30_000;
// `@` in the composer lists this many files and folders.
const COMPLETION_LIMIT = 12;
// macOS asks the login shell for its PATH once at start; a slow profile gets this long.
const LOGIN_SHELL_TIMEOUT_MS = 3000;
// Automatic update checks: at start, then this often while the app runs.
const UPDATE_INTERVAL_MS = 6 * 60 * 60 * 1000;
// An upload of a report gives up after this long.
const REPORT_UPLOAD_TIMEOUT_MS = 120_000;
// A question a server's connection asks waits this long for the user.
const PROMPT_TIMEOUT_MS = 5 * 60 * 1000;
// The setup's workspace step offers this many folders of the CLI's sessions, and About this many agent releases.
const RECENT_FOLDERS = 5;
const RELEASES_SHOWN = 6;
// The notification titles of a run's or a goal's end.
const RUN_END_TITLES: Record<RunEnd, StringKey> = {
	done: "notify.finished",
	failed: "notify.failed",
	"goal-complete": "notify.goalComplete",
	"goal-stopped": "notify.goalStopped",
};

/** Starts the app; the process quits instead when another instance already runs. */
export function startApp(options: AppOptions): void {
	// Its own data folder, so nothing an earlier Diffra app left in %APPDATA%\Diffra is ever read; the pointer that
	// may name another folder sits there too, before Electron opens either folder.
	defaultDataFolder = defaultUserData();
	app.setPath("userData", defaultDataFolder);
	applyDataLocation();
	app.setAppUserModelId(APP_ID);
	// Before the app is ready, as Electron requires. Standard, so its addresses parse like web ones; secure, so a
	// visual's page gets the APIs of a secure context. It bypasses no CSP. A design's page links the session's files
	// from its opaque origin, so fonts, module scripts and fetch need CORS and the fetch API on the scheme.
	protocol.registerSchemesAsPrivileged([
		{ scheme: VISUAL_SCHEME, privileges: { standard: true, secure: true, corsEnabled: true, supportFetchAPI: true } },
	]);
	if (app.requestSingleInstanceLock()) start(options);
	else app.quit();
}

/** The app's own folder as Electron would use it: `--user-data-dir`, else the app-data folder. */
function defaultUserData(): string {
	return app.commandLine.getSwitchValue("user-data-dir") || join(app.getPath("appData"), DATA_FOLDER);
}

/**
 * Moves the app's own folder and the agent folder to the folder the user chose, copying the data over on the first
 * start there. The agent folder goes through the variable `getAgentDir` reads, so the SDK's own folders follow.
 */
function applyDataLocation(): void {
	const pointer = readDataLocation(defaultDataFolder);
	if (pointer === null) return;
	const layout = dataLayout(pointer.folder);
	if (pointer.source) {
		try {
			copyData(pointer.source, layout);
		} catch (error) {
			// The next start keeps whatever arrived and copies the rest.
			console.warn(`The data could not be copied to ${pointer.folder}`, error);
			return;
		}
		writeDataLocation(defaultDataFolder, { folder: pointer.folder });
	}
	if (!process.env.DIFFRA_CODING_AGENT_DIR) process.env.DIFFRA_CODING_AGENT_DIR = layout.agent;
	app.setPath("userData", layout.desktop);
}

function start(options: AppOptions): void {
	let mainWindow: BrowserWindow | undefined;
	// Set once the app is ready: bringing the main window up, and what closing the last window does.
	let showMain: (() => void) | undefined;
	let quitWithLastWindow = () => platform !== "darwin";
	// macOS: an app started from the Finder lacks the login shell's PATH (Homebrew's git, gh and node).
	const pathReady =
		platform === "darwin"
			? loginShellPath(
					process.env.SHELL || userInfo().shell || "/bin/zsh",
					process.env.PATH ?? "",
					LOGIN_SHELL_TIMEOUT_MS,
				).then((path) => {
					process.env.PATH = path;
				})
			: Promise.resolve();
	const dialogs: AppDialogs = { ...systemDialogs, ...options.dialogs };
	const openExternal = options.openExternal ?? ((url: string) => void shell.openExternal(url));
	const openPath = options.openPath ?? ((path: string) => shell.openPath(path));
	const reveal = options.reveal ?? ((path: string) => shell.showItemInFolder(path));
	const copy = options.copy ?? ((text: string) => clipboard.writeText(text));
	const copyImage = options.copyImage ?? systemCopyImage;
	const openEditor = options.openEditor ?? startEditor;
	const findEditors = options.findEditors ?? detectEditors;
	const openIfWeb = (url: string) => {
		if (url.startsWith("https://") || url.startsWith("http://")) openExternal(url);
	};

	app.on("second-instance", () => showMain?.());

	// App windows never navigate away or open popups; web links go to the system browser. The Browser pane's pages
	// are in the browser's profile and follow its rules (browser-service.ts); design windows keep their own rule
	// (design-windows.ts): they load nothing but what main gives them, and open nothing.
	app.on("web-contents-created", (_event, contents) => {
		if (contents.session === session.fromPartition(BROWSER_PARTITION)) return;
		contents.setWindowOpenHandler(({ url }) => {
			if (!isDesignWindow(contents)) openIfWeb(url);
			return { action: "deny" };
		});
		contents.on("will-navigate", (event, url) => {
			// Read when the navigation happens: a design window is marked after its BrowserWindow exists.
			if (isDesignWindow(contents)) return;
			if (url.startsWith(appUrlPrefix)) return;
			event.preventDefault();
			openIfWeb(url);
		});
	});

	// Without this handler Electron quits with the last window; with the tray the app may keep running.
	app.on("window-all-closed", () => {
		if (quitWithLastWindow()) app.quit();
	});

	app.whenReady()
		.then(async () => {
			await pathReady;
			session.defaultSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
			setUpBrowserProfile();
			const store = DesktopStore.open(join(app.getPath("userData"), "desktop-state.json"));
			if (store.opening.kind === "newer") {
				console.warn(
					`desktop-state.json is from a newer Diffra (version ${store.opening.version}); not saving to it.`,
				);
			} else if (store.opening.kind === "invalid") {
				console.warn(`desktop-state.json could not be read; moved it to ${store.opening.movedTo}.`);
			}
			// The system's documents folder is asked for only when the store has no default workspace yet.
			ensureDefaultWorkspace(store, () => options.defaultFolder ?? join(app.getPath("documents"), "Diffra"));
			quitWithLastWindow = () => (store.state.settings.closeLastWindow ?? "tray") === "quit";
			// The interface language can change while the app runs (Settings › General); everything reads it when it shows.
			let language = resolveLanguage(store.state.settings.language, app.getPreferredSystemLanguages());
			nativeTheme.themeSource = store.state.settings.appearance ?? "system";
			const windowOptions: WindowOptions = {
				store,
				platform,
				preload: join(here, "../preload/index.cjs"),
				load: (window, hash) =>
					rendererUrl
						? window.loadURL(hash ? `${rendererUrl}#${hash}` : rendererUrl)
						: window.loadFile(rendererHtml, hash ? { hash } : undefined),
			};
			const openMainWindow = (hash?: string) => {
				mainWindow = createMainWindow(windowOptions, hash);
			};
			// Brings the main window up, or opens one, and sends it a command; a new window opens at a settings page.
			const showMainWindow = (command?: Extract<AppCommand, { kind: "settings" | "new-session" }>) => {
				const window = mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined;
				if (!window) {
					openMainWindow(command?.kind === "settings" ? `settings=${command.page}` : undefined);
					return;
				}
				if (window.isMinimized()) window.restore();
				window.show();
				window.focus();
				if (command) commandStreams.get(window.webContents.id)?.publish(command);
			};
			showMain = () => showMainWindow();
			const menuActions = {
				newWindow: () => openMainWindow(),
				settings: (page: SettingsPage) => showMainWindow({ kind: "settings", page }),
			};
			Menu.setApplicationMenu(buildMenu(language, platform, menuActions));

			const agentDir = getAgentDir();
			// The local folders that stand for remote workspaces' folders, and where their sessions are kept.
			const remoteRoot = join(app.getPath("userData"), "remote");
			const remoteSessions = (machine: WorkspaceMachine) => remoteSessionDir(join(agentDir, "sessions"), machine);
			const trust = new ProjectTrust(agentDir);
			const settings = new ModelSettings(agentDir);
			const permissions = new Permissions(agentDir);
			const cliSettings = new CliSettings(agentDir);
			const t = (key: StringKey, values?: Record<string, string>) => translate(language, key, values);
			// DIFFRA_OFFLINE as the SDK reads it: nothing goes over the network for updates or reports.
			const offline = /^(1|true|yes)$/i.test(process.env.DIFFRA_OFFLINE ?? "");
			const loginItem = options.loginItem ?? (app.isPackaged ? systemLoginItem : null);
			// Panels popped out into windows of their own, by session id.
			const panelWindows = new Map<string, BrowserWindow>();
			const models = await ModelCatalog.create({
				agentDir,
				settings,
				registerProviders: options.registerProviders,
			});
			const files = new FileIndex();
			const tools = options.runTool ?? runTool;
			const git = new GitService(tools);
			// The CLI's built-in extensions; the MCP extension opens a sign-in's page through the app's opener (http and
			// https only, recorded in the end-to-end tests) instead of starting the platform's browser itself, and the
			// bundled skills load from outside the asar, where their scripts can run.
			const builtIns = builtInExtensions.map(
				(extension): InlineExtension =>
					typeof extension !== "function" && extension.name === "mcp"
						? { ...extension, factory: createMcpExtension({ openUrl: openIfWeb }) }
						: withUnpackedSkills(extension),
			);
			const sessionWindows: SessionWindows = {
				host: () => host,
				mainWindow: () => (mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined),
				openSessionWindow: (sessionId) => createSessionWindow(windowOptions, sessionId),
			};
			const notifySession = sessionNotifier({
				...sessionWindows,
				t,
				notify: (notice) => {
					if (store.state.settings.notifications !== false) (options.notify ?? showNotice)(notice);
				},
			});
			const designResources = designResourceFolder(app.isPackaged, process.resourcesPath, app.getAppPath());
			// The design service answers the windows' design requests; a session that moves or closes takes its Present
			// window with it (design-service.ts).
			let designs: DesignService;
			const host: SessionHost = new SessionHost({
				t,
				onChange: () => publish(),
				onMoved: (from, to) => {
					designs.sessionMoved(from);
					const window = panelWindows.get(from);
					if (!window) return;
					panelWindows.delete(from);
					panelWindows.set(to, window);
				},
				onClosed: (id) => designs.sessionClosed(id),
				onUnseenRun: (id) => directory.markUnread(id),
				onDecision: (id, decision) =>
					notifySession(id, decision.kind === "questions" ? "notify.question" : "notify.approval"),
				onRunEnd: (id, end) => notifySession(id, RUN_END_TITLES[end]),
				trusted: (cwd) => trust.trusted(cwd),
				extensionFactories: [...builtIns, designSkill(designResources), ...(options.extensions ?? [])],
				screenshotDesign: (token, design, board, theme) => designs.screenshot(token, design, board, theme),
				designResource: (path) => readDesignResource(designResources, path),
				registerProviders: options.registerProviders,
				terminalEnv: options.terminalEnv,
				ghSignIn: options.ghSignIn,
				createBrowser: (context) =>
					new BrowserService(context, {
						partition: BROWSER_PARTITION,
						openExternal: openIfWeb,
						allowedSites: (workspaceId) => allowedSites(store, workspaceId),
						allowSite: (workspaceId, site) => allowSite(store, workspaceId, site),
					}),
				files: {
					treeStatus: (cwd) => git.treeStatus(cwd),
					search: (folder, query, limit, list) => files.search(folder, query, limit, list),
				},
				remote: (workspaceId) => remoteTarget(requireWorkspace(store, workspaceId)),
				todos: {
					list: () => todos.view().todos,
					get: (id) => todos.get(id),
					add: (input) => todos.add(input),
					update: (id, patch) => todos.update(id, patch),
					remove: (id) => todos.remove(id),
					link: (id, sessionId) => todos.link(id, sessionId),
					projectOf: (sessionId) => directory.workspaceOf(sessionId),
					projects: () =>
						store.state.workspaces
							.filter((workspace) => workspace.archivedAt === undefined)
							.map((workspace) => ({
								id: workspace.id,
								name: toWorkspace(workspace, t("workspace.default")).name,
							})),
					confirmText: (title) => ({
						title: t("todos.deleteTitle"),
						message: t("todos.deleteMessage", { title }),
					}),
				},
			});
			// Settings live in a file each session reads once; after a change every session reads it again.
			const settingsChanged = async () => {
				await host.reloadSettings();
				await models.update();
			};
			designs = new DesignService({
				host,
				renderer: new DesignRenderer(),
				t,
				saveFile: (window, name) => dialogs.saveFile(window, name),
				pickFolder: (window) => dialogs.pickFolder(window),
			});
			// The default session only: the Browser pane's profile has no visuals and no designs.
			protocol.handle(VISUAL_SCHEME, (request) => {
				if (request.url.startsWith(DESIGN_PREFIX)) return designs.respond(request.url);
				const target = visualTarget(request.url);
				return visualResponse(target && host.visualHtml(target.sessionId, target.itemId));
			});
			const signIns = new SignIns({
				runtime: models.runtime,
				deviceId: () => settings.deviceId(),
				openUrl: openIfWeb,
				finish: async (providerId) => {
					const refreshed = await models
						.refreshProvider(providerId)
						.catch((): CatalogRefresh => ({ kind: "failed", providers: [providerId] }));
					await host.syncModels([providerId]);
					await models.update();
					return models.outcome(providerId, refreshed);
				},
			});
			const directory = new SessionDirectory({
				store,
				host,
				catalog: new SessionCatalog(),
				files,
				trash: options.trash ?? ((path) => shell.trashItem(path)),
				defaultName: () => t("workspace.default"),
				sessionDir: (workspace) => workspace.remote && remoteSessions(workspace.remote.machine),
				standIn: (workspace) => {
					if (workspace.remote) standIn(workspace.remote.machine, workspace.remote.path);
				},
				onChange: () => publish(),
			});
			const extensions = new Extensions({
				agentDir,
				builtins: builtIns.flatMap((extension) =>
					typeof extension !== "function" && extension.builtin ? [extension.name] : [],
				),
				issues: (folder) => host.issues(folder),
				commit: async (folder) => {
					const result = await tools("git", { cwd: folder, args: ["rev-parse", "--short", "HEAD"] });
					return result.kind === "ok" ? result.stdout.trim() || null : null;
				},
				reload: (folder) => host.reloadResources(folder),
			});
			const servers = new Servers({
				store,
				sshDir: join(homedir(), ".ssh"),
				home: homedir(),
				agent: options.sshAgent === undefined ? defaultAgent(process.platform) : options.sshAgent,
				promptTimeoutMs: PROMPT_TIMEOUT_MS,
				onChange: () => serversStream.publish(servers.view()),
			});
			const serversStream = new Stream("servers", null, () => servers.view());
			// Todos get their titles from the default model, and their prompts from the fast one.
			const requireModel = (kind: "default" | "fast") => {
				const model = models.modelFor(kind);
				if (!model) throw new Error(t("todos.noModel"));
				return model;
			};
			const todos = new Todos({
				store,
				writeTitle: async (content, signal) =>
					draftTodoTitle(models.runtime, requireModel("default"), content, signal),
				onChange: () => todosStream.publish(todos.view()),
			});
			const todosStream = new Stream("todos", null, () => todos.view());
			const requireTodo = (id: string): Todo => {
				const todo = todos.get(id);
				if (!todo) throw new Error(`There is no todo ${id}.`);
				return todo;
			};
			const todoProject = (todo: Todo): string | null => {
				const workspace = store.state.workspaces.find((candidate) => candidate.id === todo.workspaceId);
				return workspace ? toWorkspace(workspace, t("workspace.default")).name : null;
			};
			// A message that names todos links them to the session it is sent in.
			const linkTodos = (sessionId: string, text: string) => {
				for (const id of todoRefs(text)) todos.link(id, sessionId);
			};
			// The local folder that stands for a remote folder, made when it is missing.
			const standIn = (machine: WorkspaceMachine, path: string) =>
				makeLocalFolder(machineRoot(remoteRoot, machine), path, process.platform);
			// The machine a remote workspace's sessions run on, connected or not; null for a workspace on this machine.
			const remoteTarget = async (workspace: StoredWorkspace): Promise<RemoteTarget | null> => {
				if (!workspace.remote) return null;
				const { machine, path } = workspace.remote;
				const id = machine.serverId;
				return {
					machine: servers.handle(id),
					machineId: id,
					name: servers.name(id),
					paths: new RemotePaths(machineRoot(remoteRoot, machine), path),
					sessionDir: remoteSessions(machine),
				};
			};
			// The remote workspace whose local stand-in a settings page or the trust question names, if it is one.
			const remoteAt = (folder: string) => {
				const same = samePath(folder);
				return store.state.workspaces.find((workspace) => workspace.remote && same(workspace.folder));
			};
			// Refuses what opens or changes a remote workspace's folder on this machine (its stand-in is empty).
			const localOnly = (workspace: StoredWorkspace | undefined) => {
				if (workspace?.remote) throw new Error(t("remote.localOnly"));
			};
			// The session's git: the app's for a session on this machine, its machine's for an open remote one; a remote
			// session's stand-in folder is never read with this machine's git.
			const sessionGit = (sessionId: string) => {
				const remote = host.isOpen(sessionId) ? host.remoteGit(sessionId) : null;
				if (remote) return remote;
				localOnly(sessionWorkspace(sessionId));
				return { git, cwd: directory.cwd(sessionId) };
			};
			const sessionWorkspace = (sessionId: string) => requireWorkspace(store, directory.workspaceOf(sessionId));
			const workspacesStream = new Stream("workspaces", null, () => directory.snapshot());
			const publish = () => {
				workspacesStream.publish(directory.snapshot());
				refreshTray();
			};
			// The tray's menu follows the open sessions; it is built again only when what it shows changed.
			const trayActions: TrayActions = {
				openSession: (sessionId) => showSession(sessionWindows, sessionId),
				newSession: () => showMainWindow({ kind: "new-session" }),
				open: () => showMainWindow(),
				pauseGoals: () => host.pauseGoals(),
				quit: () => app.quit(),
			};
			const tray = (options.createTray ?? createSystemTray(platform))(() => showMainWindow());
			let trayShown = "";
			const refreshTray = () => {
				const entries = trayEntries(host.activity());
				const shown = JSON.stringify([language, entries]);
				if (shown === trayShown) return;
				trayShown = shown;
				tray.show(trayTemplate(entries, t, trayActions));
			};
			const quitGuard = new QuitGuard(
				() => quitQuestion(host.activity()),
				options.confirmQuit ?? quitDialog(t, () => BrowserWindow.getFocusedWindow() ?? sessionWindows.mainWindow()),
				// Kept running with no window open (the last one closed with Quit set): show the sessions again.
				() => {
					if (BrowserWindow.getAllWindows().length === 0) openMainWindow();
				},
			);
			const updateStream = new Stream("update", null, () => updater.state);
			const feed = UPDATE_FEEDS[process.platform];
			const updater = new Updater(
				options.updates ?? (app.isPackaged && !offline && feed ? electronUpdaterClient(feed) : null),
				!app.isPackaged ? "unpackaged" : offline ? "offline" : "platform",
				(state) => updateStream.publish(state),
			);
			const reports = new ProblemReports({
				agentDir,
				desktopVersion: app.getVersion(),
				host,
				runtime: models.runtime,
				globalSettings: () => SettingsManager.create(agentDir, agentDir).getGlobalSettings(),
				uploader: options.reports ?? {
					host: new URL(reportGateway()).host,
					offline: () => offline,
					upload: (files, token) =>
						uploadReport(files, reportGateway(), token, AbortSignal.timeout(REPORT_UPLOAD_TIMEOUT_MS)),
				},
			});
			// The setup shows until it is finished or skipped, when needsOnboarding says it is needed at all.
			let onboarding = needsOnboarding(
				agentDir,
				models.models().length > 0,
				store.state.settings.onboarded === true,
			);
			// The folder sessions are kept in: the `sessionDir` setting, or the agent folder's.
			const sessionsDir = async () =>
				(await cliSettings.read(null)).settings.sessionDir.value ?? join(agentDir, "sessions");
			const toolChecks = async () =>
				checkTools({
					agentDir,
					shellPath: (await cliSettings.read(null)).settings.shellPath.value ?? undefined,
					offline,
					runTool: tools,
				});
			// Where the data lives: the agent folder in use, the folder the user chose, and one that waits for a restart.
			const dataFolder = (): DesktopSettings["dataFolder"] => {
				const pointer = readDataLocation(defaultDataFolder);
				const desktop = app.getPath("userData");
				const pending = pointer && join(pointer.folder, "desktop") !== desktop ? pointer.folder : null;
				return { agent: agentDir, folder: desktop === defaultDataFolder ? null : dirname(desktop), pending };
			};
			const desktopSettings = (): DesktopSettings => {
				const saved = store.state.settings;
				return {
					dataFolder: dataFolder(),
					autoUpdate: saved.autoUpdate ?? true,
					startAtLogin: loginItem?.get() ?? null,
					transcriptDetail: saved.transcriptDetail ?? "normal",
					panelWidth: panelWidth(store.state.panel),
					devtoolsDock: devtoolsDock(store.state.panel),
					language,
					languageSetting: saved.language,
					notifications: saved.notifications ?? true,
					closeLastWindow: saved.closeLastWindow ?? "tray",
					appearance: saved.appearance ?? "system",
					accent: saved.accent ?? "violet",
					uiFont: saved.uiFont ?? "inter",
					codeFont: saved.codeFont ?? "jetbrains",
					sendWhileRunning: saved.sendWhileRunning ?? "steer",
					enterKey: saved.enterKey ?? "enter",
					questionTimeout: saved.questionTimeout ?? "60",
					editor: saved.editor ?? "",
					density: cliSettings.outputPad() === 0 ? "compact" : "comfortable",
				};
			};
			const settingsStream = new Stream("settings", null, desktopSettings);
			// A panel gets one window of its own; closing it puts the panel back into the session's window.
			const popOut = (sessionId: string) => {
				const open = panelWindows.get(sessionId);
				if (open) {
					open.focus();
					return;
				}
				if (!host.isOpen(sessionId)) throw new Error(`No open session ${sessionId}.`);
				if (!host.setPoppedOut(sessionId, true)?.poppedOut) throw new Error("The panel has no tab to pop out.");
				const window = createPanelWindow(windowOptions, sessionId);
				panelWindows.set(sessionId, window);
				window.on("closed", () => {
					for (const [id, shown] of panelWindows) {
						if (shown !== window) continue;
						panelWindows.delete(id);
						host.setPoppedOut(id, false);
					}
				});
			};
			// A panel that is no longer popped out (hidden, or its last tab closed) closes its window.
			const followPanel = (sessionId: string, panel: PanelState) => {
				if (!panel.poppedOut) panelWindows.get(sessionId)?.close();
			};
			stopSessionsBeforeQuit(host, () => {
				tray.destroy();
				updater.stop();
				servers.dispose();
				todos.dispose();
			});
			// Only the file this window picked may be imported.
			const pickedImports = new WeakMap<BrowserWindow, string>();
			// Trust boundary: the settings pages name a project folder, which must be a workspace's folder or worktree on
			// this machine (a remote workspace's local stand-in holds nothing to read or write).
			const requireLocation = (folder: string) => {
				if (!isWorkspaceLocation(store, folder)) throw new Error(`${folder} is not a workspace folder.`);
				localOnly(remoteAt(folder));
			};
			// The project a settings page names, with what trust says about it. A remote workspace's local stand-in is
			// none: its project settings are on its machine, which its sessions never read.
			const projectOf = (folder: string | null): ProjectContext | null => {
				if (folder === null || remoteAt(folder)) return null;
				requireLocation(folder);
				return { folder, trusted: trust.trusted(folder), decided: trust.decided(folder) };
			};
			// The editor Open in editor starts: the one picked in Settings › General, else the settings file's
			// `externalEditor`, else the best this machine has (VS Code first, Notepad or nano last).
			const editorCommand = (folder: string | null, picked?: string): string => {
				const chosen = (picked ?? store.state.settings.editor ?? "").trim();
				if (chosen !== "") return chosen;
				const configured = cliSettings.editorSetting(projectOf(folder)).trim();
				if (configured !== "") return configured;
				// Always one: detection ends with Notepad (nano on macOS).
				return findEditors(platform, process.env)[0]?.command ?? (platform === "win32" ? "notepad" : "nano");
			};
			// The mcp.json a server goes to: the user's, or a trusted project's (the SDK reads it only then).
			const mcpFile = (scope: "global" | "project", folder: string | null): string => {
				if (scope === "global") return join(agentDir, "mcp.json");
				const project = projectOf(folder);
				if (!project?.trusted) throw new Error("The project's mcp.json loads only in a trusted project.");
				return projectMcpFile(project.folder);
			};
			// The servers of a page's project, with what its session (the one named, else the latest there) shows.
			const mcpView = (folder: string | null, sessionId: string | null): McpView => {
				const project = projectOf(folder);
				const { servers, errors } = readMcpServers(agentDir, project);
				const session =
					(sessionId !== null && host.isOpen(sessionId)
						? host.list().find(({ id }) => id === sessionId)
						: undefined) ?? (folder === null ? undefined : host.sessionsIn(folder)[0]);
				const state = session && host.mcpState(session.id);
				return {
					userFile: join(agentDir, "mcp.json"),
					project: project && {
						folder: project.folder,
						file: projectMcpFile(project.folder),
						trusted: project.trusted,
					},
					servers: servers.map((server) => ({
						...server,
						session: state ? sessionState(server, state.tools) : null,
					})),
					errors,
					session: session ? { id: session.id, title: session.title } : null,
					logFile: join(agentDir, "mcp.log"),
					unreachable:
						state !== undefined &&
						!state.indirect &&
						state.tools.some(({ exposure }) => exposure === "codemode" || exposure === "deferred"),
				};
			};
			// A server of a page's project by name, as its files define it.
			const mcpServer = (folder: string | null, name: string) => {
				const server = readMcpServers(agentDir, projectOf(folder)).servers.find((entry) => entry.name === name);
				if (!server) throw new Error(`No MCP server ${name} here.`);
				return server;
			};
			// The path of a file a settings page names, found again here: a window never names the path that opens.
			const settingsFilePath = async (folder: string | null, file: SettingsFile): Promise<string> => {
				if (file.kind === "user-settings") return join(agentDir, "settings.json");
				if (file.kind === "mcp-log") return join(agentDir, "mcp.log");
				if (file.kind === "mcp") return mcpFile(file.scope, folder);
				if (file.kind === "skill" || file.kind === "prompt") {
					// Only a skill or template the page lists for its scope opens.
					const view = await extensions.read(projectOf(folder));
					const listed = file.kind === "skill" ? view.skills : view.prompts;
					if (!listed.some(({ path }) => path === file.path)) {
						throw new Error(`${file.path} is not a ${file.kind} listed here.`);
					}
					return file.path;
				}
				if (folder === null) throw new Error("This file belongs to a project; open a session or workspace first.");
				requireLocation(folder);
				switch (file.kind) {
					case "project-settings":
						return join(folder, ".diffra", "settings.json");
					case "lsp":
						return join(folder, ".lsp.json");
					case "instruction":
						if (!isInstructionFile(readInstructionFiles(folder, agentDir, trust.trusted(folder)), file.path)) {
							throw new Error(`${file.path} is not an instruction file of ${folder}.`);
						}
						return file.path;
					case "subagent":
						if (!readSubagentFiles(agentDir, projectOf(folder)).files.some(({ path }) => path === file.path)) {
							throw new Error(`${file.path} is not a subagent definition of ${folder}.`);
						}
						return file.path;
				}
			};

			const dispatch = createDispatcher<BrowserWindow>({
				...designs.handlers(),
				"app.info": () => ({ version: app.getVersion(), platform, language, onboarding }),
				"app.menu": ({ menu: name, x, y }, window) => {
					const menu = Menu.getApplicationMenu();
					if (menu) popupMenu(menu, name, window, x, y);
					return null;
				},
				"app.copy": ({ text }) => {
					copy(text);
					return null;
				},
				"app.trayMenu": () => trayEntries(host.activity()),
				"app.setStartAtLogin": ({ open }) => {
					if (!loginItem) throw new Error("Start at login works in the installed app.");
					loginItem.set(open);
					settingsStream.publish(desktopSettings());
					return null;
				},
				"onboarding.folders": async () => {
					// The projects: the default workspace is no folder to set up, and archived ones are put away.
					const workspaces = store.state.workspaces.filter(
						(workspace) =>
							!workspace.default &&
							!workspace.remote &&
							workspace.archivedAt === undefined &&
							existsSync(workspace.folder),
					);
					const choices: Array<Omit<FolderChoice, "branch">> = [
						...workspaces.map((workspace) => ({
							folder: workspace.folder,
							name: toWorkspace(workspace, t("workspace.default")).name,
							workspaceId: workspace.id,
						})),
						...recentFolders(await sessionsDir(), RECENT_FOLDERS)
							.filter((folder) => !workspaces.some((workspace) => samePath(workspace.folder)(folder)))
							.map((folder) => ({ folder, name: folderName(folder), workspaceId: null })),
					];
					return Promise.all(
						choices.map(async (choice) => ({
							...choice,
							branch: (await readWorkspaceGit(choice.folder)).branch,
						})),
					);
				},
				"onboarding.tools": () => toolChecks(),
				"onboarding.finish": () => {
					onboarding = false;
					store.update((state) => ({ ...state, settings: { ...state.settings, onboarded: true } }));
					return null;
				},
				"about.info": async (): Promise<AboutInfo> => {
					const { sandbox } = await permissions.read(null);
					const agentPackage = getPackageDir();
					// Trust boundary: a file of an installed package.
					const manifest: unknown = JSON.parse(readFileSync(join(agentPackage, "package.json"), "utf8"));
					const license =
						typeof manifest === "object" && manifest !== null && "license" in manifest ? manifest.license : null;
					return {
						version: app.getVersion(),
						agentVersion: VERSION,
						agentLicense: typeof license === "string" ? license : "",
						agentDir,
						sessionsDir: await sessionsDir(),
						tools: await toolChecks(),
						sandbox: { mode: sandbox.mode, network: sandbox.network, windows: sandbox.windows },
						releases: parseChangelog(readFileSync(join(agentPackage, "CHANGELOG.md"), "utf8"), RELEASES_SHOWN),
						offline,
					};
				},
				"about.openFolder": async ({ folder }) => {
					const error = await openPath(folder === "agent" ? agentDir : await sessionsDir());
					if (error) throw new Error(error);
					return null;
				},
				"update.check": () => {
					updater.check().catch((error: unknown) => console.error("The update check failed", error));
					return null;
				},
				"update.install": async () => {
					if (await quitGuard.ask()) updater.install();
					return null;
				},
				"report.info": () => reports.info(),
				"report.summarize": ({ sessionId, description }) => reports.summarize(sessionId, description),
				"report.build": (draft) => reports.build(draft),
				"report.save": ({ reportId }, window) => reports.save(reportId, (name) => dialogs.saveFile(window, name)),
				"report.send": ({ reportId }) => reports.send(reportId),
				"window.new": () => {
					openMainWindow();
					return null;
				},
				"workspace.pickFolder": async (_params, window) => (await dialogs.pickFolder(window)) ?? null,
				"workspace.create": async ({ folder, name, icon, color }) => {
					if (!existsSync(folder)) throw new Error(`${folder} does not exist.`);
					const workspace = saveWorkspace(store, folder, { name, icon, color });
					await directory.refresh();
					return toWorkspace(workspace, t("workspace.default"));
				},
				"workspace.createRemote": async ({ machineId, path, name, icon, color }) => {
					const machine: WorkspaceMachine = { kind: "ssh", serverId: machineId };
					// Trust boundary: the folder comes from the renderer; it must be a folder there (connecting if needed).
					const remote = servers.machine(machineId);
					const folder = await remote.realPath(path);
					if ((await remote.stat(folder))?.kind !== "directory") throw new Error(`${folder} is not a folder.`);
					const workspace = saveRemoteWorkspace(store, machine, folder, standIn(machine, folder), {
						name,
						icon,
						color,
					});
					await directory.refresh();
					return toWorkspace(workspace, t("workspace.default"));
				},
				"workspace.update": ({ workspaceId, name, icon, color }) => {
					updateWorkspace(store, workspaceId, { name, icon, color });
					publish();
					return null;
				},
				"workspace.remove": ({ workspaceId }) => {
					removeWorkspace(store, workspaceId);
					publish();
					return null;
				},
				"workspace.flags": ({ workspaceId, flags }) => {
					setWorkspaceFlags(store, workspaceId, flags);
					publish();
					return null;
				},
				"workspace.reveal": ({ workspaceId }) => {
					const workspace = requireWorkspace(store, workspaceId);
					localOnly(workspace);
					reveal(workspace.folder);
					return null;
				},
				"workspace.setDefaultFolder": async ({ folder }) => {
					// Trust boundary: the folder comes from the renderer; the folder picker only names folders that exist.
					if (!existsSync(folder)) throw new Error(`${folder} does not exist.`);
					setDefaultFolder(store, folder);
					await directory.refresh();
					return null;
				},
				// A remote workspace's sessions run in its folder: no branch to switch or worktree to pick before one starts.
				"workspace.git": ({ workspaceId }) => {
					const workspace = requireWorkspace(store, workspaceId);
					return workspace.remote
						? { branch: null, branches: [], worktrees: [] }
						: readWorkspaceGit(workspace.folder);
				},
				"workspace.commands": ({ workspaceId }) =>
					extensions.commands(projectOf(requireWorkspace(store, workspaceId).folder)),
				"workspace.switchBranch": async ({ workspaceId, branch }) => {
					const workspace = requireWorkspace(store, workspaceId);
					localOnly(workspace);
					const { folder } = workspace;
					await switchBranch(folder, branch);
					return readWorkspaceGit(folder);
				},
				"workspace.createBranch": async ({ workspaceId, name }) => {
					const workspace = requireWorkspace(store, workspaceId);
					localOnly(workspace);
					const { folder } = workspace;
					await createBranch(folder, name);
					return readWorkspaceGit(folder);
				},
				// A remote workspace has no project resources here to trust.
				"workspace.untrusted": () =>
					store.state.workspaces
						.filter(
							(workspace) =>
								!workspace.remote && existsSync(workspace.folder) && !trust.trusted(workspace.folder),
						)
						.map(({ id }) => id),
				"trust.check": ({ folder }) => (remoteAt(folder) ? null : trust.prompt(folder)),
				"trust.decide": ({ folder, choice }) => {
					trust.decide(folder, choice);
					return null;
				},
				"trust.overview": ({ folder }) => trust.overview(projectOf(folder)?.folder ?? null),
				"trust.save": async ({ folder, trusted }) => {
					if (!trust.overview(null).decisions.some(({ path }) => path === folder)) requireLocation(folder);
					trust.save(folder, trusted);
					// Full access follows the folder's trust in the sessions open there.
					await host.reloadSettings();
					return null;
				},
				"trust.setDefault": async ({ value }) => {
					await trust.setDefault(value);
					await host.reloadSettings();
					return null;
				},
				"session.create": async ({ workspaceId, location, model, approval }) => ({
					sessionId: await directory.create(workspaceId, location, model, approval),
				}),
				"session.open": ({ sessionId }) => directory.open(sessionId),
				"session.relocate": async ({ sessionId, workspaceId, how }) => ({
					sessionId: await directory.relocate(sessionId, workspaceId, how),
				}),
				"session.prompt": ({ sessionId, text, images }) => {
					host.prompt(sessionId, text, images);
					linkTodos(sessionId, text);
					return null;
				},
				"session.followUp": ({ sessionId, text, images }) => {
					host.followUp(sessionId, text, images);
					linkTodos(sessionId, text);
					return null;
				},
				"session.abort": async ({ sessionId }) => {
					await host.abort(sessionId);
					return null;
				},
				"session.rename": ({ sessionId, name }) => {
					directory.rename(sessionId, name);
					return null;
				},
				"session.flags": ({ sessionId, flags }) => {
					directory.setFlags(sessionId, flags);
					return null;
				},
				"session.clone": async ({ sessionId }) => ({ sessionId: await directory.clone(sessionId) }),
				"session.delete": async ({ sessionId }) => {
					await directory.delete(sessionId);
					panelWindows.get(sessionId)?.close();
					return null;
				},
				"session.export": async ({ sessionId, format }, window) => {
					const title = directory.snapshot().sessions.find(({ id }) => id === sessionId)?.title;
					const file = await dialogs.saveFile(window, `${fileName(title ?? sessionId)}.${format}`);
					if (!file) return null;
					await directory.export(sessionId, format, file);
					return { file };
				},
				"session.importPick": async (_params, window) => {
					const file = await dialogs.openSessionFile(window);
					if (!file) return null;
					pickedImports.set(window, file);
					return previewImport(file);
				},
				"session.import": async ({ file, workspaceId }, window) => {
					if (pickedImports.get(window) !== file) throw new Error("Pick the session file to import first.");
					pickedImports.delete(window);
					return { sessionId: await directory.importFile(file, workspaceId) };
				},
				"session.details": ({ sessionId }) => directory.details(sessionId),
				"session.openFolder": async ({ sessionId }) => {
					localOnly(sessionWorkspace(sessionId));
					const error = await openPath(directory.cwd(sessionId));
					if (error) throw new Error(error);
					return null;
				},
				"session.setModel": async ({ sessionId, model }) => {
					await host.setModel(sessionId, model);
					return null;
				},
				"session.answerDecision": ({ sessionId, decisionId, answer }) => {
					host.answerDecision(sessionId, decisionId, answer);
					return null;
				},
				"session.explainDecision": ({ sessionId, decisionId }) => host.explainDecision(sessionId, decisionId),
				"session.openPlanFile": async ({ sessionId, planId }) => {
					// The path comes from the plan's approval in main, never from the renderer.
					const error = await openPath(host.planFile(sessionId, planId));
					if (error) throw new Error(error);
					return null;
				},
				"session.setApprovalMode": ({ sessionId, mode }) => {
					host.setApprovalMode(sessionId, mode);
					return null;
				},
				"session.leavePlanMode": ({ sessionId }) => {
					host.leavePlanMode(sessionId);
					return null;
				},
				"session.compact": ({ sessionId, instructions }) => {
					host.compact(sessionId, instructions);
					return null;
				},
				"session.cancelActivity": ({ sessionId }) => {
					host.cancelActivity(sessionId);
					return null;
				},
				"session.undoTurn": ({ sessionId, turnId }) => host.undoTurn(sessionId, turnId),
				"session.openTurnFile": async ({ sessionId, turnId, path }) => {
					// The path comes from the session's own record of the turn, never from the renderer.
					const error = await openPath(host.turnFile(sessionId, turnId, path));
					if (error) throw new Error(error);
					return null;
				},
				"session.openStepOutput": async ({ sessionId, stepId }) => {
					// The path is the one the SDK reported for the step, never one from the renderer.
					const error = await openPath(host.stepOutput(sessionId, stepId));
					if (error) throw new Error(error);
					return null;
				},
				"session.undoPreview": ({ sessionId, turnId }) => host.undoPreview(sessionId, turnId),
				"session.image": ({ sessionId, imageId }) => host.image(sessionId, imageId),
				"session.copyImage": async ({ sessionId, imageId }) => {
					const image = host.image(sessionId, imageId);
					if (!(await copyImage({ mimeType: image.mimeType, data: Buffer.from(image.data, "base64") }))) {
						throw new Error(t("image.copyUnsupported"));
					}
					return null;
				},
				"session.saveImage": async ({ sessionId, imageId }, window) => {
					const image = host.image(sessionId, imageId);
					const file = await dialogs.saveFile(window, `image.${imageExtension(image.mimeType)}`);
					if (file) await writeFile(file, Buffer.from(image.data, "base64"));
					return null;
				},
				"session.queue": ({ sessionId, action }) => host.takeQueue(sessionId, action),
				"session.forkPoints": ({ sessionId }) => directory.forkPoints(sessionId),
				"session.fork": ({ sessionId, entryId, position }) => directory.fork(sessionId, entryId, position),
				"session.commands": ({ sessionId }) => host.commands(sessionId),
				"session.branch": async ({ sessionId }) => {
					const { git: service, cwd } = sessionGit(sessionId);
					return service === git ? (await readWorkspaceGit(cwd)).branch : service.branch(cwd);
				},
				"session.stopCommand": ({ sessionId, commandId }) => {
					host.stopCommand(sessionId, commandId);
					return null;
				},
				"session.stopAgent": ({ sessionId, agentId }) => {
					host.stopAgent(sessionId, agentId);
					return null;
				},
				"session.addComment": ({ sessionId, comment }) => {
					host.addComment(sessionId, { kind: "diff", ...comment });
					return null;
				},
				"session.removeComment": ({ sessionId, commentId }) => {
					host.removeComment(sessionId, commentId);
					return null;
				},
				"session.sendComments": ({ sessionId }) => {
					host.sendComments(sessionId);
					return null;
				},
				"session.mention": ({ sessionId, text }) => {
					// Into the message box of each window that shows the session; a popped-out panel has none.
					const stream = host.stream(sessionId);
					const panels = new Set(panelWindows.values());
					for (const shown of BrowserWindow.getAllWindows()) {
						const id = shown.webContents.id;
						if (panels.has(shown) || !stream?.follows(id)) continue;
						commandStreams.get(id)?.publish({ kind: "mention", sessionId, text });
					}
					return null;
				},
				"session.tree": ({ sessionId }) => host.tree(sessionId),
				"session.setLabel": ({ sessionId, entryId, label }) => {
					host.setLabel(sessionId, entryId, label);
					return null;
				},
				"session.navigateTree": ({ sessionId, entryId, summary }) =>
					host.navigateTree(
						sessionId,
						entryId,
						summary.kind === "none" ? null : { instructions: summary.instructions },
					),
				"session.copyEntry": ({ sessionId, entryId }) => {
					copy(host.entryText(sessionId, entryId));
					return null;
				},
				"session.doubleEscape": ({ sessionId }) => host.doubleEscape(sessionId),
				"session.goal": ({ sessionId, command }) => {
					host.goal(sessionId, command);
					return null;
				},
				"session.dismissGoal": ({ sessionId }) => {
					host.dismissGoal(sessionId);
					return null;
				},
				"session.goalBudgets": ({ sessionId }) => host.goalBudgets(sessionId),
				"session.loop": ({ sessionId, prompt, schedule }) => {
					host.loop(sessionId, prompt, schedule);
					return null;
				},
				"session.loopCommand": ({ sessionId, command }) => {
					host.loopCommand(sessionId, command);
					return null;
				},
				"session.loops": ({ sessionId }) => host.loops(sessionId),
				"panel.open": ({ sessionId, pane }) => {
					host.openPane(sessionId, pane);
					return null;
				},
				"panel.select": ({ sessionId, tab }) => {
					host.selectTab(sessionId, tab);
					return null;
				},
				"panel.close": ({ sessionId, tab }) => {
					followPanel(sessionId, host.closeTab(sessionId, tab));
					return null;
				},
				"panel.toggle": ({ sessionId }) => {
					followPanel(sessionId, host.togglePanel(sessionId));
					return null;
				},
				"panel.seen": ({ sessionId, tab }) => {
					host.seeTab(sessionId, tab);
					return null;
				},
				"panel.popOut": ({ sessionId }) => {
					popOut(sessionId);
					return null;
				},
				"panel.setWidth": ({ width }) => {
					store.update((state) => ({
						...state,
						panel: { ...state.panel, widths: { ...state.panel?.widths, panel: width } },
					}));
					settingsStream.publish(desktopSettings());
					return null;
				},
				"side.send": async ({ sessionId, text }) => {
					await host.sideSend(sessionId, text);
					return null;
				},
				"side.clear": ({ sessionId }) => {
					host.sideClear(sessionId);
					return null;
				},
				"terminal.shells": ({ sessionId }) => host.terminalShells(sessionId),
				"terminal.open": ({ sessionId, shell }) => ({ tabId: host.openTerminal(sessionId, shell) }),
				"terminal.signInGh": ({ sessionId }) => {
					host.signInGh(sessionId);
					return null;
				},
				"terminal.write": ({ sessionId, tabId, data }) => {
					host.writeTerminal(sessionId, tabId, data);
					return null;
				},
				"terminal.resize": ({ sessionId, tabId, cols, rows }) => {
					host.resizeTerminal(sessionId, tabId, cols, rows);
					return null;
				},
				"terminal.clear": ({ sessionId, tabId }) => {
					host.clearTerminal(sessionId, tabId);
					return null;
				},
				"terminal.showCommand": ({ sessionId, source }) => {
					host.showCommand(sessionId, source);
					return null;
				},
				"browser.place": ({ sessionId, bounds }, window) => {
					// A pane that goes away after its session closed (or moved to another id) has no page to take off.
					if (bounds === null && !host.isOpen(sessionId)) return null;
					host.browser(sessionId).place(window, bounds);
					return null;
				},
				"browser.newTab": ({ sessionId }) => ({ tabId: host.newBrowserTab(sessionId) }),
				"browser.select": ({ sessionId, tabId }) => {
					host.browser(sessionId).select(tabId);
					return null;
				},
				"browser.navigate": async ({ sessionId, tabId, address }) => {
					await host.browser(sessionId).navigate(tabId, address);
					return null;
				},
				"browser.go": ({ sessionId, tabId, action }) => {
					host.browser(sessionId).go(tabId, action);
					return null;
				},
				"browser.openOutside": ({ sessionId, tabId }) => {
					host.browser(sessionId).openOutside(tabId);
					return null;
				},
				"browser.inspect": ({ sessionId, tabId }) => {
					host.browser(sessionId).inspect(tabId);
					return null;
				},
				"browser.setDock": ({ side, size }) => {
					store.update((state) => {
						const saved = state.panel?.devtools;
						const sizes = { width: saved?.width, height: saved?.height };
						if (size !== null) sizes[side === "right" ? "width" : "height"] = size;
						return { ...state, panel: { widths: {}, ...state.panel, devtools: { side, ...sizes } } };
					});
					settingsStream.publish(desktopSettings());
					return null;
				},
				"browser.takeOver": ({ sessionId, tabId }) => {
					host.browser(sessionId).takeOver(tabId);
					return null;
				},
				"browser.handBack": ({ sessionId, tabId }) => {
					host.browser(sessionId).handBack(tabId);
					return null;
				},
				"browser.servers": async ({ sessionId }) => {
					await host.browser(sessionId).readServers();
					return null;
				},
				"browser.startServer": async ({ sessionId, name }) => {
					await host.browser(sessionId).startServer(name);
					return null;
				},
				"browser.stopServer": ({ sessionId, name }) => {
					host.browser(sessionId).stopServer(name);
					return null;
				},
				"browser.openServer": async ({ sessionId, name }) => {
					await host.browser(sessionId).openServer(name);
					return null;
				},
				"browser.serverOutput": ({ sessionId, name }) => {
					host.browser(sessionId).serverOutput(name);
					return null;
				},
				"browser.data": () => browsingData(),
				"browser.clearData": async () => {
					await clearBrowsingData();
					return null;
				},
				"git.read": async ({ sessionId, scope }) => {
					const { git: service, cwd } = sessionGit(sessionId);
					const read = await service.read(cwd, scope, host.lastTurnFiles(sessionId));
					// Without a repository (or git) the pane lists what the session's turns changed.
					if ((read.kind === "not-repo" || read.kind === "no-git") && host.isOpen(sessionId)) {
						return { kind: "turns", files: host.turnChanges(sessionId, scope).map(changedFile) };
					}
					if (read.kind === "repo" && host.isOpen(sessionId) && !host.remote(sessionId)) {
						const files = host.turnChanges(sessionId, { kind: "last-turn" }).map(changedFile);
						const repo = { ...read.repo, counts: { ...read.repo.counts, lastTurn: files.length } };
						return scope.kind === "last-turn" ? { kind: "repo", repo, files, more: 0 } : { ...read, repo };
					}
					return read;
				},
				"git.stage": async ({ sessionId, path, hunk }) => {
					const { git: service, cwd } = sessionGit(sessionId);
					await service.stage(cwd, path, hunk);
					return null;
				},
				"git.unstage": async ({ sessionId, path, hunk }) => {
					const { git: service, cwd } = sessionGit(sessionId);
					await service.unstage(cwd, path, hunk);
					return null;
				},
				"git.revert": async ({ sessionId, scope, path, hunk }) => {
					const { git: service, cwd } = sessionGit(sessionId);
					await service.revert(cwd, scope, path, hunk);
					return null;
				},
				"git.stageAll": async ({ sessionId, scope }) => {
					const { git: service, cwd } = sessionGit(sessionId);
					await service.stageAll(cwd, scope, host.lastTurnFiles(sessionId));
					return null;
				},
				"git.unstageAll": async ({ sessionId }) => {
					const { git: service, cwd } = sessionGit(sessionId);
					await service.unstageAll(cwd);
					return null;
				},
				"git.revertAll": async ({ sessionId, scope }) => {
					const { git: service, cwd } = sessionGit(sessionId);
					await service.revertAll(cwd, scope, host.lastTurnFiles(sessionId));
					return null;
				},
				"git.commits": ({ sessionId }) => {
					const { git: service, cwd } = sessionGit(sessionId);
					return service.commits(cwd);
				},
				"git.draftMessage": async ({ sessionId, includeUnstaged }) => {
					const { git: service, cwd } = sessionGit(sessionId);
					return host.draftCommitMessage(sessionId, await service.changeForMessage(cwd, includeUnstaged));
				},
				"git.commit": ({ sessionId, message, includeUnstaged }) => {
					const { git: service, cwd } = sessionGit(sessionId);
					return service.commit(cwd, message, includeUnstaged);
				},
				"git.push": ({ sessionId }) => {
					const { git: service, cwd } = sessionGit(sessionId);
					return service.push(cwd);
				},
				// Pull requests go through gh on this machine; a remote session's branch has none here (v2).
				"git.pullRequest": async ({ sessionId }) => {
					if (sessionWorkspace(sessionId).remote) return null;
					const root = await git.repository(directory.cwd(sessionId));
					return root ? readPullRequest(tools, root) : null;
				},
				"git.createPullRequest": async ({ sessionId }) => {
					localOnly(sessionWorkspace(sessionId));
					const { root, head, base } = await git.pullRequestBranches(directory.cwd(sessionId));
					if (!head) return { kind: "failed", failure: { kind: "detached" } };
					return createPullRequest(tools, root, head, base);
				},
				"git.mergePullRequest": async ({ sessionId, number, method }) => {
					localOnly(sessionWorkspace(sessionId));
					const root = await git.repository(directory.cwd(sessionId));
					if (!root) return { kind: "failed", failure: { kind: "not-repo" } };
					return mergePullRequest(tools, root, number, method);
				},
				"git.setIdentity": async ({ sessionId, name, email }) => {
					const { git: service, cwd } = sessionGit(sessionId);
					await service.setIdentity(cwd, name, email);
					return null;
				},
				"git.addRemote": async ({ sessionId, name, url }) => {
					const { git: service, cwd } = sessionGit(sessionId);
					await service.addRemote(cwd, name, url);
					return null;
				},
				"git.init": async ({ sessionId }) => {
					const { git: service, cwd } = sessionGit(sessionId);
					await service.init(cwd);
					return null;
				},
				"files.list": ({ sessionId, path }) => host.files(sessionId).list(path),
				"files.read": ({ sessionId, path, head }) => host.files(sessionId).read(path, head),
				"files.search": ({ sessionId, query }) => host.files(sessionId).search(query),
				"files.write": ({ sessionId, path, text, base }) => host.files(sessionId).write(path, text, base),
				"files.open": ({ sessionId, path, lines }) => {
					const range = lines && {
						start: Math.min(lines.start, lines.end),
						end: Math.max(lines.start, lines.end),
					};
					host.openFile(sessionId, path, range);
					return null;
				},
				"files.openComparison": async ({ sessionId, path, source, fromFolder, edit }) => {
					const mode = edit ? "file" : "comparison";
					if (source.kind === "git") {
						const { git: service, cwd } = sessionGit(sessionId);
						const compared = fromFolder ? await service.comparisonRepoPath(cwd, path) : path;
						const current = await service.comparisonPath(cwd, compared);
						// A repo can be bigger than the session folder. Give those comparisons a tab, but never an editor.
						host.openComparison(
							sessionId,
							current ?? `../${compared}`,
							{
								path: compared,
								source,
								canOpenCurrent: current !== null,
							},
							mode,
						);
					} else {
						const turnId = source.kind === "turn" ? source.turnId : undefined;
						const change = host
							.turnChanges(sessionId, { kind: "uncommitted" }, turnId)
							.find((file) => file.path === path);
						if (!change) throw new Error(t("changes.historyUnavailable"));
						host.openComparison(
							sessionId,
							path,
							{ path, source, canOpenCurrent: insideFolder(path) && change.status !== "deleted" },
							mode,
						);
					}
					return null;
				},
				"files.comparisonMode": ({ sessionId, path, mode }) => {
					host.comparisonMode(sessionId, path, mode);
					return null;
				},
				"files.comparison": async ({ sessionId, path }) => {
					const { path: compared, source } = host.comparison(sessionId, path);
					if (source.kind === "git") {
						const { git: service, cwd } = sessionGit(sessionId);
						return service.comparison(cwd, source.scope, compared);
					}
					const turnId = source.kind === "turn" ? source.turnId : undefined;
					const change = host
						.turnChanges(sessionId, { kind: "uncommitted" }, turnId)
						.find((file) => file.path === compared);
					if (!change)
						return {
							file: {
								path: compared,
								status: "modified",
								staged: null,
								additions: 0,
								deletions: 0,
								binary: false,
							},
							diff: { kind: "unavailable" },
						};
					return { file: changedFile(change), diff: await turnDiff(change, host.sessionFile(sessionId)) };
				},
				"files.copyPath": ({ sessionId, path }) => {
					copy(host.files(sessionId).resolve(path).full);
					return null;
				},
				"files.reveal": ({ sessionId, path }) => {
					localOnly(sessionWorkspace(sessionId));
					reveal(host.files(sessionId).resolve(path).full);
					return null;
				},
				"files.editor": ({ sessionId }) => {
					const command = editorCommand(host.files(sessionId).folder);
					return { command, terminal: editorLaunch(command, "file", null).kind === "terminal" };
				},
				"files.openInEditor": async ({ sessionId, path, line, root }) => {
					localOnly(sessionWorkspace(sessionId));
					const folder = host.files(sessionId).folder;
					// Trust boundary: the Changes pane names paths from the repository's root, the Files pane from the folder.
					const repository = root === "repository" ? await git.repository(folder) : folder;
					if (!repository) throw new Error("This folder is not in a git repository.");
					const target = resolveInside(repository, path);
					const launch = editorLaunch(editorCommand(folder), target.full, line);
					if (launch.kind === "terminal") host.openEditorTab(sessionId, launch);
					else await openEditor(launch, folder);
					return null;
				},
				"files.openDefault": async ({ sessionId, path }) => {
					localOnly(sessionWorkspace(sessionId));
					// Only images and PDFs: the system's app for a source file may run it (Windows Script Host for .js).
					const target = host.files(sessionId).file(path);
					if (!opensInDefaultApp(target.full)) throw new Error(`${target.path} is not an image or a PDF.`);
					const error = await openPath(target.full);
					if (error) throw new Error(error);
					return null;
				},
				// A remote folder's files are listed by its machine, kept under its local stand-in.
				"files.complete": async ({ scope, query }) => {
					const workspace =
						scope.kind === "session"
							? sessionWorkspace(scope.sessionId)
							: requireWorkspace(store, scope.workspaceId);
					const folder = scope.kind === "session" ? directory.cwd(scope.sessionId) : workspace.folder;
					const remote = await remoteTarget(workspace);
					return files.complete(
						folder,
						query,
						COMPLETION_LIMIT,
						remote ? () => listRemoteFiles(remote.machine, remote.paths.remoteCwd) : undefined,
					);
				},
				"models.list": ({ sessionId }) => (sessionId ? host.models(sessionId) : models.models()),
				"models.refresh": async ({ sessionId }) => {
					if (sessionId) return host.refreshCatalogs(sessionId);
					const refreshed = await refreshCatalogs(models.runtime);
					await models.update();
					return refreshed;
				},
				"models.reload": async () => {
					await models.reload();
					return null;
				},
				"models.setDefault": async ({ model }) => {
					await settings.setDefaultModel(model);
					await settingsChanged();
					return null;
				},
				"models.setThinking": async ({ model, level, sessionId }) => {
					await settings.setModelThinking(model, level);
					await host.reloadSettings();
					if (sessionId) host.applyThinking(sessionId, model, level);
					await models.update();
					return null;
				},
				"models.clearThinking": async ({ model }) => {
					await settings.clearModelThinking(model);
					await settingsChanged();
					return null;
				},
				"settings.setDefaultThinking": async ({ level }) => {
					await settings.setDefaultThinking(level);
					await settingsChanged();
					return null;
				},
				"settings.setCacheWarming": async ({ mode }) => {
					await settings.setCacheWarming(mode);
					await host.reloadSettings();
					host.setCacheWarming(mode);
					await models.update();
					return null;
				},
				"settings.hideExtraUsageWarning": async () => {
					await settings.hideExtraUsageWarning();
					await settingsChanged();
					return null;
				},
				"settings.permissions": ({ folder }) => permissions.read(projectOf(folder)),
				"settings.setTranscriptDetail": ({ detail }) => {
					store.update((state) => ({ ...state, settings: { ...state.settings, transcriptDetail: detail } }));
					settingsStream.publish(desktopSettings());
					return null;
				},
				"settings.setApprovalMode": async ({ mode, folder }) => {
					if (folder !== null) {
						requireLocation(folder);
						if (!trust.trusted(folder))
							throw new Error(`${folder} is not trusted, so its project settings do not load.`);
					}
					await permissions.setApprovalMode(mode, folder);
					await host.reloadSettings();
					return null;
				},
				"settings.shared": ({ folder }) => cliSettings.read(projectOf(folder)),
				"settings.editors": ({ chosen }): EditorsView => ({
					candidates: findEditors(platform, process.env),
					chosen,
					resolved: editorCommand(null, chosen),
				}),
				"settings.setShared": async ({ change }) => {
					await cliSettings.change(change);
					await settingsChanged();
					if (change.key === "outputPad") settingsStream.publish(desktopSettings());
					return null;
				},
				"settings.setDesktop": ({ change }) => {
					store.update((state) => ({ ...state, settings: { ...state.settings, [change.kind]: change.value } }));
					if (change.kind === "language") {
						language = resolveLanguage(change.value, app.getPreferredSystemLanguages());
						Menu.setApplicationMenu(buildMenu(language, platform, menuActions));
						// The tray's menu and the default workspace's name are in the interface language.
						publish();
					}
					if (change.kind === "appearance") nativeTheme.themeSource = change.value;
					settingsStream.publish(desktopSettings());
					return null;
				},
				"settings.setDataFolder": ({ folder, copy }) => {
					if (folder === null) writeDataLocation(defaultDataFolder, null);
					else {
						// Trust boundary: the folder comes from the folder picker, which names folders that exist.
						if (!existsSync(folder)) throw new Error(`${folder} does not exist.`);
						// Copying from a folder into itself recurses: the new folder stays outside the current data.
						const within = (from: string) => {
							const rest = relative(folder, from);
							return rest === "" || (!rest.startsWith("..") && !isAbsolute(rest));
						};
						if (within(app.getPath("userData")) || within(agentDir)) {
							throw new Error("Choose a folder outside Diffra's own data folder.");
						}
						const desktop = app.getPath("userData");
						const layout = dataLayout(folder);
						const source = copy && layout.desktop !== desktop ? { agent: agentDir, desktop } : undefined;
						writeDataLocation(defaultDataFolder, source ? { folder, source } : { folder });
					}
					settingsStream.publish(desktopSettings());
					return null;
				},
				"settings.openFile": async ({ folder, file }) => {
					const path = await settingsFilePath(folder, file);
					const launch = editorLaunch(editorCommand(folder), path, null);
					if (launch.kind === "terminal") throw new Error(t("settings.terminalEditor", { editor: launch.name }));
					await openEditor(launch, folder ?? dirname(path));
					return null;
				},
				"settings.sites": () => workspaceSites(store, t("workspace.default")),
				"settings.removeSite": ({ workspaceId, site }) => {
					removeSite(store, workspaceId, site);
					return null;
				},
				"settings.instructions": ({ folder }) => {
					requireLocation(folder);
					return readInstructionFiles(folder, agentDir, trust.trusted(folder));
				},
				"settings.subagents": ({ folder }) => readSubagentFiles(agentDir, projectOf(folder)),
				"settings.worktrees": async ({ folder }) => {
					requireLocation(folder);
					const { root, worktrees } = await readWorktrees(folder);
					const sessions = directory.snapshot().sessions;
					return {
						root,
						worktrees: worktrees.map((worktree) => {
							const same = samePath(worktree.path);
							return { ...worktree, sessionId: sessions.find(({ cwd }) => same(cwd))?.id ?? null };
						}),
					};
				},
				"settings.removeWorktree": async ({ folder, path }) => {
					requireLocation(folder);
					const same = samePath(path);
					if (directory.snapshot().sessions.some((listed) => same(listed.cwd))) {
						throw new Error(`A session runs in ${path}; delete it or move it first.`);
					}
					await removeWorktree(folder, path);
					await directory.refresh();
					return null;
				},
				"extensions.read": ({ folder }) => extensions.read(projectOf(folder)),
				"extensions.plan": ({ source, scope, folder }) => extensions.plan(source, scope, projectOf(folder)),
				"extensions.install": ({ source, scope, folder }) => {
					extensions.install(source, scope, projectOf(folder));
					return null;
				},
				"extensions.update": ({ source, scope, folder }) => {
					extensions.update(source, scope, projectOf(folder));
					return null;
				},
				"extensions.remove": ({ source, scope, folder }) => {
					extensions.remove(source, scope, projectOf(folder));
					return null;
				},
				"extensions.dismissTask": () => {
					extensions.dismissTask();
					return null;
				},
				"extensions.checkUpdates": ({ folder }) => extensions.checkUpdates(projectOf(folder)),
				"extensions.toggle": async ({ change, scope, folder }) => {
					await extensions.toggle(change, scope, projectOf(folder));
					return null;
				},
				"extensions.choose": async ({ source, scope, folder, choices }) => {
					await extensions.choose(source, scope, choices, projectOf(folder));
					return null;
				},
				"extensions.reloadSessions": ({ folder }) => {
					if (folder !== null) requireLocation(folder);
					return host.reloadResources(folder);
				},
				"mcp.read": ({ folder, sessionId }) => mcpView(folder, sessionId),
				// After a change to an mcp.json the sessions that read it load their resources again, which connects the
				// servers as the file now says: a project's sessions for its file, every session for the user's.
				"mcp.save": async ({ folder, scope, name, spec }) => {
					saveMcpServer(mcpFile(scope, folder), name, spec);
					await host.reloadResources(scope === "project" ? folder : null);
					return null;
				},
				"mcp.remove": async ({ folder, scope, name }) => {
					removeMcpServer(mcpFile(scope, folder), name);
					await host.reloadResources(scope === "project" ? folder : null);
					return null;
				},
				// As the CLI's /mcp: "server" writes the file that defines the server (or the project's override of it),
				// "project" a project override of a global server.
				"mcp.setEnabled": async ({ folder, name, enabled, where }) => {
					const server = mcpServer(folder, name);
					const inProject = where === "project" || server.override !== null || server.scope === "project";
					if (where === "project") {
						if (server.scope !== "global") throw new Error(`${name} is the project's own server.`);
						patchMcpServer(mcpFile("project", folder), name, { enabled }, true);
					} else if (server.override) {
						patchMcpServer(mcpFile("project", folder), name, { enabled }, true);
					} else {
						patchMcpServer(server.file, name, { enabled }, false);
					}
					await host.reloadResources(inProject ? folder : null);
					return null;
				},
				"mcp.setExposure": async ({ folder, name, exposure }) => {
					const server = mcpServer(folder, name);
					if (server.override) patchMcpServer(mcpFile("project", folder), name, { exposure }, true);
					else patchMcpServer(server.file, name, { exposure }, false);
					await host.reloadResources(server.override !== null || server.scope === "project" ? folder : null);
					return null;
				},
				"mcp.log": ({ name }) => {
					const file = join(agentDir, "mcp.log");
					return { file, lines: readServerLog(file, name) };
				},
				"mcp.command": ({ sessionId, name, action }) => {
					host.mcpCommand(sessionId, action, name);
					return null;
				},
				"hooks.read": ({ folder }) => readHooks(agentDir, projectOf(folder)),
				"auth.signIn": ({ providerId, method }, window) => ({
					signInId: signIns.start(providerId, method, window.webContents),
				}),
				"auth.answer": ({ signInId, fieldId, value }) => {
					signIns.answer(signInId, fieldId, value);
					return null;
				},
				"auth.end": ({ signInId }) => {
					signIns.end(signInId);
					return null;
				},
				"auth.signOut": async ({ providerId }) => {
					await models.signOut(providerId);
					await host.syncModels([providerId]);
					await models.update();
					return null;
				},
				"providers.saveCustom": async ({ apiKey, ...entry }) => {
					await models.saveCustom(entry, apiKey);
					await host.syncModels();
					await models.update();
					return null;
				},
				"providers.removeCustom": async ({ id }) => {
					await models.removeCustom(id);
					await host.syncModels();
					await models.update();
					return null;
				},
				"providers.saveCustomModel": async ({ providerId, originalId, model }) => {
					await models.saveCustomModel(providerId, originalId, model);
					await host.syncModels();
					await models.update();
					return null;
				},
				"providers.removeCustomModel": async ({ providerId, modelId }) => {
					await models.removeCustomModel(providerId, modelId);
					await host.syncModels();
					await models.update();
					return null;
				},
				"providers.fetchModels": ({ id, api, baseUrl, apiKey }) => models.fetchModels(id, api, baseUrl, apiKey),
				"search.query": ({ text, workspaceId }) => directory.search(text, workspaceId),
				"file.reveal": ({ workspaceId, path }) => {
					const workspace = requireWorkspace(store, workspaceId);
					localOnly(workspace);
					// Trust boundary: the path comes from the renderer; it must stay inside the workspace folder.
					reveal(resolveInside(workspace.folder, path).full);
					return null;
				},
				"todos.add": ({ content, patch }) => {
					const { content: _content, done: _done, ...fields } = patch;
					return { todoId: todos.add({ content, ...fields }).id };
				},
				"todos.update": ({ todoId, patch }) => {
					todos.update(todoId, patch);
					return null;
				},
				"todos.remove": ({ todoId }) => {
					todos.remove(todoId);
					return null;
				},
				"todos.retryTitle": ({ todoId }) => {
					todos.retryTitle(todoId);
					return null;
				},
				"todos.prompt": ({ todoId }) => {
					const todo = requireTodo(todoId);
					return todoMessage(todo, { project: todoProject(todo) });
				},
				"todos.optimize": ({ todoId, content }) => {
					const todo = requireTodo(todoId);
					const context = { title: titleText(todo.title), project: todoProject(todo) };
					return draftTodoPrompt(
						models.runtime,
						requireModel("fast"),
						content,
						context,
						AbortSignal.timeout(90_000),
					);
				},
				"servers.refresh": () => servers.refresh(),
				"servers.importable": () => servers.importable(),
				"servers.add": ({ name, spec }) => ({ serverId: servers.add(name, spec) }),
				"servers.import": ({ aliases }) => {
					servers.importAliases(aliases);
					return null;
				},
				"servers.update": ({ serverId, name, spec }) => {
					servers.update(serverId, name, spec);
					return null;
				},
				"servers.remove": ({ serverId }) => {
					servers.remove(serverId);
					return null;
				},
				"servers.test": ({ serverId }) => servers.test(serverId),
				"servers.connect": async ({ serverId }) => {
					await servers.connect(serverId);
					return null;
				},
				"servers.disconnect": ({ serverId }) => {
					servers.disconnect(serverId);
					return null;
				},
				"servers.listDir": ({ serverId, path }) => servers.listDir(serverId, path),
				"servers.openConfig": async ({ create }) => {
					const file = servers.configFile;
					if (!existsSync(file)) {
						if (!create) return { kind: "missing", file };
						// As ssh-keygen makes it: the folder private to the user, the file readable by the user only.
						await mkdir(dirname(file), { recursive: true, mode: 0o700 });
						await writeFile(file, "", { mode: 0o600, flag: "wx" });
					}
					// The external editor when it is a GUI one; a terminal editor (nano, the default on macOS) needs a
					// session's terminal, which Settings has none of, so the system's app for the file opens it then.
					const launch = editorLaunch(editorCommand(null), file, null);
					if (launch.kind === "gui") {
						await openEditor(launch, dirname(file));
					} else {
						const error = await openPath(file);
						if (error) throw new Error(error);
					}
					return { kind: "opened" };
				},
				"servers.answer": ({ promptId, answer }) => {
					servers.answer(promptId, answer);
					return null;
				},
				"servers.pickKey": async (_params, window) =>
					(await dialogs.pickKeyFile(window, join(homedir(), ".ssh"))) ?? null,
			});
			ipcMain.handle(CHANNEL_REQUEST, (event, message: unknown) => {
				const window = senderWindow(event);
				if (!window) return { kind: "error", code: "bad_request", message: "Requests come only from app windows." };
				return dispatch(message, window);
			});
			// Trust boundary: the stream name and key come from a renderer process.
			const findStream = (stream: unknown, key: unknown, contentsId: number) => {
				if (stream === "window") return windowStreams.get(contentsId);
				if (stream === "commands") return commandStreams.get(contentsId);
				if (stream === "workspaces") return workspacesStream;
				if (stream === "models") return models.stream;
				if (stream === "settings") return settingsStream;
				if (stream === "packages") return extensions.stream;
				if (stream === "update") return updateStream;
				if (stream === "servers") return serversStream;
				if (stream === "todos") return todosStream;
				if (stream === "session" && typeof key === "string") return host.stream(key);
				if (stream === "signIn" && typeof key === "string") return signIns.stream(key);
				if (stream === "side" && typeof key === "string") return host.sideStream(key);
				const item = itemOf(key);
				if (stream === "subagent" && item) return host.subagentStream(item.sessionId, item.id);
				if (stream === "output" && item) return host.outputStream(item.sessionId, item.id);
				if (stream === "terminal" && item) return host.terminalStream(item.sessionId, item.id);
				if (stream === "files" && typeof key === "string") return host.filesStream(key);
				return undefined;
			};
			ipcMain.handle(CHANNEL_SUBSCRIBE, (event, stream: unknown, key: unknown) => {
				const found = senderWindow(event) && findStream(stream, key, event.sender.id);
				if (!found) throw new Error(`Unknown stream: ${String(stream)} ${String(key)}`);
				if (stream === "session" && typeof key === "string") directory.markRead(key);
				return found.subscribe(event.sender);
			});
			ipcMain.on(CHANNEL_UNSUBSCRIBE, (event, stream: unknown, key: unknown) => {
				findStream(stream, key, event.sender.id)?.unsubscribe(event.sender.id);
			});

			app.on("browser-window-focus", () => directory.refreshIfOlder(REFRESH_ON_FOCUS_MS));
			openMainWindow();
			refreshTray();
			updater.startAutomatic(() => store.state.settings.autoUpdate !== false, UPDATE_INTERVAL_MS);
			directory.refresh().catch((error: unknown) => console.error("Failed to list the sessions", error));
			app.on("activate", () => {
				if (BrowserWindow.getAllWindows().length === 0) openMainWindow();
			});
		})
		.catch((error: unknown) => {
			console.error("Diffra failed to start", error);
			app.exit(1);
		});
}

// Sessions write their files and credentials as they go; quitting waits until every runtime has stopped. `cleanup`
// removes what must not outlive the app, such as the tray icon.
function stopSessionsBeforeQuit(host: SessionHost, cleanup: () => void): void {
	let stopped = false;
	let cleaned = false;
	app.on("will-quit", (event) => {
		if (stopped) return;
		if (!cleaned) {
			cleaned = true;
			cleanup();
		}
		event.preventDefault();
		host
			.dispose()
			.catch((error: unknown) => console.error("Failed to stop the sessions", error))
			.finally(() => {
				stopped = true;
				// Electron ignores app.quit() until every will-quit handler has returned, and with no sessions
				// dispose() settles before that: quit on the next turn of the event loop.
				setImmediate(() => app.quit());
			});
	});
}

const systemLoginItem: LoginItem = {
	get: () => app.getLoginItemSettings().openAtLogin,
	set: (open) => app.setLoginItemSettings({ openAtLogin: open }),
};

// The clipboard gets a PNG of what Electron can decode: PNG and JPEG everywhere, more on macOS.
async function systemCopyImage(image: { mimeType: string; data: Buffer }): Promise<boolean> {
	const native = nativeImage.createFromBuffer(image.data);
	if (native.isEmpty()) return false;
	const png = new Blob([new Uint8Array(native.toPNG())], { type: "image/png" });
	await clipboard.write([new ClipboardItem({ "image/png": png })]);
	return true;
}

// The file extension a saved image gets by its type.
function imageExtension(mimeType: string): string {
	const extensions: Record<string, string> = {
		"image/png": "png",
		"image/jpeg": "jpg",
		"image/gif": "gif",
		"image/webp": "webp",
		"image/svg+xml": "svg",
	};
	return extensions[mimeType] ?? "png";
}

const systemDialogs: AppDialogs = {
	async pickFolder(window) {
		const result = await dialog.showOpenDialog(window, { properties: ["openDirectory", "createDirectory"] });
		return result.canceled ? undefined : result.filePaths[0];
	},
	async saveFile(window, defaultName) {
		const result = await dialog.showSaveDialog(window, { defaultPath: defaultName });
		return result.canceled ? undefined : result.filePath;
	},
	async openSessionFile(window) {
		const result = await dialog.showOpenDialog(window, {
			properties: ["openFile"],
			filters: [{ name: "Session", extensions: ["jsonl"] }],
		});
		return result.canceled ? undefined : result.filePaths[0];
	},
	async pickKeyFile(window, folder) {
		// Hidden files too: the key files sit in `.ssh`, which the dialog would otherwise hide on macOS.
		const result = await dialog.showOpenDialog(window, {
			defaultPath: folder,
			properties: ["openFile", "showHiddenFiles"],
		});
		return result.canceled ? undefined : result.filePaths[0];
	},
};

// Trust boundary: the key of a stream about one thing in a session (`itemKey`) comes from a renderer process.
function itemOf(key: unknown): { sessionId: string; id: string } | undefined {
	if (typeof key !== "string") return undefined;
	let parsed: unknown;
	try {
		parsed = JSON.parse(key);
	} catch {
		return undefined;
	}
	if (!Array.isArray(parsed) || parsed.length !== 2) return undefined;
	const [sessionId, id]: unknown[] = parsed;
	return typeof sessionId === "string" && typeof id === "string" ? { sessionId, id } : undefined;
}

// A title as a file name: characters Windows and macOS refuse become dashes.
function fileName(title: string): string {
	return basename(title.replace(/[\\/:*?"<>|\n\r\t]+/g, "-")).slice(0, 80) || "session";
}

// Trust boundary: only the main frame of our own windows, showing our own page, may call main.
function senderWindow(event: IpcMainInvokeEvent | IpcMainEvent): BrowserWindow | null {
	const frame = event.senderFrame;
	if (!frame || frame !== event.sender.mainFrame || !frame.url.startsWith(appUrlPrefix)) return null;
	return BrowserWindow.fromWebContents(event.sender);
}
