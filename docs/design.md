# Diffra Desktop: Design

Status: draft for review, 2026-11-22. Screens are specified by the design canvas (https://claude.ai/artifact/1UbzKzbE6DKKvJqdcSGkC4, private); this document says how the app is built. Section 12 maps every canvas board to the code that implements it. Section 13 lists the decisions still open.

## 1. Scope

Diffra Desktop runs Diffra sessions on Windows and macOS with a desktop interface. Everything on the canvas ships in the first release:

- Workspaces (folder, name, icon, color) and their sessions in the sidebar; search (Ctrl K); pin, archive, mark unread; open a session in a new window.
- Transcript with timeline groups, three detail levels (a setting, default Normal), an end-of-turn edited-files card with "Undo this turn", message actions (copy, fork from here, hooks that ran).
- Composer: ＋ menu, three approval tiers plus plan mode, model and thinking, attachments and dropped images, `/` and `@` completion, steer and queue while running.
- Decision area at the composer: approvals docked above it; structured questions and plan approval replace it.
- Right panel: Monitor, Changes, Terminal, Browser, Files, Plan, Side task; opened with ＋, one visible at a time, poppable into its own window; Diffra can open panes itself.
- Sign-in for every provider, custom providers, per-model thinking defaults.
- Settings: general (language, tray, start at login, notifications, transcript detail, web search), appearance, permissions and sandbox, project trust, subagents, memory, worktrees and LSP, instruction files, extensions (packages, skills, prompt templates, MCP), hooks.
- Session tree and branch summaries, goals, loops, export and import.
- Tray, system notifications, onboarding, report a problem, about and auto-update.

Not built: Linux packages, split view, `!` shell commands in the composer, automatic task review, editing files in the Files pane, model cycle list, llama.cpp page, session sharing, keybinding editor, per-event notification settings.

## 2. Stack

| Part | Choice | Why |
|---|---|---|
| Shell | Electron 45 | The agent is a Node library; the main process runs it in-process. |
| Build | electron-vite 6 on Vite 8 | One config for main, preload and renderer; hot reload for the renderer and restart for main. |
| UI | React 19, TypeScript 7 | React 19 matches diffra-cli's Chord; TypeScript matches diffra-cli. |
| Schemas | TypeBox (`typebox`), same version as diffra-cli | Validates IPC payloads in main; diffra-cli already defines its settings with it. |
| Lint and format | Biome 2.3 | Same as diffra-cli. |
| Tests | Vitest 5 (unit), Playwright 1.65 `_electron` (end to end) | See section 10. |
| Packaging | electron-builder 26, electron-updater 6 | Builds NSIS on Windows and dmg on macOS locally, notarizes, publishes to GitHub Releases. |
| Agent | `@diffra-ai/cli`, exact version | The SDK: `createAgentSessionRuntime`, `SessionManager`, `SettingsManager`, `ModelRuntime` (models, credentials, sign-in). |

Libraries proposed per slice, each approved when its slice starts: `node-pty`, `@xterm/xterm` and `@xterm/addon-fit` (S8), `react-markdown` and `remark-gfm` (S1), `shiki` (S5, S10), `lucide-react` (S0). Added so far: `lucide-react` (S0), `react-markdown` and `remark-gfm` (S1), `shiki` 4.6.0 (S5), `node-pty` 1.1.0 (its N-API prebuilds load in Electron without a rebuild), `@xterm/xterm` 6.0.0 and `@xterm/addon-fit` 0.11.0 (S8; xterm.js also reads the shells' screens in main, without a display). `@diffra-ai/ai`, at the same version as the CLI, supplies the faux model to the tests.

## 3. Processes

```
main process
  WindowManager      app windows, session windows, pane pop-outs, tray
  SessionHost        one AgentSessionRuntime per open session; extension UI bridge
  ModelCatalog       the app's own model runtime: providers, models, sign-in, custom providers
  WorkspaceStore     workspaces, session flags, window and panel state (desktop store)
  GitService         git and gh for Changes, commit, push, PR
  TerminalService    a session's terminal tabs: shells in pseudoterminals, background commands' output (S8)
  BrowserService     WebContentsView tabs in their own partition (S9)
  FileService        a session's folder for the Files pane: tree, reads, search, watcher (S10)
  Updater            electron-updater against the release feed (S13)
  ProblemReports     Report a problem: the report the user reads, saved or sent (S13)
preload              typed bridge: request(), subscribe(); nothing else
renderer             React app, one per window
```

Sessions live in the main process, not in windows. Closing a window does not stop its sessions; with "keep running in the tray" they keep running with no window open. Quitting stops every session after asking when any is running.

On macOS an app started from the Finder or the Dock gets a short PATH (`/usr/bin:/bin:/usr/sbin:/sbin`), so Homebrew's git, gh and node look missing to the Changes pane, sessions' commands and the tool check. At start main asks the login shell once for its PATH (`$SHELL -ilc`, the PATH printed between marks, 3 s at most) and puts its folders in front of the inherited ones before anything spawns a program; when the shell fails or takes longer, the inherited PATH stays (`shell-path.ts`).

The SDK runs in-process instead of through `diffra --mode rpc` because RPC has no commands for sign-in, settings, project trust or MCP, and the desktop needs `SessionManager`, `SettingsManager` and `ModelRuntime` directly.

## 4. IPC

Two shapes cross the preload bridge.

- Request: `request(name, payload)` returns `{ kind: "ok", value } | { kind: "error", code, message }`. Main validates `payload` against the request's TypeBox schema before doing anything. Names are grouped: `app.*` (since S13 also the tray menu for its preview and start at login), `onboarding.*` (the first-run setup's folders, the tool check, and its end), `about.*` (Settings › About & updates and its folders to open), `update.*` (check now, and install after the quit question), `report.*` (Report a problem: what it offers, the model's summary, building the report the user reads, saving it as a zip and sending it), `workspace.*`, `session.*`, `panel.*` (open, close, toggle, seen, pop out, width), `side.*` (the side task), `models.*`, `providers.*`, `settings.*` (the settings pages: the CLI's settings in the user's and a project's file and their changes through the SDK's setters, the desktop's own settings, the approval mode per scope, the browser's always-allowed sites, a folder's instruction files, subagent definition files and worktrees, and Open in editor for a file a page names), `extensions.*` (Settings › Extensions: a scope's packages, built-in extensions, skills, prompt templates and the open sessions' issues; where a source would land, install, update and remove followed on the `packages` stream, the updates the registry and remotes have, a resource's switch, a package's chosen resources, and reloading the open sessions' resources), `mcp.*` (the MCP servers of the user's and a trusted project's mcp.json with what a session shows of them; add or change, remove, enable or disable here or in the project, the exposure, a server's lines of mcp.log, and `/mcp login`, `logout` or `reconnect` run in a session), `hooks.*` (the hooks of both settings files), `trust.*` (the trust dialog's question and answer; for Settings › Project trust a folder's state, the saved decisions and the default), `auth.*`, `git.*`, `terminal.*` (shells, open, the gh sign-in tab, write, resize, select, close, clear, a background command's tab), `browser.*` (place the shown page over the pane, a new tab, select, close, navigate, back, forward and reload, open outside, take over and hand back, the dev servers of launch.json, browsing data and clear), `files.*` (`@` completion; for the Files pane a folder's entries with git's status, a file to view, name search, open a file at its lines, dismiss the file Diffra pointed to, copy a path, reveal, the external editor and Open in editor, and an image's or a PDF's default app).
- Stream: `subscribe(stream, key)` delivers one stream instance's events in order, each with a sequence number: `window` (per window), `commands` (per window: what the menu and its shortcuts ask for, and a clicked notification's session), `workspaces` (workspaces and every listed session), `models` (providers, available models, model defaults and custom providers), `settings` (the desktop's own settings windows follow: the interface language, the transcript detail level, the pane widths, the accent, fonts and density, and how the message box sends), `session` (keyed by the SDK session id), `signIn` (one sign-in, keyed by its id: its current step; prompts are answered with `auth.answer`), `subagent` (one subagent's task, tool calls and answer), `output` (the end of one background command's output), `side` (a session's side task), `terminal` (one shell tab's output: the end main keeps, then what it writes, or Clear), `browserLog` (one browser tab's console messages and network requests since its page loaded), `packages` (the package install, update or removal that runs or ran last, app-wide), `files` (a session's folder and whether main watches it, then the files that changed on disk; main watches the folder only while a window follows the stream) and `update` (where the app's own update stands, app-wide; S13). The `commands` stream's settings command names a page (the menu's Settings, Help › About Diffra and Help › Report a problem go to the main window); a main window opened for one starts at `#settings=<page>`. A new subscriber first gets a snapshot (for a session: transcript items, run state, queued messages, model, open decision requests, the approval mode, its panel, extension statuses and widgets, background commands, context use and cost, the Changes pane's review comments, the Terminal pane's tabs, the Browser pane's tabs and dev servers, and the file the Files pane shows), then live events from the snapshot's sequence number on.

Session requests mirror the SDK: `prompt` (steers when a run goes on; text and images), `followUp`, `abort`, `setModel`, `setThinkingLevel`, `setApprovalMode`, `leavePlanMode`, `compact`, `cancelActivity` (a compaction, a branch summary or a retry), `undoTurn`, `openTurnFile`, `forkPoints`, `fork` (before a user message or at a reply, into a new session), `commands` (for `/` completion), `navigateTree` (with or without a branch summary, after stopping a run that goes on), `export`, `import`, `rename`, `answerDecision`, `explainDecision`, `openPlanFile` (by the plan's id), `branch`, `stopCommand` (a background command), `stopAgent` (a subagent in the background), `addComment`, `removeComment` and `sendComments` (review comments), `mention` (text into the message box of the windows that show the session, for the Files pane's Mention from a popped-out panel; main sends it on their `commands` streams), `tree` (the session file's entries with their labels, the entry the session is at, the CLI's starting filter and whether to ask about branch summaries), `setLabel`, `copyEntry` (an entry's whole text to the clipboard), `doubleEscape` (the CLI's `doubleEscapeAction`), `goal` (a `/goal` command), `dismissGoal`, `goalBudgets`, `loop` (a `/loop` command from New loop), `loopCommand` (`/loop list` or `clear`) and `loops`; `files.complete` lists files and folders for `@`. The `git.*` requests work on the repository of a session's folder: `read` (a scope's files and where the repository stands), `diff` (one file), `stage`, `unstage` and `revert` (a file or a hunk by its id), `stageAll`, `unstageAll`, `revertAll`, `commits`, `draftMessage`, `commit`, `push`, `pullRequest`, `createPullRequest`, `mergePullRequest`, `setIdentity`, `addRemote` and `init`; a commit, push or pull request resolves to what it did or a tagged failure the pane explains.

Session events are desktop transcript events that main maps from the SDK's `AgentSessionEvent`s: items added and changed (steps, thoughts, subagents, cards, the files a turn edited, summaries, system lines), text and thinking deltas, run state, what the session does besides runs (compacting, waiting to retry), queue, a reset after the SDK reloaded the session, and `moved` when the runtime switched to another session, which windows then follow. Assistant text streams as deltas, never the whole message per token. Main and renderer apply them with one shared reducer, so main's snapshot is what a window builds from the events. Host events: `decision_open`, `decision_closed` and `approval` (the mode, the mode plan mode returns to, and whether Full access is allowed) since S4; `panel` (the session's panel), `status` and `widget` (what extensions show, as plain text), `command` (a background command started or ended) and `usage` (context use and cost) since S6; `comments` (the review comments) since S7; `terminals` (the Terminal pane's tabs, the one shown and the dots) since S8; `browser` (the Browser pane's tabs with who drives each, the one shown, and the dev servers) since S9; `files` (the file the Files pane shows with the lines it marks, and a file Diffra pointed to while the user read another) since S10; `goal` (the goal bar's state: none, or active, checking, paused, blocked, out of budget or complete, with the status line's meters and the objective this app run set) and `loops` (whether the session runs loops, how long recurring ones live, and whether one was scheduled) since S12.

One session can show in two windows. Both get the same stream; a decision answered in one window closes in the other.

## 5. Extension UI bridge and the decision area

SessionHost implements the SDK's `ExtensionUIContext` and binds it with `session.bindExtensions({ uiContext, mode, ... })` after every runtime replacement.

| `ctx.ui` call | Desktop |
|---|---|
| `select`, `confirm`, `input`, `editor` | A decision request; shown in the decision area; `timeout` shows a countdown. |
| `notify` | Toast in the window; system notification when the window is not focused. |
| `setStatus`, `setWidget` (string lines) | Monitor pane rows, without the terminal colors. The goal extension's status is Monitor's Goal and the goal bar's state (S12: its documented labels and meters; C20); the approval mode's status and the agents widget are left out, as the composer and Monitor's Subagents show them. |
| `setTitle`, `setEditorText`, `pasteToEditor` | Session title, composer text. |
| `custom`, component widgets, `setEditorComponent`, `onTerminalInput`, header, footer | Not supported, as in RPC mode; each call is kept with the session and Settings › Extensions lists it under Issues (by the call, and a component widget by its key: the SDK does not say which extension calls, C43). |

Decision requests queue one at a time per session: every open request is in the session snapshot, oldest first, and the decision area shows the first ("1 of 2" when more wait). While one is open the session row shows a yellow dot (`waiting`, or `question` for the agent's questions), and a system notification fires when no focused window follows the session; clicking it brings a window up at the session. Esc answers No: deny, dismiss, keep planning. Main checks each answer against its request before the SDK sees it. The structured requests come from the SDK (`approve`, `askQuestions`, `approvePlan`); `select`, `confirm`, `input` and `editor` dock the same way, with a countdown when they time out. One request is the desktop's own: the site approval of the browser tools (§8).

Approval tiers in the composer map to the core's approval modes:

| Desktop | Core mode |
|---|---|
| Ask | `default` |
| Auto-approve | `auto` |
| Full access | `yolo` (trusted projects only) |
| Plan (separate switch) | `plan` |

`auto-edit` is not offered. A session the CLI left in `auto-edit` shows as Ask with "edits allowed this session". Full access needs a trusted project; the default for new sessions stays the CLI's (Full access) unless the user sets one in Settings › Permissions & sandbox, which writes the user settings the CLI shares, or a trusted project's. ＋ › Plan and Shift Tab switch plan mode on and off; approving a plan picks the mode it runs in. The plan approval's model control switches the session's model, so the answer leaves the model to the session.

The core prerequisites C1 to C5 that the decision area needed (a `desktop` extension mode, structured approvals, the question tool, Explain, structured plan approval) are released in 0.2.0. Still missing (`docs/slices.md`, C13 to C16): setters for the sandbox and Auto-approve settings, per-project "always allow" rules, checking an open approval again when the mode changes, and the hook's name and the sandbox's denial for approvals.

## 6. Data

| Data | Owner | Where |
|---|---|---|
| Sessions (JSONL, entry tree) | core `SessionManager` | `~/.diffra/agent/sessions`, shared with the CLI |
| Settings | core `SettingsManager` | `~/.diffra/agent/settings.json` and project `.diffra/settings.json`, shared with the CLI |
| Credentials | core (`ModelRuntime` over the CLI's auth.json) | as the CLI stores them, so sign-ins are shared |
| Custom providers | core | `~/.diffra/agent/models.json`; their keys in auth.json, as the CLI stores keys |
| Model defaults (default model, thinking, thinking per model, cache warming) | core `SettingsManager` | the user's `settings.json` |
| Per-turn file snapshots | core (C6, 0.2.0) | records on the session branch, file contents in `<session>.snapshots/` next to the session file |
| The CLI's other settings the settings pages show | core `SettingsManager` | the user's `settings.json` and the project's `.diffra/settings.json`; the pages write only through the SDK's setters (the user's scope, and a trusted project's approval mode) and show the rest read-only (C32 to C34, C37 to C39) |
| Project trust decisions | core `ProjectTrustStore` | `~/.diffra/agent/trust.json`, shared with the CLI; Settings lists it by reading the file (C36) and changes it through the store |
| Workspaces, session flags (pinned, archived, unread, workspace), window and panel layout, desktop-only settings (language, closing the last window, notifications, transcript detail, light or dark, accent, fonts, what the send key does while a run goes on, the Enter key, automatic update checks), whether the first-run setup was finished or skipped (`onboarded`), the sites each workspace lets the browser tools open without asking | desktop store | `desktop-state.json` in the app's data folder |
| Start at login | the system's login item | `app.setLoginItemSettings` (the Run key on Windows, SMAppService on macOS); read back from the system, not kept in the store; unpackaged builds cannot set it |
| Crash records the CLI wrote | core (CLI) | `<agent dir>/crashes.json`; Report a problem attaches them and clears the file after a report carried them, as `/bug` does (C46) |
| Browser profile (cookies, site data, cache) | BrowserService | the `persist:browser` session partition in the app's data folder |
| Dev servers | the project | `.diffra/launch.json` in the session's folder, read only |
| Packages and resource switches | core `DefaultPackageManager`, `SettingsManager` | `packages`, `extensions`, `skills`, `prompts` in the user's or a trusted project's `settings.json` (written by the SDK's package manager and setters, as `diffra install` and `diffra config` write them); npm packages in `<agent dir>/npm` or `.diffra/npm`, git checkouts in `<agent dir>/git` or `.diffra/git`, local packages where they are |
| MCP servers | core MCP extension | `<agent dir>/mcp.json` and a trusted project's `.diffra/mcp.json`; the SDK holds no lock on them and exports neither its loader nor its writers (C40), so Settings edits them as its helpers do (the one entry, the rest and the indentation kept), as S3 edits models.json; OAuth tokens in `mcp-auth.json` (never read by the desktop); server log lines in `mcp.log`, read |
| Hooks | core hooks extension | `hooks` and `disableAllHooks` in both `settings.json` files, read only (no setter: C41) |

The desktop store is one versioned JSON file, written to a temp file and renamed into place. A newer version than the app understands is left untouched and the app says so.

An earlier Diffra desktop app kept its data in `%APPDATA%\Diffra`. This app uses its own app ID and data folder (section 13) so it never reads what that app may have left.

## 7. Windows, menus, tray, notifications

- Window bar: on Windows a frameless window with our own bar (sidebar toggle, back, forward, File, Edit, View, Help, window controls); on macOS `titleBarStyle: "hiddenInset"` with the traffic lights and the menus in the system menu bar.
- Session windows: "Open in new window" opens a window showing one session; the main window keeps the sidebar. The panel can pop out into its own window and returns when that window closes.
- Tray (menu bar extra on macOS; `tray.ts`): what is waiting (each session opens at its approval or question), how many sessions run, New session, Open Diffra, Pause goals (`/goal pause` in each session whose goal works) with "Loops keep running: they can't be paused yet" while a loop is scheduled (C44), and Quit with the sessions it stops. The menu is the shared `trayEntries` model, built again only when it changes; Settings › General previews it. The icon is drawn in code (`logo-png.ts`): the logo's gradient on Windows, a template image on macOS. A click on the icon opens Diffra on Windows; on macOS it shows the menu. The tray goes away when the app quits.
- Closing the last window keeps the app in the tray unless the setting says Quit (on both platforms); goals and loops live in their sessions in main, so they keep running there. A second start of the app (single-instance lock) brings the main window up, opening one when none is open.
- Quitting (the tray, the menu, Cmd Q, the last window with Quit, Restart to update) asks first while a run, a goal at work (active or checking) or a scheduled loop goes on, naming them and saying that loops do not come back (`quitting.ts`, the system's message box); Cancel keeps the app running and opens a window when none is open.
- Notifications: approvals, questions, finished and failed runs, and a goal that completes or stops on its own, only when no focused window shows the session; a run the user stopped is no news, and a goal's runs say nothing while it works. Clicking opens the session at the request. The General switch turns them all off.
- Start at login: `app.setLoginItemSettings({ openAtLogin })` on both platforms, read back with `getLoginItemSettings`; the app starts as usual (with its window). Only the installed app sets it: in an unpackaged build the switch is disabled.
- First-run setup (`onboarding/Onboarding`, `onboarding.ts`): seven steps in the settings frame's place: language, sign-in (the provider list, then the sign-in dialog), the default model (`ModelTable`), a workspace (the workspaces and the folders the CLI's latest sessions ran in, or one the user picks; icon and color from its name), its trust question (the trust dialog's options; nothing to ask when nothing needs trust), light or dark and the CLI's anonymous usage data switch (written through the SDK's setter, so settings.json exists and the CLI's own first-run setup does not ask again), and the tool check. It shows at start while the agent folder has no settings.json (as the CLI's first-run setup decides) or no provider has credentials, until it is finished or skipped once; a CLI user with both never sees it. Steps already set up are marked done and Continue skips them. It never asks for the approval mode (decision 2).

## 8. Right panel

The panel shows the open panes as tabs, one at a time, with ＋ to open more and ⧉ to pop the panel out. Main keeps each session's panel (its panes, the one shown, the dots, whether it shows and whether it is popped out) and sends it in the session stream, so every window that shows the session and a popped-out panel stay in step; a pane's width is kept per pane kind in the desktop store. Diffra opens panes through a desktop tool (`show_pane`): Monitor and Plan since S6, Changes (after it edits files) since S7, Terminal since S8 (and `terminal_run` shows it for a command it runs there), Browser since S9 (and `browser_open` shows it for a page it opened), Files at a file and its lines since S10 (while the user reads another file there, Diffra's is offered above the viewer instead of replacing it). The tab gets a dot until the user looks (the pane shows in a focused window, or the user opens it); the pane shows only when the panel shows none, so it never replaces the pane the user reads, and it never takes focus from another session or window.

| Pane | Source | Agent-facing tools |
|---|---|---|
| Monitor | session events, the goal (its status line and the objective this app run set), loops (`/loop` and what this app run saw scheduled: C44), agents extension state, context and cost | none |
| Changes | GitService (`git-service.ts`, git through the app's tool runner): last turn (the uncommitted diffs of the files the latest turn changed, C26), uncommitted, unstaged, staged, branch vs the default branch, one commit; stage, unstage and revert a file or a hunk (named by its content; every action re-reads the diff and applies git's own hunk); review comments on lines, kept per session in main and sent as one user message; commit (message drafted by the fast model when left empty), push, PR, its checks and merge via `gh` (`github.ts`); the error states as notes with what to do | none (`show_pane` opens it) |
| Terminal | TerminalService (`terminal-service.ts`, one per session; `node-pty` pseudoterminals, ConPTY on Windows): tabs in the session's folder with the session's shell (Git Bash as the bash tool finds it, or PowerShell, on Windows; the login shell on macOS; `terminal-shells.ts`), the end of each shell's output kept for windows that open it later, each screen parsed in main by xterm.js without a display (`terminal-screen.ts`); read-only tabs for background commands; xterm.js with the fit addon in windows; send selection to chat; the gh sign-in tab | `terminal_read` (a tab's last lines or the list of tabs; read-only), `terminal_run` (types one command line into a tab or a new one and waits for the prompt; the approval mode decides about it as about any tool that changes things, C28) |
| Browser | BrowserService (`browser-service.ts`, one per session): tabs as `WebContentsView`s in partition `persist:browser` (`browser-session.ts`: no permissions but clipboard writes, downloads ask, a browser's user agent), placed over the pane's page area in the window that shows the pane, off every window otherwise and while a menu or dialog is over it; console and network through the Chrome DevTools Protocol (`webContents.debugger`, `browser-log.ts`); dev servers from `.diffra/launch.json` (`launch-config.ts`, `dev-servers.ts`: `{ "servers": [{ "name", "command", "port", "path" }] }`, each in a Terminal tab of its own, running once its port answers); a tool's tab is Diffra's until the run ends (banner, Take over, Hand back: its next tool waits); site approval per workspace for sites off this machine (`site-approval.ts`), also for links and redirects in Diffra's tab; the page agent in an isolated world (`page-agent.ts`) that reads, clicks and types | `browser_open` (an address or a dev server), `browser_read`, `browser_click`, `browser_type`, `browser_screenshot`, `browser_console`, `browser_network` (`browser-tools.ts`; reading and opening read-only, clicking and typing decided by the approval mode) |
| Files | FileService (`file-service.ts`, one per session): the session's folder (a worktree session's worktree) one folder at a time, with git's status and ignored files from GitService (`treeStatus`, `--ignored=matching`); every path a window or Diffra names resolved with `realpath` inside the folder (`..`, absolute paths elsewhere and links pointing out refused), nothing written; a recursive `fs.watch` while a window shows the pane (`file-watch.ts`: debounced, at most 200 files a batch, else a reset); name search through the palette's FileIndex; the viewer's text (shiki, as the transcript's code), images, PDFs, too large (first 2,000 lines), binary; "Diffra just edited this file" from the latest turn; Mention, Copy path, Reveal (`shell.showItemInFolder`), Open in editor (`editor.ts`: the external editor setting split into program and arguments, the file and its line as arguments of their own, GUI editors without a shell, terminal editors in a Terminal tab, never `shell.openPath` on a source file); file links from steps and replies, the palette and a turn's documents open here | none (`show_pane` opens it at a file and lines) |
| Plan | the plan file from `exit_plan_mode` and plan state | none |
| Side task | a second `AgentSession` with `SessionManager.inMemory()` from a copy of the session's branch, same folder, read-only tools (read, grep, find, ls), no extensions, the fast model without thinking, settings in memory; started by the first question, ended by Clear or closing the tab | none |

The Files viewer previews images and PDFs without loosening the CSP for anything else. Main reads the file through the checked path and sends its bytes as base64: an image shows as a `data:` URL, which `img-src` already allowed; a PDF becomes a `blob:` URL the page makes from those bytes, shown in a frame by Chromium's own PDF viewer, so the CSP gains `frame-src blob:` only. A `blob:` URL can only be made by the page's own script, frames can navigate nowhere else (a link in a PDF does not load in the window; a new window goes to the system browser), and Electron 45 shows PDFs without the `plugins` web preference. A custom protocol (`protocol.handle`) would serve files to any frame of the window that asks, `data:` frames would allow any document, and pdf.js would be a new dependency.

The desktop tools are inline extensions registered through `DefaultResourceLoader`'s `extensionFactories`; the CLI does not have them. Browser tools never type into password fields or one-time-code fields (decided inside the page in the step that types), and stop at sign-in pages: a page with a visible password or code field ends the run, and Diffra goes on there once the user tells it to.

## 9. Renderer

- One React tree per window. Each session's state is a store fed by its IPC stream and read with `useSyncExternalStore`; no state library.
- Components follow the canvas boards. Colors, spacing and radii are the canvas tokens as CSS variables; light and dark follow the system unless Settings › Appearance sets one (`nativeTheme.themeSource`, so the system's window controls follow too). The accent, the fonts and the density are attributes on the document (`data-accent`, `data-ui-font`, `data-code-font`, `data-density`) that pick the variables.
- Strings come from `zh-CN` and `en` tables; the language follows the system unless set, and changing it in Settings switches windows, the menu and main's strings at once.
- Inter and JetBrains Mono are bundled; nothing loads from the network.
- Transcript markdown is rendered with GitHub-flavored markdown; code blocks and the Files viewer are highlighted on the renderer with shiki, created on first use with a bounded set of languages (the viewer picks one by the file's extension) and the JavaScript regex engine (no WebAssembly, so the CSP's `script-src` stays as it is). The transcript detail level (Normal, Thinking, Verbose) is a desktop setting windows follow.
- File links: where a session's window or its popped-out panel provides them, a step's file and a path in a reply (a relative link, or inline code with a folder in it) open the session's Files pane at the lines they name.

## 10. Testing

- Unit tests (Vitest): IPC validation, stores, services with fakes for git, pty and the file system.
- End to end (Playwright `_electron`): the built app driven through its UI. The agent runs on the faux provider exported by `@diffra-ai/ai`, registered by a test-only main entry (`src/main/test-entry.ts`) that only `electron-vite build --mode e2e` builds; it is never packaged. Tests point `DIFFRA_CODING_AGENT_DIR` at a temporary folder, and the test entry refuses to start without it, so tests never touch the user's `~/.diffra`. The app under test gets its own temporary folder (TEMP, TMP, TMPDIR) and git config inside the test's folder; git runs in repositories the tests make there, with a bare repository as the remote, and gh is answered by the test entry, so no test reaches GitHub. No real provider keys: the e2e launcher and the unit tests' setup hide provider credentials in the environment, the test entry runs offline (`DIFFRA_OFFLINE`), starts sessions on the faux model, and adds fake providers whose sign-ins show a browser link with a pasted code, a device code, and a key with a second field. Terminal tabs in the tests run real shells with a home folder of their own in the test's folder, so no shell reads the user's profile, and the gh sign-in tab runs the test entry's fake gh script. The Browser pane's tests serve their pages from a server on 127.0.0.1 that the test starts; the test entry maps `*.test` names to 127.0.0.1 and no other name but localhost (Chromium's host resolver rules), and the browser's profile lives in the test's own data folder. The Files pane's tests record what Reveal shows, the GUI editors Open in editor would start and the text it copies (nothing reaches the file manager, an editor or the clipboard); the launcher hides the machine's $VISUAL and $EDITOR and the test entry sets $VISUAL to a fake nano script, so a terminal editor runs that script in a Terminal tab. Settings › Extensions' tests install only local folders the test makes (a local package loads where it is: no npm runs) and place an npm package as installed; the app runs offline, so Update checks nothing; the MCP tests run a small stdio server the test writes, with the Node that runs the tests; hooks run a harmless command in the test's project folder; the MCP extension opens a sign-in's page through the app's opener, which the test entry records. The app shell's system parts are the test entry's recorders, which the tests read and drive: the tray's menu (no icon is made), the login item (never set for real), the question before quitting (answered as the test says), a fake release feed (never `update.diffra.dev`; installing is recorded), and problem reports (recorded, never uploaded); `DIFFRA_E2E_FRESH` starts with an empty agent folder for the first-run setup, and the launcher marks the setup done for every other test.
- Unit tests of SessionHost run the real SDK on the faux provider in temporary folders.
- Every slice adds end-to-end flows for its boards, including the edge states the boards show, and is run by hand on Windows and on the Mac before it is done.

## 11. Packaging and release

- electron-builder builds locally: NSIS installer on Windows (x64), dmg on the Mac (arm64 and x64). No CI.
- macOS: signed with the Developer ID certificate and notarized on the Mac; credentials come from that machine's environment.
- Windows: unsigned until a code signing certificate is bought; SmartScreen warns on first run.
- Release host: the user's server. nginx serves `https://update.diffra.dev/win/` and `https://update.diffra.dev/mac/` as static folders (`/var/www/diffra-update`), with TLS from Let's Encrypt.
- Publish: electron-builder writes the installers and the update metadata (`latest.yml`, `latest-mac.yml`, blockmaps) locally; a release script uploads them over SSH to a staging folder on the server and switches them in, metadata last, so clients never see metadata for files that are not there yet. Host, port, user and key path come from the publishing machine's environment, never from the repo.
- Updates: electron-updater with the `generic` provider pointed at `update.diffra.dev/{win,mac}/` (`updater.ts`): checked at start and every 6 hours while "Check for updates automatically" is on, and by Check now; a newer version downloads in the background and installs on Restart to update (after the quit question) or when the app quits. An unpackaged build (`npm run dev`, the tests) and offline mode (`DIFFRA_OFFLINE`) never check the feed. macOS auto-update needs the signed build; Windows updates work unsigned.
- Problem reports (Settings › Report a problem; `bug-report.ts`, `problem-reports.ts`, `zip.ts`): the CLI's `/bug` report (report.json with the versions, the system, the model and provider without keys, the extensions and the redacted settings; diagnostics.json with the failed replies and the crash records; the session's branch or a summary its model writes, which the user can edit), built by repeating the CLI's format and redaction (C46). Upload shows every file in full before anything leaves; Send report posts exactly those files to the CLI's report host (`/v1/bug-reports` on the Radius gateway, `DIFFRA_RADIUS_GATEWAY`), signed with the Radius sign-in's token when there is one; Save as zip writes them where the user picks. Offline mode sends nothing.
- The download page on `diffra.dev` links to the same files.

## 12. Board to module map

| Board | Renderer | Main |
|---|---|---|
| 会话主界面（运行中） | `app/Shell`, `session/Transcript`, `session/Composer`, `panel/Monitor` | SessionHost |
| 新会话首页 | `session/Home` | SessionHost, WorkspaceStore |
| 输入框 | `session/Composer` and its menus, `session/ApprovalControl` | SessionHost |
| 转录 | `session/Transcript`, `session/steps/*` | SessionHost |
| 决策区 | `decision/DecisionArea`, `decision/ApprovalDock`, `decision/DialogDock`, `decision/QuestionPanel`, `session/QuestionsCard` | SessionHost, `decisions.ts` (queue), `ui-bridge.ts`, `notifications.ts` |
| 计划模式 | `decision/PlanPanel`, `session/PlanCard`, `panel/PlanPane` | SessionHost |
| Changes 面板 | `panel/Changes`, `panel/ChangesDiff`, `panel/PullRequestCard`, `dialogs/CommitDialog`, `dialogs/RevertDialog`, `dialogs/MergeDialog`, `dialogs/GitIdentityDialog`, `dialogs/GitRemoteDialog` | GitService (`git-service.ts`, `git-output.ts`, `tool-runner.ts`), `github.ts`, `commit-message.ts`, `review.ts` |
| 右侧面板 | `panel/Panel`, `panel/panes`, `PanelWindow`, `panel/Terminal`, `panel/SideTask` | `panel.ts`, `desktop-tools.ts`, `side-task.ts`, TerminalService (`terminal-service.ts`, `terminal-screen.ts`, `terminal-shells.ts`), SessionHost |
| 子智能体视图 · Monitor | `session/SubagentView`, `panel/Monitor`, `panel/CommandRow` | SessionHost, `subagents.ts`, `monitor.ts`, `session-details.ts` |
| 内置浏览器面板 | `panel/Browser`, `panel/BrowserStart`, `decision/SiteDock`, `panel/Monitor` (Browser), `ui/overlay` | BrowserService (`browser-service.ts`, `browser-session.ts`, `browser-log.ts`, `page-agent.ts`, `site-approval.ts`), `browser-tools.ts`, `dev-servers.ts`, `launch-config.ts`, TerminalService |
| 文件夹面板 | `panel/Files`, `panel/FileViewer`, `panel/files-view`, `session/file-links`, `session/mentions`, `session/steps/StepRow` and `session/Markdown` (file links) | FileService (`file-service.ts`, `file-watch.ts`), `editor.ts`, GitService (`treeStatus`), FileIndex, TerminalService (terminal editors), `desktop-tools.ts` (`show_pane`) |
| 搜索与会话列表 | `sidebar/Search`, `sidebar/SessionList` | WorkspaceStore, SessionManager |
| 新建会话与工作区 | `dialogs/NewWorkspace`, `dialogs/Trust` | WorkspaceStore |
| 会话树与分支摘要 | `session/Tree`, `session/SessionView` (Ctrl Shift T, Esc twice), `sidebar/session-menu` (Tree) | SessionHost, `session-tree.ts` (main: the file's entries; shared: the CLI's rows, filters and drawing) |
| 会话菜单 · 信息 · 导出 · 导入 | `session/Menu`, `dialogs/Export`, `dialogs/Import` | SessionHost |
| 模型与思考 · 供应商 · 登录流程 | `models/*`, `settings/ModelsPage` and its panels, `sign-in/*` | ModelCatalog, SignIns, ModelSettings (the SDK's `ModelRuntime` and `SettingsManager`), SessionHost |
| 设置 · 通用 · 外观 · 指令文件 and the settings frame | `settings/SettingsNav` (search), `settings/controls` (rows, scopes), `settings/GeneralPage`, `settings/AppearancePage`, `settings/ArchivedPage`, `settings/InstructionsPage` | `cli-settings.ts` (SettingsManager), `instructions.ts`, `editor.ts`, WorkspaceStore (desktop settings) |
| 扩展管理 (packages, skills, prompt templates, issues) · MCP | `settings/ExtensionsPage`, `settings/ChooseResourcesDialog`, `settings/McpPage`, `settings/McpServerDialog`, `session/Composer` (＋ › MCP servers) | `extensions.ts` (`DefaultPackageManager`, `SettingsManager`, `loadSkills`), `mcp-config.ts`, SessionHost (issues, MCP tools, `/mcp` commands, reload), the MCP extension created with the app's opener (`createMcpExtension`) |
| 权限与沙箱 · 项目信任 · Hooks | `settings/PermissionsPage`, `settings/TrustPage`, `settings/HooksPage`, `session/Home` (the untrusted badge) | SettingsManager (`permission-settings.ts`), `project-trust.ts` (ProjectTrustStore), `paths.ts`, WorkspaceStore (sites), `hooks.ts` |
| 子智能体定义与默认值 | `settings/SubagentsPage` | `subagent-files.ts`, `cli-settings.ts` |
| Goals · Loops · 自动记忆 · Worktree 与 LSP | `settings/MemoryPage`, `settings/WorktreesPage`, `session/GoalBar`, `dialogs/GoalDialog`, `dialogs/LoopDialog`, `panel/Monitor` (Goal, Loops), `dialogs/DeleteDialog` (Close this session?) | `cli-settings.ts`, `git.ts` (worktrees), SessionHost (`shared/goal.ts`, `shared/loops.ts`) |
| 首次启动引导 · 报告问题 · 关于与自动更新 | `onboarding/Onboarding`, `onboarding/ToolRows`, `support/ReportPage`, `support/AboutPage` | `onboarding.ts`, `tool-check.ts`, ProblemReports (`problem-reports.ts`, `bug-report.ts`, `zip.ts`), Updater (`updater.ts`), `quitting.ts` (Restart to update) |
| 设置 · 通用 (the tray menu) | `support/TrayPreview`, `settings/GeneralPage` (start at login) | `tray.ts`, `logo-png.ts`, `shared/app-shell.ts`, `quitting.ts`, `notifications.ts`, `shell-path.ts` |

## 13. Open decisions

1. App ID and data folder. Recommended: app ID `dev.diffra.desktop` and data folder `diffra-desktop`, so nothing collides with data an earlier Diffra app may have left (`%APPDATA%\Diffra`).
2. Default approval mode. Decided: it stays the CLI's `yolo` (Full access), with no onboarding question; Settings › Permissions & sandbox changes it for the user, and the CLI follows.
3. Commit messages and docs in English, as in diffra-cli.
