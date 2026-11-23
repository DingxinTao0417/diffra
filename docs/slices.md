# Diffra Desktop: Slices

The app is built in vertical slices. Each slice ends with something the user can run: its boards work end to end on Windows and macOS, with their edge states. Read `docs/design.md` in full before starting a slice, and check the work against the canvas boards the slice lists.

A slice is done when:

- the flows of its boards work in the built app, checked by hand on Windows and on the Mac;
- its end-to-end tests (Playwright, faux provider) and unit tests pass, and `npm run check` is clean;
- anything left over is written under its "Carry-over" in this file, in the same change.

## Core prerequisites (diffra-cli)

These changes land in diffra-cli, are released, and the pinned `@diffra-ai/cli` version is raised before the slice that needs them starts.

| ID | Change | Needed by |
|---|---|---|
| C1 | `ExtensionMode` gains `"desktop"`, with `hasUI: true`. Extensions that guard terminal-only UI with `mode === "tui"` keep working. | S1 |
| C2 | Structured approval requests: the approval extension passes what it asks about (kind: command, edit, hook, sandbox escalation, auto-approve block; the tool, command or diff, the reason, the remember choices) to hosts that can render it, and falls back to `select` elsewhere. "Allow edits this session" becomes an allowance that keeps the current mode. | S4 |
| C3 | A tool that asks the user structured questions: one to a few questions, each with options, an optional recommended option, a free answer and "no preference"; the answers come back as the tool result and stay in the transcript. | S4 |
| C4 | Explain a pending tool call in plain language with the fast model, exposed to hosts. | S4 |
| C5 | Structured plan approval from `exit_plan_mode`: the plan text and file, the choices (back to the previous mode, auto-approve, run as a goal, keep planning with feedback) and the model to implement with. | S4 |
| C6 | Per-turn file snapshots and an "undo this turn" operation, refused when a later turn changed the same files. | S5 |
| C7 | Background mode for bash: start a command without waiting, list running ones, read their output, stop them; events for start, output and exit. | S6, S8 |
| C8 | The SDK exports `builtInExtensions`, so hosts load what the CLI loads (approval modes, hooks, MCP, subagents, todo, memory, goals, loops), and `theme`, for hosts that implement `ExtensionUIContext`. | S1 |

Released: C1 in 0.1.3, C8 in 0.1.4, C2 to C7 in 0.2.0 (a minor release: `task_stop` moved into the core and "allow all edits" no longer switches the mode). 0.2.0 also exports `findTrustRequiringProjectResources`, `getProjectTrustOptions` and `getProjectTrustParentPath` for the trust dialog.

## S0 Foundation

Boards: the window frame of every board (window bar on Windows and macOS, inset card, light and dark).

- Repository setup: electron-vite with main, preload and renderer; Biome; TypeScript configs; Vitest; Playwright `_electron` smoke test.
- WindowManager with the custom window bar on Windows and the inset title bar on macOS; File, Edit, View, Help menus.
- Canvas tokens as CSS variables, bundled fonts, icons (`lucide-react`), `zh-CN` and `en` string tables.
- IPC framework: request names with TypeBox schemas, validation in main, typed preload bridge, session streams with snapshot and sequence numbers.
- Desktop store (versioned, atomic writes) and the app ID and data folder from design §13.

Carry-over:

- S2 (moved from S1, which did not include it; done in S2): File menu items for sessions (New session, New window) and Back / Forward history in the window bar.
- S11: the language setting in Settings › General (the store and the resolution already exist; only the UI is missing).
- S13: keep running in the tray when the last window closes (S0 quits on Windows, stays open on macOS as usual), and Help › About Diffra.
- Before S0 is done: check on the Mac that the traffic lights sit in the window bar and move out in full screen, and on Windows that the system's minimize, maximize and close buttons follow light and dark mode and that File, Edit, View and Help open their menus under the buttons.

## S1 First session

Boards: 会话主界面（运行中） (sidebar with one workspace, transcript, composer), 转录 (basic).

Core prerequisites: C1, C8.

- SessionHost: `createAgentSessionRuntime` per open session, extension UI bridge bound as `desktop`, runtime replacement rebinding.
- Transcript: user and assistant messages with markdown, timeline groups (live, collapsed when done), basic tool rows.
- Composer: send, stop, steer and queue while running, model shown.
- End-to-end: a faux-provider session runs a turn with tool calls and stops cleanly.

Built: sessions load the CLI's built-in extensions; a folder is trusted only as far as the CLI already decided (its stored decision, no project resources, or the "always" default). Opening a folder adds it as a workspace (the most recent first). Main maps SDK events to transcript events, streams assistant text as deltas, and keeps the snapshot with the same reducer the renderer uses. The e2e build (`--mode e2e`) adds `out/main/test-entry.js` with the faux model.

Carry-over:

- S2 (done in S2): sessions from earlier runs and from the CLI in the sidebar; the project trust dialog; workspace name, icon and color; the missing-folder dialog.
- S3: the model on the home page and the model menu (S1 shows the model only inside a session, read-only).
- S4: answering extension requests. S1 cancels `select`, `confirm`, `input` and `editor` at once with a notice, so in the Ask approval mode every approval is denied until S4.
- S5: thinking and the transcript detail setting; code highlighting with `shiki` (moved from S1); notices for compaction, retries and summaries; custom messages (bash runs, branch and compaction summaries); the elapsed time in the live group header; per-step labels and icons instead of raw tool names.
- S6: `setStatus` and `setWidget` in the Monitor pane (S1 ignores them).
- S13: ask before quitting while a run goes on (S1 stops every session without asking).
- Before S1 is done: run a real session on Windows and on the Mac (open a folder, a turn with tool calls, steer, queue, stop).

## S2 Workspaces and sessions

Boards: 新会话首页, 搜索与会话列表, 新建会话与工作区, 会话菜单 · 信息 · 导出 · 导入, 项目信任 (trust dialog).

- Workspaces with folder, name, icon and color; new session in a workspace; run location (local folder, new worktree, existing worktree, pull request).
- Project trust through the SDK's project trust handler.
- Sidebar groups, statuses (running, waiting, question, failed), pin, mark unread, archive and restore, rename, delete to the system trash.
- Ctrl K search over sessions and files; archived list; import JSONL; export HTML and JSONL; open in new window; missing folder dialog.

Built: a session is known by its SDK session id. The sidebar lists the open sessions and the session files of each workspace folder and its worktrees (read at start, when a window gains focus at most every 30 s, and after changes); pinned, pinned-in-workspace, unread and archived are desktop flags in the store (version 3). When a runtime switches to another session (`/new`, a switch, an import), its stream sends `moved` and windows follow. The trust dialog asks before the first message in a folder with project resources nobody decided about, under the "ask" default; closing it is "Don't trust" for this run. New worktrees go to `.diffra/worktrees/<name>`, pull requests to `.diffra/worktrees/pr-<number>` from `origin`. File results in the palette show the file in its folder. Back and Forward (Alt Left and Right, Cmd [ and ] on macOS) and the File menu's New Session, New Window, Search and Import come from the S0 carry-over.

Carry-over:

- S4: the waiting and question states and the yellow dot (the sidebar renders them; the decision area sets them).
- S5: Fork from a message and Compact in the session menu.
- S6: cost of tools and summaries and cache warming in Session info (Monitor's context and cost).
- S10: palette file results open in the Files pane instead of the system file manager.
- S11: the Settings entry in the sidebar footer, Settings › Archived sessions, and the "untrusted" badge in the workspace picker.
- S12: Tree in the session menu.
- Importing a file whose session is still listed (same session id) lists it twice until one is deleted; the CLI's import behaves the same.
- Before S2 is done: run on Windows and on the Mac with real sessions (a CLI session shows up, rename, archive, delete to the trash, a worktree and a pull request on a GitHub repository).

## S3 Sign-in and models

Boards: 模型与思考, 供应商 · 自定义供应商, 登录流程, onboarding steps for language, sign-in and default model.

- Providers list with status and precedence; sign-in flows (browser with pasted callback, device code, API key, multi-field keys); sign out.
- Custom providers (OpenAI- and Anthropic-compatible) written to `models.json`, with model fetch.
- Model menu with context, prices and capabilities; thinking level remembered per model; default model.

Carry-over: none yet.

## S4 Decision area

Boards: 决策区, 计划模式, 输入框 (approval menu), 权限与沙箱（三档）.

Core prerequisites: C2, C3, C4, C5.

- Approval dock for commands, edits with diffs, long commands, hooks, extension selects with countdown; Explain; auto-approve blocks; sandbox blocks with "run without sandbox once".
- Approval tiers in the composer; plan mode switch; Permissions and sandbox settings page, including the per-project "always allowed" list.
- Question panel replacing the composer, with paging and the answered record in the transcript.
- Plan card, Plan pane, plan approval panel.

Carry-over: none yet.

## S5 Transcript and composer, complete

Boards: 转录, 输入框.

Core prerequisites: C6.

- Every step type on the board, subagent rows, thinking display, transcript detail setting.
- End-of-turn edited-files card with Undo this turn; output files card; message actions (copy, fork from here, hooks that ran).
- Summaries and system lines; compaction and retry states; startup state.
- ＋ menu, `/` commands, `@` files, attachments, pasted text, dropped images and the model-can't-see-images warning.

Carry-over: none yet.

## S6 Right panel, Monitor, subagents, side task

Boards: 右侧面板 (frame, ＋ menu, pop-out, side task), 子智能体视图 · Monitor 面板, the Monitor tab on 会话主界面.

Core prerequisites: C7 (background commands in Monitor).

- Panel frame: tabs for open panes, ＋ menu with shortcuts, close, resize with per-pane width, pop-out window.
- `show_pane` desktop tool and the "opened by Diffra" dot.
- Monitor: goal, plan, environment, outputs, subagents, background commands, context and cost.
- Subagent transcript view; side task pane.

Carry-over: none yet.

## S7 Changes

Boards: Changes 面板.

- Scopes (last turn, uncommitted, unstaged, staged, branch vs main, one commit), file list, hunks, stage and revert.
- Inline comments sent to Diffra as one message.
- Commit dialog (message drafted when empty, include unstaged, commit, commit and push, commit and open PR), PR card with checks, the git and gh error states.

Carry-over: none yet.

## S8 Terminal

Boards: 右侧面板 (Terminal).

Core prerequisites: C7.

- TerminalService with `node-pty` and xterm.js; tabs per session in the session's folder and shell; send selection to chat.
- `terminal_read` and `terminal_run` desktop tools; read-only tabs for background commands.

Carry-over: none yet.

## S9 Browser

Boards: 内置浏览器面板.

- Tabs, address bar, back, forward, reload, open outside; separate persistent partition; browsing data and clear.
- Dev servers from `.diffra/launch.json` (start, stop, failure output) through TerminalService.
- Browser desktop tools, the "Diffra is using this tab" banner, take over and hand back, site approval, stop at sign-in pages, console and network panels.

Carry-over: none yet.

## S10 Files

Boards: 文件夹面板.

- Tree with git status and ignored files dimmed; name search; read-only viewer with highlighting; open at a line from transcript links.
- Mention, copy path, reveal, open in the external editor; image and PDF preview, large files, "Diffra just edited this file".

Carry-over: none yet.

## S11 Settings and customization

Boards: 设置 · 通用, 外观, 指令文件, 扩展管理 (packages, skills, prompt templates), 扩展管理 · MCP, 项目信任 (page), Hooks, 子智能体定义与默认值, 自动记忆, Worktree 与 LSP.

- Settings pages with User and Project scope, search, and the fields on each board.
- Extensions: install, update, remove, choose resources; skills and prompt templates; MCP servers with sign-in, logs and per-project disable; the extension issues list.

Carry-over: none yet.

## S12 Session tools

Boards: 会话树与分支摘要, Goals, 定时任务与 Loop.

- Session tree with filters, labels, branch summaries on leaving a branch.
- Goal bar and goal states; loops and scheduled tasks.

Carry-over: none yet.

## S13 App shell and support

Boards: 首次启动引导, 报告问题与日志, 关于与自动更新, the tray menu on 设置 · 通用.

- Tray, keep running on close, start at login, system notifications with click-through.
- Onboarding (all seven steps).
- Report a problem with a log bundle the user reviews before sending; about, changelog and auto-update.

Carry-over: none yet.

## S14 Release

- electron-builder configuration; NSIS build on Windows; dmg build, signing and notarization on the Mac.
- The release script that uploads installers and update metadata to `update.diffra.dev` (design §11), and an update check from an installed older build on both platforms.
- The download page on `diffra.dev` lists the new release.
- Version bump and release steps written into AGENTS.md.

Carry-over: none yet.
