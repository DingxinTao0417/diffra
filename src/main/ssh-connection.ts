// One server's SSH connection in the main process, shared by every channel on it (commands, shells, SFTP): Windows'
// OpenSSH has no ControlMaster, so a process per operation would pay a handshake each time. It opens on first use
// and through the ProxyJump hosts (each a connection of its own, the next one tunnelled through it with
// `forwardOut`), checks each host's key against known_hosts (an unknown key is asked about, a changed one refused),
// and signs in as OpenSSH does: the agent, the key files (asking for a passphrase), keyboard-interactive and a
// password, both asked in a window. Keepalives notice a dead link; a connection that drops says why, and the next
// use connects again, waiting longer after each failure in a row.
import { readFileSync } from "node:fs";
import { userInfo } from "node:os";
// ssh2 is CommonJS whose exports Node cannot name for an ES module import: its values come from the default import.
import ssh2, {
	type AuthenticationType,
	type AuthHandlerMiddleware,
	type Client,
	type ClientChannel,
	type ExecOptions,
	type NextAuthHandler,
	type ParsedKey,
	type SFTPWrapper,
} from "ssh2";
import type { ConnectionState, PromptAsk } from "../shared/servers.ts";
import { addHostKey, checkHostKey } from "./known-hosts.ts";
import { Disconnected } from "./machine.ts";
import type { MachinePrompts, PromptReply } from "./machine-prompts.ts";

/** One host of a route: where it is, who signs in, and with what. */
export interface SshEndpoint {
	host: string;
	port: number;
	user: string;
	/** Private key files to offer, in order. */
	identityFiles: string[];
	/** The agent to ask for keys: a socket, a Windows pipe, `pageant`, or null for none. */
	agent: string | null;
}

/** The hosts a connection goes through: the jump hosts in order, then the server. */
export interface SshRoute {
	jumps: SshEndpoint[];
	target: SshEndpoint;
}

export interface SshConnectionOptions {
	serverId: string;
	/** The server's name, shown with its questions. */
	name: string;
	/** Where to connect, worked out again each time (an alias is read from the ssh config then); throws when it can't. */
	route: () => SshRoute;
	knownHosts: string;
	prompts: MachinePrompts;
	onState: (state: ConnectionState) => void;
	/** How long the network may take to answer, not counting the time a question waits for the user. */
	connectTimeoutMs?: number;
	keepaliveIntervalMs?: number;
}

const CONNECT_TIMEOUT_MS = 20_000;
const KEEPALIVE_INTERVAL_MS = 15_000;
// Missed keepalives before the link counts as dead.
const KEEPALIVE_COUNT_MAX = 3;
// After failures in a row the next use waits 1 s, 2 s, 4 s… up to this long before trying again.
const MAX_BACKOFF_MS = 30_000;
// Wrong passphrases and passwords a user may type before the key or method is given up.
const SECRET_TRIES = 3;

/** A server's connection. */
export class SshConnection {
	private readonly options: SshConnectionOptions;
	private current: ConnectionState = { kind: "disconnected", reason: null };
	private opening: Promise<Client> | null = null;
	private clients: Client[] = [];
	private sftpSession: Promise<SFTPWrapper> | null = null;
	private attempt: AbortController | null = null;
	private failures = 0;
	private retryAt = 0;

	constructor(options: SshConnectionOptions) {
		this.options = options;
	}

	get state(): ConnectionState {
		return this.current;
	}

	/** The connected client for a use: opens it, or fails at once while waiting before the next try after failures. */
	client(): Promise<Client> {
		if (this.opening) return this.opening;
		const wait = this.retryAt - Date.now();
		if (this.current.kind === "failed" && wait > 0) {
			return Promise.reject(new Disconnected(`${this.current.reason} Trying again in ${Math.ceil(wait / 1000)} s.`));
		}
		return this.connect();
	}

	/** Connects now (the user asked), whatever the wait after failures. */
	connect(): Promise<Client> {
		if (this.opening) return this.opening;
		const attempt = new AbortController();
		this.attempt = attempt;
		this.setState({ kind: "connecting" });
		const opening = this.open(attempt.signal).then(
			(client) => {
				// Disconnected while it opened, and maybe connected again since: this attempt is over.
				if (attempt.signal.aborted) {
					client.end();
					throw new Disconnected("Disconnected.");
				}
				this.failures = 0;
				this.setState({ kind: "connected" });
				return client;
			},
			(error: unknown) => {
				// disconnect() already closed this attempt and said so; a newer attempt may be under way.
				if (attempt.signal.aborted) throw error instanceof Disconnected ? error : new Disconnected("Disconnected.");
				this.closeClients();
				this.opening = null;
				const reason = error instanceof Error ? error.message : String(error);
				this.failures += 1;
				this.retryAt = Date.now() + Math.min(1000 * 2 ** (this.failures - 1), MAX_BACKOFF_MS);
				this.setState({ kind: "failed", reason });
				throw new Disconnected(reason);
			},
		);
		this.opening = opening;
		return opening;
	}

	/** Ends the connection (and a connection being opened, with its open questions); the next use connects again. */
	disconnect(): void {
		this.attempt?.abort();
		this.options.prompts.cancelFor(this.options.serverId);
		const wasOpen = this.opening !== null;
		this.opening = null;
		this.closeClients();
		this.failures = 0;
		this.retryAt = 0;
		if (wasOpen || this.current.kind !== "disconnected") this.setState({ kind: "disconnected", reason: null });
	}

	/** Runs a command on a channel of its own. */
	async exec(command: string, options: ExecOptions = {}): Promise<ClientChannel> {
		const client = await this.client();
		return new Promise((resolve, reject) => {
			client.exec(command, options, (error, channel) => (error ? reject(this.failure(error)) : resolve(channel)));
		});
	}

	/** The connection's SFTP session, opened once and shared. */
	sftp(): Promise<SFTPWrapper> {
		if (this.sftpSession) return this.sftpSession;
		const session = this.client().then(
			(client) =>
				new Promise<SFTPWrapper>((resolve, reject) => {
					client.sftp((error, sftp) => {
						if (error) {
							reject(this.failure(error));
							return;
						}
						sftp.once("close", () => {
							if (this.sftpSession === session) this.sftpSession = null;
						});
						resolve(sftp);
					});
				}),
		);
		this.sftpSession = session;
		session.catch(() => {
			if (this.sftpSession === session) this.sftpSession = null;
		});
		return session;
	}

	/** An error of an operation, as `Disconnected` when the connection is what failed. */
	failure(error: Error): Error {
		if (this.current.kind === "connected") return error;
		const reason = this.current.kind === "connecting" ? null : this.current.reason;
		return new Disconnected(reason ?? error.message);
	}

	private setState(state: ConnectionState): void {
		this.current = state;
		this.options.onState(state);
	}

	private closeClients(): void {
		const clients = this.clients;
		this.clients = [];
		this.sftpSession = null;
		for (const client of clients.reverse()) client.end();
	}

	// Connects through the jump hosts to the server; any of their clients closing once it is up ends the connection.
	private async open(signal: AbortSignal): Promise<Client> {
		const route = this.options.route();
		const clients: Client[] = [];
		this.clients = clients;
		let lastError: string | null = null;
		let previous: Client | null = null;
		for (const endpoint of [...route.jumps, route.target]) {
			const sock: ClientChannel | undefined = previous ? await forward(previous, endpoint) : undefined;
			const client = new ssh2.Client();
			clients.push(client);
			client.on("error", (error) => {
				lastError = error.message;
			});
			client.once("close", () => {
				if (this.clients !== clients || this.current.kind !== "connected") return;
				// Dropped by itself: the state says why, and the next use connects again.
				this.closeClients();
				this.opening = null;
				this.setState({ kind: "disconnected", reason: lastError ?? "The connection closed." });
			});
			await this.handshake(client, endpoint, sock, signal);
			previous = client;
		}
		// `previous` is the server's client: the loop ran at least once, for the target.
		return previous as Client;
	}

	// One host's handshake, host key check and sign-in.
	private handshake(client: Client, endpoint: SshEndpoint, sock: ClientChannel | undefined, signal: AbortSignal) {
		return new Promise<void>((resolve, reject) => {
			let refused: string | null = null;
			let timer: NodeJS.Timeout | undefined;
			const fail = (reason: string) => {
				refused ??= reason;
				client.end();
			};
			const watch = () => {
				clearTimeout(timer);
				timer = setTimeout(
					() => fail(`${endpoint.host} did not answer in time.`),
					this.options.connectTimeoutMs ?? CONNECT_TIMEOUT_MS,
				);
			};
			// The watch pauses while a question waits for the user.
			const ask = async (question: PromptAsk): Promise<PromptReply> => {
				clearTimeout(timer);
				const reply = await this.options.prompts.ask(this.options.serverId, this.options.name, question, signal);
				if (reply.kind === "cancelled") fail("Cancelled.");
				else if (reply.kind === "timeout") fail("Nobody answered in time.");
				else watch();
				return reply;
			};
			const onAbort = () => fail("Disconnected.");
			signal.addEventListener("abort", onAbort, { once: true });
			const done = () => {
				clearTimeout(timer);
				signal.removeEventListener("abort", onAbort);
			};
			client.once("ready", () => {
				done();
				resolve();
			});
			client.once("error", (error) => {
				done();
				reject(new Error(refused ?? describe(error, endpoint)));
			});
			client.once("close", () => {
				done();
				reject(new Error(refused ?? `${endpoint.host} closed the connection.`));
			});
			watch();
			client.connect({
				host: endpoint.host,
				port: endpoint.port,
				username: endpoint.user,
				sock,
				readyTimeout: 0,
				keepaliveInterval: this.options.keepaliveIntervalMs ?? KEEPALIVE_INTERVAL_MS,
				keepaliveCountMax: KEEPALIVE_COUNT_MAX,
				hostVerifier: (key: Buffer, verify: (valid: boolean) => void) => {
					const check = checkHostKey(this.options.knownHosts, endpoint.host, endpoint.port, key);
					switch (check.kind) {
						case "known":
							verify(true);
							return;
						case "changed":
							refused = `The host key of ${endpoint.host} has changed (${check.keyType} ${check.fingerprint}); known_hosts line ${check.line} holds another key. If the server was reinstalled, remove that line; otherwise someone may be intercepting the connection.`;
							verify(false);
							return;
						case "revoked":
							refused = `The host key of ${endpoint.host} is revoked in known_hosts.`;
							verify(false);
							return;
						case "unknown":
							void ask({
								kind: "host-key",
								host: endpoint.port === 22 ? endpoint.host : `${endpoint.host}:${endpoint.port}`,
								keyType: check.keyType,
								fingerprint: check.fingerprint,
							}).then((reply) => {
								if (reply.kind === "accepted")
									addHostKey(this.options.knownHosts, endpoint.host, endpoint.port, key);
								verify(reply.kind === "accepted");
							});
					}
				},
				authHandler: signIn(endpoint, ask, (reason) => {
					refused ??= reason;
				}),
			});
		});
	}
}

// The sign-in methods in OpenSSH's order, each tried when the server still allows it: the agent, each key file, then
// keyboard-interactive and a password, asked in a window. `note` keeps why a method could not be tried.
function signIn(
	endpoint: SshEndpoint,
	ask: (question: PromptAsk) => Promise<PromptReply>,
	note: (reason: string) => void,
): AuthHandlerMiddleware {
	type Method =
		| { kind: "agent" }
		| { kind: "key"; file: string }
		| { kind: "keyboard" }
		| { kind: "password"; tries: number };
	const queue: Method[] = [
		...(endpoint.agent ? [{ kind: "agent" } as const] : []),
		...endpoint.identityFiles.map((file) => ({ kind: "key", file }) as const),
		{ kind: "keyboard" },
		{ kind: "password", tries: 0 },
	];
	const allowed = (left: AuthenticationType[] | null, type: AuthenticationType) =>
		left === null || left.includes(type);
	const username = endpoint.user;
	return (authsLeft, _partial, next: NextAuthHandler) => {
		// ssh2 ends the sign-in on `false` (client.js, `nextAuth === false`); @types/ssh2 leaves that value out.
		const giveUp = () => next(false as unknown as AuthenticationType);
		void (async () => {
			while (queue.length > 0) {
				const method = queue[0];
				if (!method) break;
				if (method.kind !== "password") queue.shift();
				switch (method.kind) {
					case "agent":
						if (allowed(authsLeft, "publickey") && endpoint.agent) {
							next({ type: "agent", username, agent: endpoint.agent });
							return;
						}
						break;
					case "key": {
						if (!allowed(authsLeft, "publickey")) break;
						const key = await readKey(method.file, ask, note);
						if (key === "cancelled") return giveUp();
						if (key) {
							next({ type: "publickey", username, key });
							return;
						}
						break;
					}
					case "keyboard":
						if (allowed(authsLeft, "keyboard-interactive")) {
							next({
								type: "keyboard-interactive",
								username,
								prompt: (name, instructions, _lang, prompts, finish) => {
									if (prompts.length === 0) {
										finish([]);
										return;
									}
									void ask({
										kind: "keyboard-interactive",
										name,
										instructions,
										questions: prompts.map(({ prompt, echo }) => ({ text: prompt, echo: echo === true })),
									}).then((reply) => finish(reply.kind === "answers" ? reply.values : []));
								},
							});
							return;
						}
						break;
					case "password": {
						if (!allowed(authsLeft, "password") || method.tries >= SECRET_TRIES) {
							queue.shift();
							break;
						}
						const reply = await ask({
							kind: "password",
							user: username,
							host: endpoint.host,
							retry: method.tries > 0,
						});
						method.tries += 1;
						if (reply.kind !== "secret") return giveUp();
						next({ type: "password", username, password: reply.value });
						return;
					}
				}
			}
			giveUp();
		})();
	};
}

// A key file parsed, asking for its passphrase while it needs one; null when it can't be used (missing, not a key,
// the passphrase given up), "cancelled" when the user cancelled. Neither the key nor the passphrase is kept.
async function readKey(
	file: string,
	ask: (question: PromptAsk) => Promise<PromptReply>,
	note: (reason: string) => void,
): Promise<ParsedKey | null | "cancelled"> {
	let data: Buffer;
	try {
		data = readFileSync(file);
	} catch {
		return null;
	}
	let parsed = ssh2.utils.parseKey(data);
	for (
		let tries = 0;
		parsed instanceof Error && /passphrase/i.test(parsed.message) && tries < SECRET_TRIES;
		tries += 1
	) {
		const reply = await ask({ kind: "passphrase", keyFile: file, retry: tries > 0 });
		if (reply.kind !== "secret") return "cancelled";
		parsed = ssh2.utils.parseKey(data, reply.value);
	}
	if (parsed instanceof Error) {
		note(`${file} could not be used: ${parsed.message}`);
		return null;
	}
	return parsed;
}

// Opens a tunnel through `client` to the next host, as ProxyJump does.
function forward(client: Client, endpoint: SshEndpoint): Promise<ClientChannel> {
	return new Promise((resolve, reject) => {
		client.forwardOut("127.0.0.1", 0, endpoint.host, endpoint.port, (error, channel) => {
			if (error)
				reject(
					new Error(`Could not reach ${endpoint.host}:${endpoint.port} through the jump host: ${error.message}`),
				);
			else resolve(channel);
		});
	});
}

// What a connection error means for the user, by ssh2's error level; never the key or a secret.
function describe(error: Error & { level?: string }, endpoint: SshEndpoint): string {
	if (error.level === "client-authentication") {
		return `${endpoint.user}@${endpoint.host} could not sign in: the server took none of the keys or answers.`;
	}
	if (error.level === "client-socket" || error.level === "client-dns") {
		return `Could not reach ${endpoint.host}:${endpoint.port}: ${error.message}`;
	}
	return error.message;
}

/** The account name on this machine, the user a server gets when nothing names one. */
export function localUser(): string {
	try {
		return userInfo().username;
	} catch {
		return process.env.USER ?? process.env.USERNAME ?? "user";
	}
}
