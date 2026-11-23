# Diffra Desktop: Development Rules

Diffra Desktop is the Electron app for the Diffra coding agent. The agent itself lives in [diffra-cli](https://github.com/DingxinTao0417/diffra-cli) and is used here through its SDK (`@diffra-ai/cli`). Read `docs/design.md` before changing architecture and `docs/slices.md` before starting a slice.

## Conversational Style

- Keep answers short and concise. Technical prose only, no filler, no emojis in commits, issues, PR comments or code.
- When the user asks a question, answer it first before making edits or running implementation commands.
- Explain non-trivial designs as: problem, concrete example or short trace, then solution.

## Code Quality

- Read files in full before wide-ranging changes or edits to files you have not fully inspected.
- No `any` unless absolutely necessary. Tagged unions (a `kind` field) for every state and result; never tell union members apart with `in`.
- No runtime checks of values whose types TypeScript already guarantees. Validate only at trust boundaries: IPC messages arriving in the main process, files read from disk, network responses, and extension or SDK input whose type is `unknown`.
- Top-level imports only: no `await import()`, no `import("pkg").Type`.
- Inline single-line helpers that have only one call site.
- Check `node_modules` for library types and APIs; don't guess. For `@diffra-ai/cli`, read its exported declarations or the diffra-cli source at the pinned version.
- Every platform feature works on Windows and macOS. Linux is not a target, but don't break it on purpose.
- Write code that looks like the code around it. Comments explain a non-obvious why, never what the next line does.
- Always ask before removing functionality or code that appears intentional.

## Electron Security

- Every app window: `contextIsolation: true`, `sandbox: true`, `nodeIntegration: false`, a strict CSP, no remote content.
- The renderer reaches the system only through the typed API the preload script exposes. It never gets `fs`, `child_process`, `ipcRenderer` itself, or the SDK.
- The main process validates every IPC payload against its declared type before acting on it.
- External links open with `shell.openExternal` only for `http:` and `https:` URLs.
- The Browser pane runs in its own persistent session partition, separate from app windows, with site approval as designed. Diffra never types passwords or one-time codes into it.
- Never log or print credentials, tokens or file contents that may hold secrets.

## Where Changes Belong

- Agent behaviour (tools, approval, sessions, compaction, extensions API) belongs in diffra-cli. Desktop-only tools (browser, terminal, open pane) are desktop extensions registered through the SDK in this repo.
- This repo pins an exact published `@diffra-ai/cli` version. To develop both at once, link a local diffra-cli build with `npm link` on your machine; never commit a `file:` or `link:` dependency.
- A slice that needs a diffra-cli change lists it under "Core prerequisites" in `docs/slices.md`; the slice starts after that change is released.

## Dependencies

- Direct dependencies are pinned to exact versions. Treat dependency and lockfile changes as reviewed code.
- The user installs, removes and upgrades dependencies. State the package manager command and the reason; run it only when the user says so.
- Electron and native modules (for example the terminal's pty) need install scripts. Name each package that needs one before it is added.

## Commands

- `npm run check`: Biome and TypeScript. Run after code changes and fix every error, warning and info.
- `npm test`: unit tests (Vitest) for main-process and shared code.
- `npm run test:e2e`: Playwright against the built Electron app with the diffra-cli faux provider. No real provider keys or paid tokens in tests.
- `npm run dev`: run the app with hot reload.
- `npm run dist:win` / `npm run dist:mac`: build installers locally with electron-builder. Windows builds run on Windows, macOS builds (and notarization) on a Mac.
- `npm run release:win` / `npm run release:mac`: upload a built release to update.diffra.dev (see Releasing; ask first).
- If you create or modify a test file, run it and iterate until it passes.
- For ad-hoc scripts, write them to a temp file, run, and remove when done.

## Interface Changes

- The design canvas is the spec for screens; `docs/design.md` maps each board to its module.
- A UI change is verified by running the affected flow in the app (normal path and the relevant edge states). Type checks and unit tests do not replace that. Say plainly what was and was not exercised.
- All user-facing strings go through the string tables (`zh-CN` and `en`); none are hard-coded in components.

## Git

- Never commit unless the user asks. Never push, tag or upload a release without asking first.
- Only commit files you changed in this session. Stage explicit paths (`git add <path>`); never `git add -A` or `git add .`. Run `git status` before committing.
- Message format: `{feat,fix,docs,chore,test}: <message>`, informative and concise.
- Never run `git reset --hard`, `git checkout .`, `git clean -fd`, `git stash`, `git commit --no-verify`, or force push.

## Website

- `website/` is the diffra.dev site: static pages built by `website/build.mjs` from `src/layout.html`, `src/pages/` and the `zh-CN` and `en` string tables. Chinese is served at `/`, English under `/en/`. No dependencies.
- `npm run site:build` writes `website/dist/`; check it in a browser at desktop and phone width, in light and dark, before deploying.
- `npm run site:deploy` uploads it over SSH and swaps it in. It reads the server from `DIFFRA_DEPLOY_*` environment variables. Deploying changes a public site: ask first.

## Releasing

Releases are built and uploaded from the user's machines, not CI: the Windows installer on Windows, the macOS builds on the user's Mac (signed and notarized there). `electron-builder.ts` is the packaging configuration, `scripts/release.ts` the upload, design §11 the reasons. Uploading and deploying change public servers: an agent asks first, every time. In order:

1. Version (the agent, when asked): set the version in `package.json` and at the top of `package-lock.json` (`npm version X.Y.Z --no-git-tag-version --ignore-scripts`) and commit `chore: release vX.Y.Z`. The update metadata and the download page take it from there.
2. Windows build (on Windows; the agent may run it): `npm run dist:win` writes `release/Diffra-Setup-X.Y.Z.exe`, its `.blockmap`, `latest.yml` and `release/win-unpacked/`. It packages the Electron in `node_modules`; on a machine that never built, electron-builder downloads NSIS from its GitHub releases, checked against its checksums. Then start `release/win-unpacked/Diffra.exe` with a temporary `--user-data-dir`, `DIFFRA_CODING_AGENT_DIR`, home and temp folder, without credential variables and with `DIFFRA_OFFLINE=1`: it starts, About shows X.Y.Z, a terminal tab works, it quits cleanly. Never run the installer for this.
3. macOS build (the user, on the Mac): the Developer ID Application certificate in the keychain (or `CSC_LINK` and `CSC_KEY_PASSWORD`), and notarization credentials in the environment: `APPLE_API_KEY` (the .p8 file), `APPLE_API_KEY_ID` and `APPLE_API_ISSUER`, or `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD` and `APPLE_TEAM_ID`, or `APPLE_KEYCHAIN_PROFILE`. Then `npm run dist:mac`: the dmg and zip for arm64 and x64, their blockmaps and `latest-mac.yml`. It stops without notarization credentials and fails unsigned; the log must say `notarization successful` for both architectures.
4. Upload (the user, or the agent after asking): set `DIFFRA_DEPLOY_HOST` and `DIFFRA_DEPLOY_USER` (and `DIFFRA_DEPLOY_PORT`, `DIFFRA_DEPLOY_KEY`, `DIFFRA_UPDATE_DIR` when they differ from the defaults in the script's header). `npm run release:win -- --dry-run` prints the files, the staging folder and the commands without connecting; show it, ask, then `npm run release:win` on Windows and `npm run release:mac` on the Mac. Earlier versions stay on the server: differential updates read them.
5. Website (the user, or the agent after asking): after both uploads, `npm run site:build`, check the download page as the Website section says, then `npm run site:deploy`.
6. Update check (the user, on Windows and on the Mac): with the previous version installed, About & updates › Check now finds X.Y.Z, downloads it and installs it on Restart to update.
7. Tag (the user, or the agent after asking): `git tag vX.Y.Z`, pushed with the release commit.
