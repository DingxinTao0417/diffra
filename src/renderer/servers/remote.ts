// What windows show of a workspace on an SSH server: its machine from the servers view (name, state), where it is
// (`user@host:/path`), and the folder to show in place of its local stand-in.
import type { Workspace } from "../../shared/ipc.ts";
import type { ConnectionState, ServersView, WorkspaceRemote } from "../../shared/servers.ts";

/** A remote workspace's machine as the servers view has it; null when the server was removed. */
export interface RemoteMachine {
	name: string;
	state: ConnectionState;
	/** `user@host`. */
	address: string;
}

/** The machine a remote workspace lives on, from the servers view. */
export function remoteMachine(view: ServersView | null, remote: WorkspaceRemote): RemoteMachine | null {
	if (!view) return null;
	const server = view.servers.find(({ id }) => id === remote.machineId);
	if (!server) return null;
	const address =
		server.address?.replace(/:\d+$/, "") ?? (server.spec.kind === "alias" ? server.spec.alias : server.name);
	return { name: server.name, state: server.state, address };
}

/** Where a remote workspace is: `user@host:/path`. */
export function remoteLabel(remote: WorkspaceRemote, machine: RemoteMachine | null): string {
	return `${machine?.address ?? remote.machineId}:${remote.path}`;
}

/** The folder a workspace shows: the folder on its machine for a remote one, else its own. */
export function workspaceFolder(workspace: Workspace): string {
	return workspace.remote?.path ?? workspace.folder;
}
