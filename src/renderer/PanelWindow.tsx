// A window a session's panel was popped out into, for a second monitor: a bar that names the tab shown and the
// session, and the panel, in step with the session's window. Closing the window puts the panel back. Its file links
// open in tabs of the panel, and a file's Mention goes to the session's message box in the other windows.
import { useCallback, useEffect, useMemo, useState } from "react";
import type { FileReference } from "../shared/files.ts";
import type { AppInfo, WindowState } from "../shared/ipc.ts";
import { activeTab } from "../shared/panes.ts";
import { useT } from "./i18n.tsx";
import { Panel, type PanelHost, tabTitle, usePaneShortcuts } from "./panel/Panel.tsx";
import { request } from "./request.ts";
import { FileLinks } from "./session/file-links.ts";
import { useSession, useWorkspaces } from "./streams.ts";

export function PanelWindow({
	info,
	windowState,
	sessionId,
}: {
	info: AppInfo;
	windowState: WindowState;
	sessionId: string;
}) {
	const t = useT();
	// The session the panel belongs to; it changes when the session's runtime moves to another session.
	const [shown, setShown] = useState(sessionId);
	const snapshot = useSession(shown);
	const workspaces = useWorkspaces();
	const [error, setError] = useState<string | null>(null);
	const summary = workspaces?.sessions.find(({ id }) => id === shown);
	const workspace = workspaces?.workspaces.find(({ id }) => id === summary?.workspaceId);
	const active = snapshot ? activeTab(snapshot.panel) : null;
	const title = [active && snapshot && tabTitle(active, snapshot, t), summary?.title ?? t("session.untitled")]
		.filter(Boolean)
		.join(" · ");
	const movedTo = snapshot?.movedTo ?? null;

	useEffect(() => {
		if (movedTo) setShown(movedTo);
	}, [movedTo]);

	useEffect(() => {
		document.title = title;
	}, [title]);

	// A popped-out panel has no transcript next to it to open a subagent in.
	const report = useCallback(
		(failure: unknown) => setError(failure instanceof Error ? failure.message : String(failure)),
		[],
	);
	const host = useMemo<PanelHost>(
		() => ({
			report,
			openAgent: null,
			mention: (text) => {
				request("session.mention", { sessionId: shown, text }).catch(report);
			},
		}),
		[report, shown],
	);
	usePaneShortcuts(shown, host.report);
	const openFile = useCallback(
		(reference: FileReference) => {
			request("files.open", { sessionId: shown, path: reference.path, lines: reference.lines }).catch(host.report);
		},
		[shown, host],
	);

	const classes = ["winbar", `platform-${info.platform}`];
	if (!windowState.focused) classes.push("unfocused");
	if (windowState.fullscreen) classes.push("fullscreen");
	return (
		<FileLinks.Provider value={openFile}>
			<div className={`app platform-${info.platform}`} data-side="window" lang={info.language}>
				<header className={classes.join(" ")}>
					<span className="winbar-title ell">{title}</span>
				</header>
				<div className="shell">
					<main className="card">
						{snapshot && (
							<Panel
								placement="window"
								cover={null}
								sessionId={shown}
								snapshot={snapshot}
								summary={summary}
								workspace={workspace}
								host={host}
							/>
						)}
					</main>
				</div>
				{error && (
					<div className="toast" role="alert">
						<span className="grow">{error}</span>
						<button type="button" className="btn ghost sm" onClick={() => setError(null)}>
							{t("common.dismiss")}
						</button>
					</div>
				)}
			</div>
		</FileLinks.Provider>
	);
}
