# Diffra Desktop

Desktop app (Windows and macOS) for the [Diffra](https://github.com/DingxinTao0417/diffra-cli) coding agent. It runs Diffra sessions in-process through the `@diffra-ai/cli` SDK and gives them a desktop interface: workspaces and sessions, a transcript, a decision area for approvals and questions, and a right panel with Monitor, Changes, Terminal, Browser, Files, Plan and Side task.

Status: the first release, 0.1.0, is built for Windows and not published yet. Slices S0 (window frame), S1 (first session: run a session, steer, queue and stop), S2 (workspaces and sessions: the sidebar, search, trust, session menu, export and import, worktrees), S3 (sign-in and models: the model menu, thinking levels, the default model, sign-in for every provider, custom providers, Settings › Models & providers), S4 (decision area: approvals with diffs and Explain, the agent's questions, plan approval, extension dialogs, approval tiers and plan mode in the composer, Settings › Permissions & sandbox), S5 (transcript and composer: named steps, subagents, thinking and the detail levels, highlighted code, Undo this turn, forks, compaction and retries, `/` and `@` completion, attachments), S6 (the right panel: panes with their own widths, pop-out, panes Diffra opens; Monitor with background commands, subagents, extension statuses and context and cost; the subagent view, the Plan pane and the side task), S7 (Changes: scopes, hunks to stage and revert, review comments for Diffra, commit with a drafted message, push and pull requests with their checks through git and gh), S8 (Terminal: shell tabs in the session's folder with Git Bash, PowerShell or the login shell, read-only tabs for background commands, send selection to chat, and Diffra's `terminal_read` and `terminal_run`), S9 (Browser: tabs in the browser's own profile with the console and network, dev servers from `.diffra/launch.json`, browsing data, and Diffra's browser tools with take over, site approval and the stop at sign-in pages), S10 (Files: the session's folder as a tree with git's status, name search, a read-only viewer with highlighting, images and PDFs, files opened at a line from the transcript and by Diffra, Mention, Reveal and Open in the external editor), S11 (the settings pages: General, Appearance, Archived sessions, Project trust, Subagents, Memory, Worktrees & LSP and Instruction files, User and Project scope, search over every page's fields, the interface language and the browser's always-allowed sites; Extensions with packages to install, update, remove and choose resources of, built-in extensions, skills, prompt templates and the extensions' issues; MCP servers with their tools, sign-in, logs and per-project disable, also in the composer's ＋ menu; and Hooks), S12 (session tools: the session tree with filters, labels and branch summaries, the goal bar with its states and the goal dialog, and loops from New loop with Monitor's Loops), S13 (the app shell and support: the tray with what waits and runs, keep running in the tray or quit with the last window, start at login, the question before quitting while runs, goals or loops go on, notifications for finished runs, the first-run setup in seven steps, Report a problem with the whole report shown before it is sent, About & updates with auto-update from update.diffra.dev, and the login shell's PATH on macOS), and S14 (release: the electron-builder configuration, the Windows installer, the macOS build's configuration for signing and notarization, the release script that uploads to update.diffra.dev, and the download page) are built; [docs/slices.md](docs/slices.md) lists what each slice covers and what is left.

## Documents

- [docs/design.md](docs/design.md): architecture, IPC, data, panes, packaging and release.
- [docs/slices.md](docs/slices.md): the build plan, slice by slice, and the diffra-cli changes each slice needs.
- [AGENTS.md](AGENTS.md): rules for working in this repository.

## Development

Requirements: Node.js 22.19 or newer, npm, Git. macOS builds need a Mac with Xcode command line tools.

```sh
npm install
npm run dev
```

Electron downloads its binary for your platform the first time it runs; `node node_modules/electron/install.js` fetches it ahead of time.

| Command | What it does |
|---|---|
| `npm run dev` | Run the app with hot reload |
| `npm run check` | Biome and TypeScript |
| `npm test` | Unit tests |
| `npm run test:e2e` | End-to-end tests against the built app, with the faux model |
| `npm run dist:win` | Build the Windows installer (on Windows) |
| `npm run dist:mac` | Build, sign and notarize the macOS app (on a Mac) |
| `npm run release:win` / `release:mac` | Upload a built release to update.diffra.dev ([AGENTS.md](AGENTS.md) › Releasing) |
