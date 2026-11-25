// The path mapping of sessions on an SSH server or a WSL distro, in one place. The SDK takes a session's folder as a
// local path and resolves every tool path against it with this machine's rules (on Windows `/home/u/p` becomes
// `D:\home\u\p`, `/c/x` becomes `C:\x`, `~` the local home), and it needs that folder to exist locally. So a remote
// workspace has a local folder that stands for it: `<root>/<machine>/<the remote folder's parts>`, an empty folder in
// the app's data that nothing writes to, mirroring the remote path below its machine's root. Tools get the model's
// paths as paths relative to the session's folder (`toolPath`), which the SDK resolves inside the mirror, and their
// operations turn the local path back into the remote one (`toRemote`): the same depth on both sides, so `..` means
// the same, and nothing the model names ever points at a real local file.
import { mkdirSync } from "node:fs";
import { isAbsolute, join, posix, relative, sep } from "node:path";
import type { WorkspaceMachine } from "../shared/servers.ts";

// What the SDK's tools read as spaces (normalizePath's `normalizeUnicodeSpaces`), read the same way here.
const UNICODE_SPACES = /[\u00A0\u2000-\u200A\u202F\u205F\u3000]/g;
// Names Windows cannot hold in a folder's name: the stand-in folder is made from the remote folder's names.
const WINDOWS_INVALID = /[<>:"|?*]|[. ]$|^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i;

/** The local folder of one machine's stand-in folders. */
export function machineRoot(root: string, machine: WorkspaceMachine): string {
	return join(root, machineKey(machine));
}

/**
 * Where the sessions of a machine are kept: in the sessions folder, apart from the CLI's own (`remote/<machine>`, which
 * the CLI does not list), since only this app can run their tools.
 */
export function remoteSessionDir(sessionsRoot: string, machine: WorkspaceMachine): string {
	return join(sessionsRoot, "remote", machineKey(machine));
}

// A machine's name in local folder names: a server's id, or the distro's name.
function machineKey(machine: WorkspaceMachine): string {
	return machine.kind === "ssh" ? machine.serverId : `wsl-${machine.distro}`;
}

/**
 * Makes the local folder that stands for `path` on a machine, and returns it. Refuses a folder this machine cannot
 * mirror (on Windows, a name with `:` or a trailing dot).
 */
export function makeLocalFolder(machineFolder: string, path: string, platform: NodeJS.Platform): string {
	const parts = posix.normalize(path).split("/").filter(Boolean);
	if (platform === "win32" && parts.some((part) => WINDOWS_INVALID.test(part))) {
		throw new Error(`${path} has a name Windows cannot hold, so it cannot be a workspace on this machine.`);
	}
	const local = join(machineFolder, ...parts);
	mkdirSync(local, { recursive: true });
	return local;
}

/** One remote session's paths: its machine's local root, the remote folder and the local folder that mirrors it. */
export class RemotePaths {
	readonly root: string;
	readonly remoteCwd: string;
	readonly localCwd: string;

	constructor(root: string, remoteCwd: string) {
		this.root = root;
		this.remoteCwd = posix.normalize(remoteCwd);
		this.localCwd = join(root, ...this.remoteCwd.split("/").filter(Boolean));
	}

	/** The remote path a local path of the mirror stands for; throws for a path outside it. */
	toRemote(local: string): string {
		const inside = relative(this.root, local);
		if (inside.startsWith("..") || isAbsolute(inside)) throw new Error(`${local} is not a path of this machine.`);
		return `/${inside.split(sep).join("/")}`.replace(/\/$/, "") || "/";
	}

	/**
	 * A path the model gave a tool, as the path relative to the session's folder the SDK resolves inside the mirror:
	 * `~` is the remote home, `/x` a remote path, and a local path of the mirror (the SDK's own) what it stands for.
	 */
	toolPath(input: string, home: string): string {
		const named = input.replace(UNICODE_SPACES, " ").replace(/^@/, "");
		return posix.relative(this.remoteCwd, this.absolute(named, home)) || ".";
	}

	/** A path the model gave, as the absolute remote path it names. */
	absolute(named: string, home: string): string {
		if (named === "~") return home;
		if (named.startsWith("~/")) return posix.join(home, named.slice(2));
		if (isAbsolute(named) && !named.startsWith("/")) return this.toRemote(named);
		if (named.startsWith(this.root)) return this.toRemote(named);
		return posix.resolve(this.remoteCwd, named);
	}
}
