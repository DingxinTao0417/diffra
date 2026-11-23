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
| C9 | The SDK exports the provider order of `/login` (preferred partners first: Radius, then OpenRouter) and each provider's default model (`defaultModelPerProvider`), so hosts list providers in the CLI's order with the recommended one marked, and pick the provider's default model after a sign-in as `/login` does. | S3 (carry-over) |
| C10 | A host can wait until a model runtime has checked the credentials of a provider registered in it: `registerNativeProvider` and `registerProvider` start a refresh nobody can await, and a refresh the host awaits may return before the new provider's availability is known. | S3 (carry-over) |
| C11 | models.json for hosts: the reader the SDK uses (JSON with comments) and validation errors per provider entry, instead of one joined `getError()` string, so the settings page lists every entry the SDK accepts and shows each entry's own errors. | S3 (carry-over) |
| C12 | What `/login` does around a sign-in, for hosts: the Radius MCP server offer after a Radius sign-in (`planRadiusMcpServer`, `addMcpServerConfig`), the check for Anthropic subscription keys behind the extra-usage warning (`isAnthropicSubscriptionAuthKey`), an auth state for a sign-in whose token can no longer be refreshed ("sign-in expired"), and a docs link for providers configured outside Diffra. | S3 (carry-over) |
| C13 | `SettingsManager` setters for the sandbox (`mode`, `network`, `writableRoots`, `windows`) and for `permissions.autoMode` (hints, environment, `classifyAllShell`, the classifier time limit), and the Windows elevated sandbox's status and setup for hosts. Today only `approvalMode` has a setter; the SDK reads the others but a host can only write them by editing settings.json past the SDK's file lock. | S4 (carry-over) |
| C14 | "Always allow" answers kept per project: rules saved in the project's settings when the user answers "always", listed and removable, and applied by the approval extension in later sessions. Today they are session approvals that end with the session (approval-modes.md: there are no `permissions.allow` rules). | S4 (carry-over) |
| C15 | An approval that is open when the session's mode changes is checked again: moving to Auto-approve or Full access lets it through, as the composer board says. Today only approvals still queued behind it are checked again. | S4 (carry-over) |
| C16 | Approvals say what the boards show about their source: the name of the hook that asks, and for a command the sandbox blocked, its denial output and the sandbox policy (for example "EACCES … · workspace-write, network off"). | S4 (carry-over) |
| C17 | The hooks extension reports each hook run to hosts, per turn: the event, the hook's name or matcher, how it ended (allowed, blocked, failed with its error) and how long it took, so a reply can list the hooks that ran ("Hooks · 4" on the transcript board). Today runs show only as status text and as notices for failures. | S5 (carry-over) |
| C18 | The shell tools keep how a command ended in their result's `details`: the exit code, how long it ran, and a timeout. Today the exit code is in `structuredContent`, which the session file does not keep, and a timeout is only in the tool's text, which hosts would have to read. | S5 (carry-over) |
| C19 | The `agent` tool's details say how an incomplete subagent run ended (turn limit, time limit) instead of reporting it as completed, for the subagent row's "hit the turn limit". | S5 (carry-over) |
| C20 | Goals for hosts: the session's current goal (objective, status, turns, tokens and active time against their budgets, the reason it paused or is blocked) and its changes, as session state and an event. Today the goal is a custom entry of the goals extension whose format is not documented, and hosts see only its status line (`setStatus`), without the objective. | S6 (carry-over), S12 |
| C21 | Subagent runs for hosts: the model a subagent runs on and whether its tools are read-only, its text and thinking between its tool calls, and for a background agent its state (queued, running) and its final answer as data. Today hosts get the task, the `agent` tool's progress and its own tool calls (as tool events with `parentToolCallId`, and `nestedCalls` in the session file); a background agent's answer reaches the parent only as model-facing `<task-notification>` text. | S6 (carry-over) |
| C22 | Stop one running foreground subagent (its `agent` call) without stopping the run. Today a host can stop a background agent through the extensions' task stoppers, as `task_stop` does, and a foreground one only by stopping the whole run. | S6 (carry-over) |
| C23 | What `/session` and the footer compute, for hosts: the cost breakdown by model with tools and summaries (`getUsageCostBreakdown`), the re-billed cache (`computeCacheWaste`), and the context's split into messages, tools and the system prompt (the Monitor board's "Messages · tools · system"). Today hosts total the session's entries themselves and show no re-billed cache and no split. | S6 (carry-over) |
| C24 | Plans for hosts after their approval: `exit_plan_mode`'s details name the plan file, so a plan read from a session file keeps it, and the run reports the plan's progress (steps checked off) and whether the file changed after the approval ("stale" on the plan board). Today hosts know the file only while the approval is open, and a plan's steps have no progress. | S6 (carry-over) |
| C25 | The SDK exports `resolveFastModel`, so a host's side requests (the side task, a commit message's draft) pick the fast model exactly as Explain, `web_fetch` and subagents do. Today Diffra repeats its rule: the `fastModel` setting when it names a known model as `provider/id` or by its id alone, otherwise the session's model. | S6, S7 (carry-over) |
| C26 | What one turn did to each file, for hosts: the file's content before and after the turn (or the turn's diff of it), from the per-turn snapshots of C6, so the Changes pane's Last turn shows exactly that turn, also in a folder that is no git repository, for files git ignores, and for files that had uncommitted changes before the turn. Today `getTurnFileChanges()` gives the paths and line counts; the snapshots are kept in an undocumented format next to the session file. | S7 (carry-over) |
| C27 | User messages that carry what a host knows about them (a kind and data, such as the files and lines of review comments), kept in the session file and given back with the message, so the transcript can show a message the Changes pane sent as the board's review card in every window and after a reload. Today a user message is its text. | S7 (carry-over) |
| C28 | Extension tools that run a shell command are approved as commands: a tool declares it (for example an annotation naming its command argument), and the approval extension treats its calls as it treats `bash` and `powershell` (plan mode's read-only check, Auto-approve letting read-only commands through, "always allow" by the command's programs), and the approval request's subject is the command. Today the shell tools are a fixed list in the approval policy and in `createToolCallApproval`, so the desktop's `terminal_run` asks as an unknown tool: its arguments as JSON, "Always allow terminal_run" for every command, blocked in plan mode, every call reviewed in Auto-approve. | S8 (carry-over) |

Released: C1 in 0.1.3, C8 in 0.1.4, C2 to C7 in 0.2.0 (a minor release: `task_stop` moved into the core and "allow all edits" no longer switches the mode). 0.2.0 also exports `findTrustRequiringProjectResources`, `getProjectTrustOptions` and `getProjectTrustParentPath` for the trust dialog. 0.2.1 fixes a message sent while a run that edited files records them (C6) waiting in the queue until the next run. C9 to C12 are proposed by S3, C13 to C16 by S4, C17 to C19 by S5, C20 to C25 by S6, C26 and C27 by S7 and C28 by S8; they are not in diffra-cli yet.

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
- S3 (done in S3): the model on the home page and the model menu (S1 shows the model only inside a session, read-only).
- S4 (done in S4): answering extension requests. S1 cancelled `select`, `confirm`, `input` and `editor` at once with a notice.
- S5 (done in S5): thinking and the transcript detail setting; code highlighting with `shiki` (moved from S1); notices for compaction, retries and summaries; custom messages (bash runs, branch and compaction summaries); the elapsed time in the live group header; per-step labels and icons instead of raw tool names.
- S6 (done in S6): `setStatus` and `setWidget` in the Monitor pane (S1 ignores them).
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

- S4 (done in S4): the waiting and question states and the yellow dot (the sidebar renders them; the decision area sets them).
- S5 (done in S5): Fork from a message and Compact in the session menu.
- S6 (done in S6, except the re-billed cache: C23): cost of tools and summaries and cache warming in Session info (Monitor's context and cost).
- S10: palette file results open in the Files pane instead of the system file manager.
- S11: Settings › Archived sessions and the "untrusted" badge in the workspace picker. (The Settings entry in the sidebar footer, Ctrl , and the settings frame were built in S3.)
- S12: Tree in the session menu.
- Importing a file whose session is still listed (same session id) lists it twice until one is deleted; the CLI's import behaves the same.
- Before S2 is done: run on Windows and on the Mac with real sessions (a CLI session shows up, rename, archive, delete to the trash, a worktree and a pull request on a GitHub repository).

## S3 Sign-in and models

Boards: 模型与思考, 供应商 · 自定义供应商, 登录流程, onboarding steps for language, sign-in and default model.

- Providers list with status and precedence; sign-in flows (browser with pasted callback, device code, API key, multi-field keys); sign out.
- Custom providers (OpenAI- and Anthropic-compatible) written to `models.json`, with model fetch.
- Model menu with context, prices and capabilities; thinking level remembered per model; default model.

Built: main keeps one model runtime of its own (`ModelCatalog`) for the providers table, the models of signed-in providers, sign-in, sign-out and custom providers, and publishes them on the `models` stream; every session keeps its runtime, and after a sign-in, a sign-out or a change to models.json the session host refreshes each open session's runtime (credentials and models.json), and after a settings change makes each session read the settings file again. A sign-in runs in main on the app's runtime and is followed on a `signIn` stream keyed by its id: notify events become steps (browser with the link and the paste-back field, device code with its expiry, progress, notes), prompts become fields and choices the dialog answers with `auth.answer`; Esc and closing the window end it. The browser page opens through the system browser (http and https only). Secrets are read from their field when sent and cleared; keys go to auth.json through the SDK's own API-key sign-in, also for custom providers. Defaults (default model, default thinking, thinking per model, cache warming, the extra-usage warning) are the CLI's user settings, written through `SettingsManager`. Custom providers are the entries of models.json: Diffra edits the file only while it is plain JSON, keeps the fields it does not edit, and fetches an endpoint's models (`/models`, or `/v1/models` for Anthropic-compatible) with a 15 s limit. The model menu opens from the composer's model control, Ctrl L (Cmd L), "with <model>" on the new-session page and Default model in Settings; it shows the cached list and refreshes the catalogs while open. The composer shows `model · thinking`. Settings opens from the sidebar footer, Ctrl , (Cmd ,) and the File menu (the app menu on macOS); only Models & providers is built, the other pages are listed and disabled. `ProviderPicker`, `SignInFlow` and `ModelTable` are the parts onboarding's sign-in and default-model steps reuse. The e2e entry adds fake providers (browser with a pasted code, device code, a key and an account id), records the links the app opens, starts sessions on the faux model and runs offline; the e2e launcher and the unit tests' setup hide provider credentials in the environment.

Carry-over:

- C9 to C12 (proposed core prerequisites): until they are released, providers are listed by name with no recommended one; a sign-in that leaves no usable default model asks the user to pick one of the provider's models instead of selecting the provider's default; models.json entries with comments are listed only as "not plain JSON", and the SDK's errors show as one block; there is no Radius MCP offer after a Radius sign-in, no "sign-in expired" status, no extra-usage warning for Anthropic subscription keys (only for the Anthropic account sign-in), and no docs link for providers configured outside Diffra.
- Select prompts (such as Anthropic's "Browser login" or "Copy code login") are their own step instead of the segmented control on the board, and a provider's fields (key, account id, gateway id) come one at a time as the provider asks for them, not as one form: the SDK asks one prompt at a time.
- The custom provider's key is stored in auth.json (owner-only), as the CLI stores keys, not in the system keychain the board names.
- Default thinking offers all seven levels (the board shows five) so a level set in the CLI always shows.
- S11: the other settings pages, settings search over the pages' fields (S3 filters the page list), and the User/Project scope.
- S13: the onboarding flow itself, with its language, sign-in (`ProviderPicker`, `SignInFlow`) and default model (`ModelTable`) steps.
- Before S3 is done: on Windows and on the Mac, sign in with a real provider (an account through the browser, a device code such as GitHub Copilot, an API key), sign out, add a custom provider and fetch its models, switch a session's model and thinking level, and set the default model.

## S4 Decision area

Boards: 决策区, 计划模式, 输入框 (approval menu), 权限与沙箱（三档）.

Core prerequisites: C2, C3, C4, C5.

- Approval dock for commands, edits with diffs, long commands, hooks, extension selects with countdown; Explain; auto-approve blocks; sandbox blocks with "run without sandbox once".
- Approval tiers in the composer; plan mode switch; Permissions and sandbox settings page, including the per-project "always allowed" list.
- Question panel replacing the composer, with paging and the answered record in the transcript.
- Plan card, Plan pane, plan approval panel.

Built: SessionHost binds an `ExtensionUIContext` with the SDK's `approve`, `askQuestions` and `approvePlan` and with `select`, `confirm`, `input` and `editor`; each request becomes a decision in the session's queue (`decisions.ts`), oldest first, which the session stream carries in its snapshot and with `decision_open` and `decision_closed` events, so a reloaded or second window shows what is open and an answer from one window closes it in all. Windows answer with `session.answerDecision`; main checks that the answer fits the request (an option that was offered, "always" only when the request remembers something, one answer per question, a plan mode that is allowed) before the SDK sees it (`ui-bridge.ts`). A decision closes with its default answer when it times out (the dock counts down), when the run's signal aborts it, and when the runtime is replaced or closed. While one is open the session's sidebar state is `waiting`, or `question` for the agent's questions; a system notification fires when no focused window follows the session, and clicking it brings a window up at the session (the e2e entry records notifications). Approvals dock above the composer, whose box waits: commands (folded past three lines or 160 characters), edits with the diff parsed into numbered lines (at most 400, `shared/diff.ts`), other tools' arguments, the cause (plan mode, Auto-approve blocked or unable to review, a hook with its reason), Explain on the fast model in the interface language (loading, the answer, "Couldn't explain this one. Retry"), Deny with an optional note for the agent, "Always allow …" labelled from what it remembers ("Allow edits this session" for edits), and sandbox blocks with "Run without sandbox once" and a link to Settings › Permissions & sandbox. Questions and plan approval take the composer's place; what was typed stays. Questions page one by one (‹ 1/2 ›), with descriptions, the recommended mark, multi-select with Next, the user's own answer and No preference; the last answer sends them all. Plan approval offers going back to the mode before plan mode, Auto-approve (Ask when that was Auto-approve), running it as a goal when `/goal` exists, and keeping planning with a note; the arrow and number keys choose, Enter picks, Esc keeps planning; "with <model> ▾" switches the session's model before the plan runs, and Edit plan file opens the file the SDK saved in `.diffra/plans/`. The transcript shows the agent's questions as a record card and plans as a card (waiting, approved with the mode, kept planning) built from the tool calls and their results, also for sessions opened from disk. The composer has the approval control (Ask, Auto-approve, Full access, disabled in untrusted projects; `auto-edit` reads as Ask with edits allowed), "Save as default…" to the settings page, ＋ with Plan, the Plan chip that ends plan mode, and Shift Tab, which switches plan mode on and off (the board's shortcut for Plan). Settings › Permissions & sandbox sets the approval mode new sessions start in (the user's settings, which the CLI shares; the default stays the CLI's Full access) and shows Auto-approve's hints and the sandbox read-only, naming the settings file, until the SDK can write them (C13). Esc answers No (deny, dismiss, keep planning) unless a menu or a dialog is open. The e2e entry's faux model calls bash, edit, write, `ask_user_question` and `exit_plan_mode`, answers Explain's side request, and its test extension asks every dialog kind and the approvals that need a classifier model, a hook script or a sandbox helper to reach otherwise.

Carry-over:

- C13 to C16 (proposed core prerequisites): until they are released, the sandbox and Auto-approve rules are read-only on the settings page (no elevated sandbox setup, no "sandbox helper not found" note), the per-project "Always allowed" list is not shown and "always" lasts for the session, an approval open when the mode changes stays open, a hook ask says "A hook asks" without the hook's name, and a sandbox-blocked command shows no denial output or policy.
- S6 (done in S6): the Plan pane (it needs the right panel frame); the plan card opens the whole plan inside the card instead, and the panel's file button opens the plan file in the system's editor for Markdown.
- S11: the User / Project scope of the default approval mode (S4 saves the user's).
- Before S4 is done: on Windows and on the Mac with a real model in Ask mode, approve and deny a command (with Explain on the real fast model), allow edits for the session, answer the agent's questions, approve a plan from plan mode into Auto-approve and as a goal, keep planning with a note, and check that the system notification shows and opens the session when the window is not focused.

## S5 Transcript and composer, complete

Boards: 转录, 输入框.

Core prerequisites: C6.

- Every step type on the board, subagent rows, thinking display, transcript detail setting.
- End-of-turn edited-files card with Undo this turn; output files card; message actions (copy, fork from here, hooks that ran).
- Summaries and system lines; compaction and retry states; startup state.
- ＋ menu, `/` commands, `@` files, attachments, pasted text, dropped images and the model-can't-see-images warning.

Built: main builds a session's transcript from its whole branch (`SessionManager.getBranch()`), so a compaction or a branch summary is a row where it happened and the history before it stays on screen, and follows the SDK's events while it runs. Tool calls are steps that say what they work on (`transcript-steps.ts`): Read with the file and lines, Skill (a read of a `SKILL.md`), Write, Edit with its lines added and removed and its diff when opened, Command and PowerShell with the exit code, a timeout or the time taken, Search, Find, List, Fetch, Web search, MCP with its server, Script, Tasks with the todo counts, Code intelligence, and the other built-in tools by label; a failed step shows the first line of its error. Subagents (`agent` calls) are rows with their type in a color of their own, their task, where they stand and, while they run, their latest calls; a background agent's row ends when its task notification arrives (`transcript-agents.ts`). Thinking streams as items of its own. The detail level is a desktop setting (`transcriptDetail` in the store, unset reads as Normal) that windows follow on a new `settings` stream: at Normal a thought is one faint line inside a group and a thought with no steps around it is not shown, at Thinking it is a block "Thought for 6s" with the start of its text, at Verbose every group and step is open and done groups say how long they took. The live group's header counts ("Working · 39s"). Code blocks in replies are highlighted with shiki 4.6.0 (`session/highlight.ts`: the JavaScript regex engine, which needs no WebAssembly under the CSP, 16 languages, GitHub light and dark through CSS variables), created on the first code block and run once a block has been still for 150 ms; until then, and in other languages, code is plain. A turn that edited files ends with the SDK's record of them (`turn_files`, C6): the files with the lines added and removed, and "Undo this turn" (`session.undoTurn`), which shows the SDK's refusals (still running, a later turn changed the files, changed on disk, too large to keep a copy of) and turns the card to Undone; each document the turn created (Markdown, text, PDF, HTML, CSV, images, Office files) gets a card that opens it in the system's app, the path checked against the turn's record in main. The reply a run ended with gets Copy, Fork from here (a new session up to that reply) and its time. The session menu gains Fork from a message… (a dialog of the session's user messages; the new session ends before the one picked, whose text goes back into the box) and Compact; forks are new session files from `createBranchedSession`, opened next to the session they came from, which goes on as it was, as with Clone. While the context is compacted the composer says "Compacting context… new messages wait" with Cancel, and messages sent meanwhile wait in the queue (the SDK refuses them) and go out when it ends; while the SDK waits to retry a failed request it says "529 overloaded · retrying (2/3) in 4s" with Cancel retry. The transcript gets the compaction's summary row (Show summary), a retry line in place of the failed request's error (a reloaded session marks such errors "retried"), and system lines for a compaction that failed or was cancelled, a subagent or background command that ended, and stopped or failed runs. Custom messages show with their type; `!` commands run in the CLI show as command rows. The composer: ＋ with Attach files or images (Ctrl U, Cmd U on macOS), Plan, Goal (when the session has `/goal`), Skills and Prompt templates (each a list that puts the command in the box); Attach; `/` completion of Diffra Desktop's own commands (compact, fork, clone, copy, name, export, session, new, which run in the app as the CLI's own commands run in the CLI) and of the session's extension commands, prompt templates and skills, where Enter on a command sends it as in the CLI's editor and Tab only completes; `@` completion of the files and folders of the session's folder (`FileIndex.complete`, also on the new-session page from the workspace folder); attachments read in the window with the File API, so main never reads a path a window names: images up to 20 MB go as image content, text files up to 1 MB are written into the message as the CLI writes `@file` arguments, pasted images and files dropped anywhere on the window attach too, and a paste over 10 lines or 1,000 characters folds into a chip; "faux-think can't read images; it will see a placeholder" shows when the model does not take images. While a session starts the box takes a draft and says "Starting…", and the draft moves into the new session's box. Main opens files through an `openPath` option the e2e entry records. The e2e entry's faux model also answers `steps` (one call of each step kind), `delegate <task>` (a subagent), `think <topic>`, `code`, `flaky` (an overload, then an answer), a compaction's summary request and images; `DIFFRA_E2E_SLOW_START` makes sessions take two seconds to start.

Carry-over:

- C17 to C19 (proposed core prerequisites): until they are released, a reply has no list of the hooks that ran this turn ("Hooks · 4"), the desktop reads a command's exit code and timeout from the shell tool's text, and a subagent that hit its turn or time limit shows as done.
- S6 (done in S6): Open on a subagent row (the subagent view).
- S7 (done in S7): Review on the edited-files card and the "N files changed" pill over the composer open the Changes pane; until then the pill counts the run's edit and write steps and opens nothing.
- S10: a document a turn created opens in the Files pane's viewer instead of the system's app.
- S11: the Transcript detail control in Settings › General (S5 has the setting and its effect; until S11 it changes only through the `settings.setTranscriptDetail` request, which the e2e tests use); ＋ › MCP servers with their sign-in state, with the MCP page (the SDK gives hosts no MCP connection or sign-in state yet).
- Not built: the download progress in the startup state ("downloading ripgrep (62%)"; the SDK reports none, the box says "Starting…"), the "new" badge on a Write step (the step does not know whether the file existed; the turn's card marks new files), the hit count, size and search count facts on Search, Fetch and Web search rows (only in the tools' text), "waiting for approval" on the step an approval holds, and the elapsed time of a background subagent while it runs.
- Before S5 is done: on Windows and on the Mac with a real model, a turn with thinking at each detail level, a turn of edits undone with Undo this turn and a refusal (a later turn, a change on disk), a compaction from the session menu and from `/compact` with a message sent while it runs, a retry if the provider overloads, a fork from a reply and from a message, `/` and `@` completion, an image attached, pasted and dropped for a model that reads images and for one that does not, and highlighted code in a reply.

## S6 Right panel, Monitor, subagents, side task

Boards: 右侧面板 (frame, ＋ menu, pop-out, side task), 子智能体视图 · Monitor 面板, the Monitor tab on 会话主界面.

Core prerequisites: C7 (background commands in Monitor).

- Panel frame: tabs for open panes, ＋ menu with shortcuts, close, resize with per-pane width, pop-out window.
- `show_pane` desktop tool and the "opened by Diffra" dot.
- Monitor: goal, plan, environment, outputs, subagents, background commands, context and cost.
- Subagent transcript view; side task pane.

Built: a session's panel is state main keeps per session (`panel.ts`), in the session stream's snapshot and its `panel` events, so the session's windows and a popped-out panel stay in step; it starts shown with Monitor. Its tabs are the open panes, the one on screen with ×; ＋ lists every pane in the canvas's order with its shortcut (Ctrl, ⌘ on macOS), checked when open, the panes of S7 to S10 disabled, Plan with "no plan yet"; ⧉ moves the panel into a window of its own (`#panel=<id>`, titled with the pane and the session), and closing that window puts it back; Panel in the title bar shows and hides it (a popped-out panel's window closes); New window opens the session in its own window. The panel's left edge drags (or the arrow keys move it) to resize; each pane kind keeps its width for every session in the desktop store (`panel.widths`), which windows follow on the `settings` stream. The pane registry (`shared/panes.ts`: every kind, the built ones, the ones Diffra opens; `renderer/panel/panes.ts`: names, the ＋ menu's details, shortcuts and default widths) is where later slices add their panes. `show_pane` is a desktop-only tool in an inline extension the session host adds after the CLI's built-in ones (`desktop-tools.ts`, annotated read-only, so it never asks): it opens Monitor or Plan with a dot ("Opened by Diffra") that stays until the pane shows in a focused window or the user opens it; it shows the pane only when the panel shows none (hidden or empty), so it never replaces the pane the user reads, and it never moves or focuses a window. Monitor (`panel/Monitor`): Goal (the goal extension's status line), Plan (the latest plan and its approval; opens the Plan pane), Environment (the lines the session's turns changed and did not undo, Local or the worktree, and the branch from git, read again when a run ends), Outputs (the documents the turns made, which open in the system's app), Subagents (status and time; each opens its view; one in the background has Stop, which goes through the extensions' task stoppers as `task_stop` does), Background commands (C7: status, time or exit code, Output with the end of the command's output following it on an `output` stream, without terminal escapes and with progress lines as they ended, and Stop), Used (MCP servers and skills), Extensions (the other `setStatus` lines and `setWidget` lines, as plain text; the approval mode's status and the agents extension's widget, which the composer and Subagents show, are left out), and Context & cost (the context used of the window, the cost with the latest request's cache hits, cache warming with its next refresh and expected savings, where automatic compaction starts, and Compact now). Session info adds Tools and summaries to the costs and, for an open session, its cache warming with Change (Settings › Models & providers); its counts and costs now come from all the session's entries, as `/session`'s do. A subagent's view (`session/SubagentView`, from Open on its row or in Monitor) takes the transcript's place next to the panel: the session › the agent in the title with its state, Stop for one in the background and Back to the session; the task, its own tool calls as steps (live from the session's tool events with `parentToolCallId`, or from the `nestedCalls` record when read from the session file, a nested subagent's too) on a `subagent` stream (`subagents.ts`), and a foreground agent's answer; what was typed in the session's box comes back after it. The Plan pane (`panel/PlanPane`): the latest plan's title, its approval, its file with Edit file while this app run knows it (from its approval), its steps, the whole plan, and in plan mode what plan mode allows; the plan card's Open shows it. The side task (`side-task.ts`, `panel/SideTask`): the first question starts a second SDK session in memory from a copy of the session's branch, in the same folder, with read-only tools (read, grep, find, ls), no extensions, the fast model without thinking and settings in memory (no cache warming); its transcript streams through the transcript mapper on a `side` stream; each answer has Copy and Send to the main chat (a follow-up message with the question and the answer); Clear and closing its tab end it, and nothing is saved. A compaction's or branch summary's `<read-files>` and `<modified-files>` show as lists of the files read and modified under the summary. The title bar no longer shrinks when the transcript is long. The e2e entry's faux model also answers `bg <command>` (a background command), `show <pane>` and `delegate-bg <task>`, and skips the prompt patches the SDK appends when the tools change; its test extension sets a status and a widget (`/e2e-status`).

Carry-over:

- C20 to C25 (proposed core prerequisites): until they are released, Monitor's Goal is the goal extension's status line without the objective; a subagent's view shows no model or read-only fact, no text between its calls and no answer for a background agent, background agents never show as queued, and only background agents can be stopped on their own; Session info shows no re-billed cache and Monitor no split of the context into messages, tools and system; the Plan pane knows a plan's file only for plans this app run asked to approve, and its steps show no progress ("in progress 2/5", "stale"); the side task repeats the SDK's rule for the fast model.
- S7 (done in S7): Environment's "Commit or push…" and its changed lines opening Changes, the PR card in Monitor, and the Changes pane with its shortcut.
- S8 (done in S8): Output on a background command opens the command's read-only Terminal tab (S6 shows the output in Monitor); the Terminal pane with its shortcut.
- S9: Monitor's Browser section and the Browser pane with its shortcut. S10: the Files pane with its shortcut.
- S12: Monitor's Goal opens the goal.
- Not built: the ＋ menu's note that shortcuts change in keybindings.json (the desktop's shortcuts are not configurable; the keybinding editor is not built, design §1); a model menu for the side task (it shows the fast model, which `fastModel` in settings.json sets); the boards' "Lifetime" and "States" notes.
- Before S6 is done: on Windows and on the Mac with a real model, open, switch, close and resize panes and pop the panel out to a second monitor and back; let Diffra open a pane (`show_pane`); start a background command (a dev server), read its output and stop it; delegate to a subagent in the foreground and in the background, open both and stop the one in the background; approve a plan after editing its file from the Plan pane; ask the side task on the fast model and send an answer to the main chat; compare Context & cost and Session info with `/session` in the CLI.

## S7 Changes

Boards: Changes 面板.

- Scopes (last turn, uncommitted, unstaged, staged, branch vs main, one commit), file list, hunks, stage and revert.
- Inline comments sent to Diffra as one message.
- Commit dialog (message drafted when empty, include unstaged, commit, commit and push, commit and open PR), PR card with checks, the git and gh error states.

Built: the Changes pane (`panel/Changes`, `panel/ChangesDiff`) is in the pane registry with Ctrl Shift D (⌘ Shift D on macOS; the panes' shortcuts work in the session's windows and a popped-out panel), opens from ＋, from Review on a turn's card (Last turn for the latest turn's card, Uncommitted for older ones), from the pill over the composer while a run edits files, from Monitor › Environment (the changed lines, and Commit or push…, which opens the commit dialog too), and from `show_pane`, which Diffra may call after editing files (behind the pane on screen, with a dot, as in S6). git and gh run in main as child processes through a tool runner the app takes as an option (`tool-runner.ts`: a time limit, no console window, no terminal prompts, literal pathspecs, no optional index lock), never as agent tools, so they never wait for an approval. The git service (`git-service.ts`, reading git's output in `git-output.ts`) works in the repository the session's folder is in: Last turn (the files of the latest turn that changed files and was not undone, from the SDK's turn record, as their uncommitted diffs: C26), Uncommitted (HEAD against the working tree, new files included), Unstaged, Staged, Branch vs the default branch (origin's HEAD, else a local main or master; the commits since the merge base) and One commit… (the branch's latest 50, against the commit's first parent); each lists its files with their status, staging (the checkbox: staged, partly, not) and lines added and removed, up to 1,000 files; a file's diff shows whole hunks up to 2,000 lines, says when it is binary, too large (over 20,000 changed lines) or conflicted. A hunk is named by its content: every stage, unstage or revert reads the diff again and applies git's own hunk with `git apply`, so a hunk that changed is refused, never guessed; a partly staged file's hunks act under Unstaged and Staged. Files and hunks stage and unstage; Revert (a hunk, a file, all of a scope) asks first and deletes a new file git does not track; Stage all and Unstage all. Review comments are made by clicking a line number (Shift-click for a range), kept with the session in main (they show in every window and the popped-out panel, marked sent once sent), and Send comments to Diffra sends the unsent ones as one user message (after the run that goes on) with each comment's file, lines and code. The commit dialog (`dialogs/CommitDialog`): the message, or none and the fast model drafts it from the staged diff (or everything with Include unstaged) and the latest commit subjects (`commit-message.ts`, a side request like Explain's, not in the conversation); include the unstaged files; Commit, Commit and push, Commit and open PR, each step after the one before succeeded. Push goes to the upstream, or to origin (or the only remote) as the new upstream; Push in the pane's footer pushes commits made before. Pull requests go through gh (`github.ts`): `gh pr create --fill` from the branch into the default branch (an existing one is shown instead), and the PR card in Changes and in Monitor › Environment (number, title, checks passed of all, the failing ones with what a commit status says about itself, approvals, Ask Diffra to fix, Merge… once every check passed with squash, merge or rebase, Open on GitHub), read when it shows and when a run ends, and every 30 s while checks run and a window shows it. What a commit, push or pull request did shows as one note; each failure as a note of its own as the board has them: no git (Get Git), not a repository (Create a repository), unknown author (Set name and email…, saved in the repository's config), nothing to commit, conflicts and a merge or rebase in progress, a hook that stopped the commit (its output, Ask Diffra to fix), detached HEAD, no remote (Add remote…, then the push goes again), a push rejected because the remote moved, gh missing (Get gh) or signed out (Copy gh auth login), and any other git or gh failure with its output, Copy the git error and Ask Diffra to fix. The e2e entry runs git for real in the tests' temporary repositories (a bare repository is the remote) and answers gh itself (sign-in status, `pr create`, `pr view` with one failing check of four, `pr merge`; `DIFFRA_E2E_GH` or `diffraE2eGh.mode` makes it missing or signed out), and its faux model drafts "feat: list done todos". The e2e launcher gives the app a temporary folder of its own (TEMP, TMP and TMPDIR in the test's folder, so the SDK's background command logs go with it) and a git config of its own (`GIT_CONFIG_GLOBAL`, `GIT_CONFIG_NOSYSTEM`).

Carry-over:

- C25 to C27 (proposed core prerequisites): until they are released, a commit message's draft repeats the SDK's rule for the fast model; Last turn shows the uncommitted diffs of the files the last turn changed (so a file the turn changed is left out once it is committed, an earlier uncommitted change of the file shows with it, and a folder outside git has no Last turn); and the review comments' message shows as its text, not as the board's card.
- S8 (done in S8): "Open a terminal with gh auth login" when gh is signed out (S7 copies the command).
- S10: Open in editor in a file's header, with the external editor setting; S7 leaves it out because opening a source file with the system's default app can run it (a `.js` file opens in Windows Script Host).
- Not built: a check run's own text on the PR card (gh gives check runs no description; a commit status shows its description), watching the repository for changes (the pane reads it again when it shows, the window gains focus, Diffra edits a file, a run or turn ends and after each action), and review comments that outlive the app run.
- The unit tests of background commands (session-host) still leave the SDK's `diffra-bash-background-*.log` in the system temp folder; only the e2e app has a temp folder of its own.
- macOS: an app opened from the Finder gets a short PATH (`/usr/bin:/bin:/usr/sbin:/sbin`), so a gh (or git) installed with Homebrew shows as not installed, and sessions' commands miss it too. Reading the login shell's PATH at start is app-wide work for the manual run on the Mac to confirm and a later slice to do.
- Before S7 is done: on Windows and on the Mac with a real model, real git and a real gh signed in to a test repository: review a turn in every scope, stage and revert a hunk and a file, comment on lines and send them, commit with a drafted message (on the real fast model), commit and push to a new upstream, commit and open a PR, watch its checks run and fail, Ask Diffra to fix, merge it; and reach the error states with real tools (gh signed out and not installed, no remote, a push rejected, a failing pre-commit hook, a merge conflict, no author name).

## S8 Terminal

Boards: 右侧面板 (Terminal).

Core prerequisites: C7.

- TerminalService with `node-pty` and xterm.js; tabs per session in the session's folder and shell; send selection to chat.
- `terminal_read` and `terminal_run` desktop tools; read-only tabs for background commands.

Built: the Terminal pane (`panel/Terminal`) is in the pane registry with Ctrl backtick (⌘ backtick on macOS) and the ＋ menu; opening it opens a shell when the session has none. Each session's tabs are state main keeps (`terminal-service.ts`, one TerminalService per session, in the session snapshot and its `terminals` events), so the session's windows and a popped-out panel show the same tabs; a tab is a shell named after its program and a number ("bash 1", "pwsh 2"), or a background command's output, named after the command and read-only. Shells run in node-pty pseudoterminals (ConPTY on Windows) in the session's folder: on Windows Git Bash as the bash tool finds it (the SDK's `getShellConfig` with the user's `shellPath`) or PowerShell (`getPowerShellConfig`, PowerShell 7 when installed), on macOS the login shell (`$SHELL -l`); ＋ opens the session's shell (Git Bash when there is one), the shell menu ("Git Bash ▾") another. Main keeps the end of each shell's output (512 KB, cut at a line start) for windows that open the tab later and streams the rest on a `terminal` stream; windows show it with xterm.js 6 (DOM renderer, fit addon, the canvas tokens as its 16 colors in light and dark, the bundled JetBrains Mono), send keys and pasted text with `terminal.write` and their size with `terminal.resize`. Copy and paste: on Windows Ctrl C copies when text is selected (else it interrupts), Ctrl Shift C copies, Ctrl V and Ctrl Shift V paste; on macOS ⌘ C and ⌘ V through the Edit menu. A shell that exits keeps its tab with a faint "[The shell exited with code N]" and takes no input; × on the tab shown ends its shell (or closes a command's tab, which keeps the command running). Clear clears the screen in every window and what main keeps (the prompt's line stays). Send selection to chat sends the selected text to the session as a message ("From the terminal bash 1:" and the text as a code block), after the run that goes on, as the side task's Send to the main chat does. Tabs end with their session (closing or deleting it) and with the app; closing a window does not end them, as it does not end sessions. Main also parses each shell's output with xterm.js without a display (`terminal-screen.ts`), so the desktop tools read the screen a window shows. `terminal_read` (read-only, never asks) reads a tab's last lines (40 unless asked, by the tab's name) or lists the tabs; `terminal_run` types one command line into the tab named or into a new tab with the session's shell, shows the Terminal pane as `show_pane` does (behind the pane on screen, with a dot; its tab shows unless the user has the pane on screen, and gets a dot until seen), and waits until the shell's prompt is back (the cursor on a later row that reads as the prompt before the echoed command), the shell exits, its timeout passes (30 s unless asked, at most 600) or the run is stopped; it returns what the command printed, without the prompt's own lines (Git Bash's), streams it into its step meanwhile, and leaves a command that still runs running. `terminal_run` is not read-only, so the session's approval mode decides about it: Ask asks, Auto-approve asks the classifier, plan mode blocks it, Full access runs it (C28). The transcript names both steps ("Read terminal · bash 1 · last 40 lines", "Command · in bash 2 · git push"). Background commands get a read-only tab when they start (with a dot), and Output in Monitor opens the Terminal pane at the command's tab, opening it again when it was closed (Monitor no longer shows the output inline). When gh is signed out, the Changes pane's note opens a new tab that runs `gh auth login`. The e2e entry's faux model also answers `term-run <command>`, `term-read <tab>` and `term-list`; its terminal tabs get a home folder of their own in the test's folder (no shell reads the user's profile), and the gh sign-in terminal runs a fake gh script there instead of gh.

Carry-over:

- C28 (proposed core prerequisite): until it is released, `terminal_run` asks as an unknown tool (its arguments as JSON, "Always allow terminal_run" for the rest of the session), plan mode blocks it even for a read-only command, and Auto-approve has the classifier review every call.
- S14: packaging node-pty 1.1.0. It loads its N-API prebuilds (`prebuilds/<platform>-<arch>/`, no rebuild for Electron), which must stay outside the asar archive (`asarUnpack` for `node_modules/node-pty/**`: `pty.node`, `conpty.node`, `conpty_console_list.node`, `conpty/conpty.dll` and `OpenConsole.exe`, `winpty.dll`, `winpty-agent.exe`, and on macOS `spawn-helper`, which must keep its execute bit); electron-builder must not rebuild it from source (`npmRebuild: false`, or check that it keeps the prebuilds), and on the Mac `spawn-helper` and the `.node` files are signed for notarization. node-pty's install scripts only check for the prebuilds (and copy `conpty.dll` into `build/Release/conpty`); they compile nothing.
- Not built: the board's "← run by Diffra" mark on the command line Diffra typed into a tab; stopping a tab as a tool for Diffra (the board's "list and stop tabs": `terminal_read` lists, design §8 has no third tool; Diffra stops its background commands with `task_stop`); `terminal_run` reports no exit code (it reads the prompt, no shell integration); a prompt that changes after each command (a clock, a right-side prompt) makes `terminal_run` wait until its timeout, and Git Bash's prompt lines stay in the output after a `cd` changed them; the shell menu opens a tab with the shell picked rather than changing the shell ＋ opens; tabs do not survive the app (their shells end with it).
- On Windows node-pty prints "AttachConsole failed" from its helper process to the app's console when a tab whose shell already ended is closed; it is harmless (the tab's processes are gone) and comes from node-pty.
- The e2e tests open Git Bash (or PowerShell where Git Bash is missing, which would load the user's PowerShell profile); they never open a PowerShell tab on purpose.
- Before S8 is done: on Windows and on the Mac, open the Terminal pane with Ctrl backtick and ⌘ backtick (macOS uses ⌘ backtick to switch windows: check that the pane opens), Git Bash and PowerShell tabs (also with a `shellPath` setting) and zsh on the Mac, a full-screen program (vim, htop), resizing and popping the panel out, copy and paste with the keys of each platform, Chinese input through the IME, a long fast output (`npm install`), Send selection to chat, Clear; with a real model, `terminal_run` in Ask, Auto-approve and Full access and in a tab the user named, a dev server that runs past the timeout and `terminal_read` of it later, a background command's tab from Monitor, `gh auth login` with a real gh signed out, and quitting, closing and deleting sessions while shells run (no shell is left behind).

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
