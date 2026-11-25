// The machines sessions can work on besides this one (design §3, Machines): SSH servers the user adds (an alias of
// `~/.ssh/config`, read again each time, or a host, port, user and key file) and the WSL distros Windows has, with
// each one's connection state, and the questions main asks a window while it connects (an unknown host's key, a
// key's passphrase, a password, keyboard-interactive questions). Passwords and passphrases are answers to those
// questions only: nothing keeps them.
import { type Static, Type } from "typebox";

// A host name or address as ssh takes it: no spaces, never an option (no leading dash).
const HostName = Type.String({ minLength: 1, maxLength: 255, pattern: "^[^\\s-][^\\s]*$" });
const UserName = Type.String({ minLength: 1, maxLength: 128, pattern: "^[^\\s@-][^\\s@]*$" });
/** A concrete `Host` alias of the ssh config: no spaces and no pattern characters. */
export const SSH_ALIAS = "^[^\\s*?!,]+$";
const Alias = Type.String({ minLength: 1, maxLength: 255, pattern: SSH_ALIAS });

/** How an SSH server is reached: an alias of `~/.ssh/config`, or a host the user typed. */
export const ServerSpecSchema = Type.Union([
	Type.Object({ kind: Type.Literal("alias"), alias: Alias }),
	Type.Object({
		kind: Type.Literal("host"),
		host: HostName,
		port: Type.Integer({ minimum: 1, maximum: 65_535 }),
		// Null takes the user the ssh config gives the host, else the account's name on this machine.
		user: Type.Union([UserName, Type.Null()]),
		// A private key file on this machine; null tries the agent and the default key files.
		identityFile: Type.Union([Type.String({ minLength: 1, maxLength: 4096 }), Type.Null()]),
	}),
]);
export type ServerSpec = Static<typeof ServerSpecSchema>;

export const ServerNameSchema = Type.String({ minLength: 1, maxLength: 80, pattern: "\\S" });

/**
 * Where a machine's connection stands. `disconnected` carries why when it dropped by itself (null when the user
 * disconnected or it never connected); the next use connects again.
 */
export type ConnectionState =
	| { kind: "disconnected"; reason: string | null }
	| { kind: "connecting" }
	| { kind: "connected" }
	| { kind: "failed"; reason: string };

/** An SSH server as the settings page lists it. */
export interface ServerView {
	id: string;
	name: string;
	spec: ServerSpec;
	/** `user@host:port`, or the alias with what the ssh config resolves it to; null when the alias is gone from it. */
	address: string | null;
	state: ConnectionState;
	/** The last failure, kept after the state moved on; null until one happens. */
	lastError: string | null;
}

/** A WSL distro, a machine of its own; its id is `wsl:<name>`. */
export interface DistroView {
	id: string;
	name: string;
	state: ConnectionState;
	lastError: string | null;
}

/** WSL on this machine: not on this system (macOS), not installed or not working, or its distros. */
export type WslView =
	| { kind: "absent" }
	| { kind: "unavailable"; reason: string }
	| { kind: "available"; distros: DistroView[] };

/** What a machine asks the user while it connects. */
export type PromptAsk =
	| { kind: "host-key"; host: string; keyType: string; fingerprint: string }
	| { kind: "passphrase"; keyFile: string; retry: boolean }
	| { kind: "password"; user: string; host: string; retry: boolean }
	| {
			kind: "keyboard-interactive";
			name: string;
			instructions: string;
			questions: Array<{ text: string; echo: boolean }>;
	  };

/** An open question, for the server named. */
export interface MachinePrompt {
	id: string;
	serverId: string;
	serverName: string;
	ask: PromptAsk;
	/** When it stops waiting and the connection fails, in milliseconds since the epoch. */
	expiresAt: number;
}

/** A window's answer: accept a host key, a secret, the keyboard-interactive answers, or Cancel. */
export const PromptAnswerSchema = Type.Union([
	Type.Object({ kind: Type.Literal("accept") }),
	Type.Object({ kind: Type.Literal("secret"), value: Type.String({ maxLength: 10_000 }) }),
	Type.Object({
		kind: Type.Literal("answers"),
		values: Type.Array(Type.String({ maxLength: 10_000 }), { maxItems: 20 }),
	}),
	Type.Object({ kind: Type.Literal("cancel") }),
]);
export type PromptAnswer = Static<typeof PromptAnswerSchema>;

/** What the settings page shows: the servers, WSL, the ssh config file, and the open questions. */
export interface ServersView {
	servers: ServerView[];
	wsl: WslView;
	configFile: string;
	prompts: MachinePrompt[];
}

/** The concrete aliases of the ssh config not added yet, for the Add dialog's import. */
export interface ImportableHosts {
	file: string;
	exists: boolean;
	hosts: Array<{ alias: string; address: string }>;
	/** Why the file or a file it includes could not be read. */
	errors: string[];
}

/** What Test found: `uname -a`, the system it names and the home folder. */
export interface ServerTest {
	uname: string;
	os: string;
	home: string;
}

/** A folder of a machine, for the folder picker: its real path and the entries, folders first. */
export interface RemoteFolder {
	path: string;
	entries: Array<{ name: string; kind: "directory" | "file" | "symlink" | "other" }>;
}

/** Opening the ssh config: it opened, or it does not exist yet (the window asks before creating it). */
export type ConfigOpening = { kind: "opened" } | { kind: "missing"; file: string };

/** The id a WSL distro's machine has. */
export function distroId(name: string): string {
	return `wsl:${name}`;
}

/** The machine a remote workspace lives on: an SSH server by its id, or a WSL distro by its name. */
export const WorkspaceMachineSchema = Type.Union([
	Type.Object({ kind: Type.Literal("ssh"), serverId: Type.String({ minLength: 1 }) }),
	Type.Object({ kind: Type.Literal("wsl"), distro: Type.String({ minLength: 1 }) }),
]);
export type WorkspaceMachine = Static<typeof WorkspaceMachineSchema>;

/** An absolute POSIX folder on a machine besides this one. */
export const RemotePathSchema = Type.String({ minLength: 1, maxLength: 4096, pattern: "^/" });

/** The id of a workspace's machine, as the servers view names it: the server's id, or `wsl:<distro>`. */
export function machineId(machine: WorkspaceMachine): string {
	return machine.kind === "ssh" ? machine.serverId : distroId(machine.distro);
}

/** A workspace on a machine besides this one, as windows see it: the machine's id and kind, and the folder there. */
export interface WorkspaceRemote {
	machineId: string;
	kind: "ssh" | "wsl";
	path: string;
}
