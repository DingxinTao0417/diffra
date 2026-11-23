// The window frame: window bar on top, sidebar and the inset main card below it; the card shows the home
// page or one session.
import { useState } from "react";
import type { AppInfo, WindowState } from "../shared/ipc.ts";
import { Home } from "./session/Home.tsx";
import { SessionView } from "./session/SessionView.tsx";
import { Sidebar, type View } from "./sidebar/Sidebar.tsx";
import { useWorkspaces } from "./streams.ts";
import { WindowBar } from "./WindowBar.tsx";

export function Shell({ info, windowState }: { info: AppInfo; windowState: WindowState }) {
	const [sidebarOpen, setSidebarOpen] = useState(true);
	const [view, setView] = useState<View>({ kind: "home", workspaceId: null });
	const workspaces = useWorkspaces();
	const session = view.kind === "session" ? workspaces?.sessions.find(({ id }) => id === view.sessionId) : undefined;
	return (
		<div className="app" lang={info.language}>
			<WindowBar
				platform={info.platform}
				windowState={windowState}
				onToggleSidebar={() => setSidebarOpen((open) => !open)}
			/>
			<div className="shell">
				{sidebarOpen && <Sidebar workspaces={workspaces} view={view} onNavigate={setView} />}
				<main className="card">
					{session && workspaces ? (
						<SessionView
							key={session.id}
							summary={session}
							workspace={workspaces.workspaces.find(({ id }) => id === session.workspaceId)}
						/>
					) : (
						<Home
							workspaces={workspaces?.workspaces ?? []}
							workspaceId={view.kind === "home" ? view.workspaceId : null}
							onStarted={(sessionId) => setView({ kind: "session", sessionId })}
						/>
					)}
				</main>
			</div>
		</div>
	);
}
