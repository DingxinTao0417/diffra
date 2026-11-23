// The sidebar: New session, then each workspace with the sessions open in it and their state.
import type { SessionSummary, WorkspacesSnapshot } from "../../shared/ipc.ts";
import { useT } from "../i18n.tsx";

/** What the main card shows. A home page with a workspace id starts its session there. */
export type View = { kind: "home"; workspaceId: string | null } | { kind: "session"; sessionId: string };

export function Sidebar({
	workspaces,
	view,
	onNavigate,
}: {
	workspaces: WorkspacesSnapshot | null;
	view: View;
	onNavigate: (view: View) => void;
}) {
	const t = useT();
	const current = view.kind === "session" ? view.sessionId : null;
	return (
		<nav className="side" aria-label={t("sidebar.label")}>
			<div className="side-top">
				<div className="brand">
					<span className="logo" aria-hidden="true" />
					Diffra
				</div>
				<button
					type="button"
					className="btn primary block"
					onClick={() => onNavigate({ kind: "home", workspaceId: null })}
				>
					{t("sidebar.newSession")}
				</button>
			</div>
			<div className="side-scroll">
				{workspaces?.workspaces.length === 0 && <p className="side-empty">{t("sidebar.empty")}</p>}
				{workspaces?.workspaces.map((workspace) => (
					<section className="grp" key={workspace.id} aria-label={workspace.name}>
						<div className="grp-h">
							<span className="ws" aria-hidden="true">
								{workspace.name.slice(0, 1).toUpperCase()}
							</span>
							<span className="grp-name ell" title={workspace.folder}>
								{workspace.name}
							</span>
							<button
								type="button"
								className="btn ghost sm icon"
								aria-label={t("sidebar.newSessionIn", { name: workspace.name })}
								onClick={() => onNavigate({ kind: "home", workspaceId: workspace.id })}
							>
								＋
							</button>
						</div>
						{workspaces.sessions
							.filter((session) => session.workspaceId === workspace.id)
							.map((session) => (
								<button
									type="button"
									key={session.id}
									className={session.id === current ? "sess on" : "sess"}
									aria-current={session.id === current ? "page" : undefined}
									onClick={() => onNavigate({ kind: "session", sessionId: session.id })}
								>
									<StateMark session={session} />
									<span className="grow ell">{session.title ?? t("session.untitled")}</span>
								</button>
							))}
					</section>
				))}
			</div>
		</nav>
	);
}

function StateMark({ session }: { session: SessionSummary }) {
	const t = useT();
	switch (session.state) {
		case "running":
			return <span className="spin" role="img" aria-label={t("sidebar.running")} />;
		case "failed":
			return <span className="dot err" role="img" aria-label={t("sidebar.failed")} />;
		case "idle":
			return <span className="dot hollow" aria-hidden="true" />;
	}
}
