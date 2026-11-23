// A window a session's panel was popped out into, for a second monitor: a bar that names the pane and the
// session, and the panel, in step with the session's window. Closing the window puts the panel back.
import { useEffect, useMemo, useState } from "react";
import type { AppInfo, WindowState } from "../shared/ipc.ts";
import { useT } from "./i18n.tsx";
import { Panel, type PanelHost, usePaneShortcuts } from "./panel/Panel.tsx";
import { PANE_INFO } from "./panel/panes.ts";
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
	const active = snapshot?.panel.active ?? null;
	const title = [active && t(PANE_INFO[active].label), summary?.title ?? t("session.untitled")]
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
	const host = useMemo<PanelHost>(
		() => ({
			report: (failure) => setError(failure instanceof Error ? failure.message : String(failure)),
			openAgent: null,
		}),
		[],
	);
	usePaneShortcuts(shown, host.report);

	const classes = ["winbar", `platform-${info.platform}`];
	if (!windowState.focused) classes.push("unfocused");
	if (windowState.fullscreen) classes.push("fullscreen");
	return (
		<div className="app" lang={info.language}>
			<header className={classes.join(" ")}>
				<span className="winbar-title ell">{title}</span>
			</header>
			<div className="shell">
				<main className="card">
					{snapshot && (
						<Panel
							placement="window"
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
	);
}
