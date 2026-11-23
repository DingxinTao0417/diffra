// A workspace's icon: its letter or symbol on its color.
import type { Workspace } from "../../shared/ipc.ts";

export function WorkspaceIcon({ workspace }: { workspace: Pick<Workspace, "icon" | "color"> }) {
	return (
		<span className="ws" style={{ background: workspace.color }} aria-hidden="true">
			{workspace.icon}
		</span>
	);
}
