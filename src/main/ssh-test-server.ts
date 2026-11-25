// An SSH server for the tests, inside the test's own process (ssh2's Server on 127.0.0.1 with a host key made for
// it): it signs in with the keys, password and keyboard-interactive answers a test gives it, runs exec requests
// through this machine's POSIX shell (Git Bash's bash on Windows, as the SDK finds it; /bin/sh elsewhere) with the
// test's folder as home, accepts a pseudoterminal without making one (the shell then reads its input as a pipe; as a
// terminal's line discipline does, Enter's carriage return becomes a line feed and each line feed of the output a
// carriage return and a line feed),
// serves SFTP from the local file system, and forwards TCP for ProxyJump. On Windows the server's paths are Git
// Bash's (`/c/Users/...`), so exec and SFTP see the same files, and git, which Git for Windows has print drive paths
// (`C:/Users/...`), prints them that way too, as a server's git does. Nothing the app ships imports it; no test
// reaches a real server.
import { spawn } from "node:child_process";
import {
	chmodSync,
	closeSync,
	fstatSync,
	lstatSync,
	mkdirSync,
	mkdtempSync,
	openSync,
	readdirSync,
	readSync,
	realpathSync,
	renameSync,
	rmdirSync,
	rmSync,
	type Stats,
	statSync,
	unlinkSync,
	writeFileSync,
	writeSync,
} from "node:fs";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { delimiter, join, posix, win32 } from "node:path";
import { getShellConfig } from "@diffra-ai/cli";
// ssh2 is CommonJS whose exports Node cannot name for an ES module import: its values come from the default import.
import ssh2, {
	type Attributes,
	type AuthContext,
	type AuthenticationType,
	type Connection,
	type ParsedKey,
	type SFTPWrapper,
} from "ssh2";

export interface TestServerOptions {
	/** The folder that is the account's home. */
	home: string;
	user: string;
	/** Public keys (OpenSSH format) that may sign in. */
	keys?: string[];
	password?: string;
	/** Keyboard-interactive questions and the answers that sign in. */
	keyboard?: Array<{ prompt: string; answer: string }>;
}

/** A running test server. */
export interface TestServer {
	port: number;
	/** The server's host key, as a client sees it (the key blob). */
	hostKey: Buffer;
	/** The home folder as the server's paths name it. */
	home: string;
	/** Connections made so far. */
	connections(): number;
	/** The exec commands received, in order. */
	commands(): string[];
	/** Ends every open connection from the server's side, as a dropped link would. */
	dropAll(): void;
	close(): Promise<void>;
}

const STATUS = ssh2.utils.sftp.STATUS_CODE;
// Git for Windows' git with the paths of rev-parse as Git Bash names them (`/c/...`), as a POSIX server's git does.
// The shim is first in PATH: it takes itself off before it runs the real git, and keeps git's exit code.
const GIT_SHIM = [
	"#!/bin/sh",
	// biome-ignore lint/suspicious/noTemplateCurlyInString: the shell's own expansion, not a template
	"PATH=${PATH#*:}",
	'case "$1" in',
	"rev-parse)",
	'  out=$(git "$@") || exit $?',
	"  printf '%s\\n' \"$out\" | while IFS= read -r line; do",
	'    case "$line" in [A-Za-z]:/*) cygpath -u "$line" ;; *) printf \'%s\\n\' "$line" ;; esac',
	"  done ;;",
	'*) exec git "$@" ;;',
	"esac",
	"",
].join("\n");

/**
 * An ed25519 key pair in OpenSSH's format, its private half encrypted with `passphrase` when given. ssh2 1.17's
 * generator drops a leading zero byte of the public key (about one key in a hundred), which no parser then reads:
 * such a pair is made again.
 */
export function testKeyPair(passphrase?: string): { private: string; public: string } {
	for (;;) {
		const pair = ssh2.utils.generateKeyPairSync(
			"ed25519",
			passphrase === undefined ? {} : { passphrase, cipher: "aes256-ctr", rounds: 16 },
		);
		if (!(ssh2.utils.parseKey(pair.public) instanceof Error)) return pair;
	}
}

/** Starts a server on 127.0.0.1 at a free port. */
export async function startTestServer(options: TestServerOptions): Promise<TestServer> {
	const hostPair = testKeyPair();
	const hostKey = parsed(hostPair.public).getPublicSSH();
	const allowed = (options.keys ?? []).map(parsed);
	const open = new Set<Connection>();
	const commands: string[] = [];
	let connections = 0;
	const home = toPosix(realpathSync(options.home));
	const shim = process.platform === "win32" ? mkdtempSync(join(tmpdir(), "diffra-ssh-git-")) : null;
	if (shim) writeFileSync(join(shim, "git"), GIT_SHIM, { mode: 0o755 });

	const server = new ssh2.Server({ hostKeys: [hostPair.private] }, (client) => {
		connections += 1;
		open.add(client);
		client.on("close", () => open.delete(client));
		client.on("error", () => {});
		client.on("authentication", (context) => authenticate(context, options, allowed));
		client.on("ready", () => {
			client.on("session", (acceptSession) => {
				const session = acceptSession();
				let terminal = false;
				session.on("pty", (accept) => {
					terminal = true;
					accept?.();
				});
				session.on("window-change", (accept) => accept?.());
				session.on("env", (accept) => accept?.());
				session.on("signal", (accept) => accept?.());
				session.on("exec", (accept, _reject, info) => {
					commands.push(info.command);
					const channel = accept();
					// PATH as the process has it now (a test may add a program), the git shim first on Windows.
					const pathKey = Object.keys(process.env).find((key) => key.toUpperCase() === "PATH") ?? "PATH";
					const child = spawn(shellProgram(), ["-c", info.command], {
						cwd: options.home,
						env: {
							...process.env,
							[pathKey]: shim ? `${shim}${delimiter}${process.env[pathKey] ?? ""}` : process.env[pathKey],
							HOME: home,
							SHELL: process.platform === "win32" ? "/usr/bin/bash" : "/bin/sh",
						},
						windowsHide: true,
					});
					if (terminal) {
						// A terminal's output has one stream, its lines ending in CR LF.
						const write = (chunk: Buffer) => channel.write(chunk.toString("utf8").replaceAll("\n", "\r\n"));
						child.stdout.on("data", write);
						child.stderr.on("data", write);
					} else {
						child.stdout.pipe(channel, { end: false });
						child.stderr.pipe(channel.stderr, { end: false });
					}
					channel.on("data", (chunk: Buffer) =>
						child.stdin.write(terminal ? chunk.toString("utf8").replaceAll("\r", "\n") : chunk),
					);
					channel.on("end", () => child.stdin.end());
					// A connection that ends takes its commands with it, as sshd's do: a shell waiting for input would stay.
					channel.on("close", () => {
						if (child.exitCode === null && child.signalCode === null) child.kill();
					});
					child.stdin.on("error", () => {});
					child.on("error", () => {
						channel.exit(127);
						channel.end();
					});
					child.on("close", (code) => {
						channel.exit(code ?? 1);
						channel.end();
					});
				});
				session.on("sftp", (accept) => serveSftp(accept(), home));
			});
			client.on("tcpip", (accept, _reject, info) => {
				const socket = connect(info.destPort, info.destIP);
				const channel = accept();
				socket.pipe(channel).pipe(socket);
				socket.on("error", () => channel.close());
			});
		});
	});
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	const address = server.address();
	return {
		port: typeof address === "object" && address ? address.port : 0,
		hostKey,
		home,
		connections: () => connections,
		commands: () => [...commands],
		dropAll: () => {
			for (const client of open) client.end();
		},
		close: () =>
			new Promise((resolve) => {
				for (const client of open) client.end();
				server.close(() => {
					if (shim) rmSync(shim, { recursive: true, force: true });
					resolve();
				});
			}),
	};
}

function parsed(key: string): ParsedKey {
	const result = ssh2.utils.parseKey(key);
	if (result instanceof Error) throw result;
	return result;
}

function authenticate(context: AuthContext, options: TestServerOptions, allowed: ParsedKey[]): void {
	// A refusal names the methods left, as OpenSSH's does; without them a client has nothing to try next.
	const methods: AuthenticationType[] = [
		...(allowed.length > 0 ? (["publickey"] as const) : []),
		...(options.password !== undefined ? (["password"] as const) : []),
		...(options.keyboard ? (["keyboard-interactive"] as const) : []),
	];
	const reject = () => context.reject(methods);
	if (context.username !== options.user) {
		reject();
		return;
	}
	switch (context.method) {
		case "publickey": {
			const key = allowed.find(
				(candidate) => candidate.type === context.key.algo && candidate.getPublicSSH().equals(context.key.data),
			);
			const signed =
				!context.signature || !context.blob || key?.verify(context.blob, context.signature, context.hashAlgo);
			if (key && signed) context.accept();
			else reject();
			return;
		}
		case "password":
			if (options.password !== undefined && context.password === options.password) context.accept();
			else reject();
			return;
		case "keyboard-interactive": {
			const questions = options.keyboard;
			if (!questions) {
				reject();
				return;
			}
			context.prompt(
				questions.map(({ prompt }) => ({ prompt, echo: false })),
				"Two steps",
				"Answer each",
				(answers) => {
					const right = questions.every(({ answer }, index) => answers[index] === answer);
					if (right) context.accept();
					else reject();
				},
			);
			return;
		}
		default:
			reject();
	}
}

// The shell exec runs in: Git Bash's bash on Windows (its tools are the server's), /bin/sh elsewhere.
function shellProgram(): string {
	return process.platform === "win32" ? getShellConfig().shell : "/bin/sh";
}

// A local path as the server names it: Git Bash's `/c/...` on Windows.
export function toPosix(path: string): string {
	if (process.platform !== "win32") return path;
	const [drive, ...rest] = win32.resolve(path).split("\\");
	return `/${drive?.replace(":", "").toLowerCase()}/${rest.join("/")}`.replace(/\/$/, "") || "/";
}

function toLocal(path: string): string {
	if (process.platform !== "win32") return path;
	const match = /^\/([a-zA-Z])(\/.*)?$/.exec(path);
	if (!match) throw new Error(`${path} is not a drive path.`);
	return `${match[1]?.toUpperCase()}:${(match[2] ?? "/").replaceAll("/", "\\")}`;
}

function attributesOf(stats: Stats): Attributes {
	return {
		mode: stats.mode,
		uid: 0,
		gid: 0,
		size: stats.size,
		atime: Math.floor(stats.atimeMs / 1000),
		mtime: Math.floor(stats.mtimeMs / 1000),
	};
}

// The SFTP requests the machine sends, answered from the local file system.
function serveSftp(sftp: SFTPWrapper, home: string): void {
	const handles = new Map<number, { kind: "file"; fd: number } | { kind: "dir"; path: string; sent: boolean }>();
	let next = 0;
	const handle = (value: { kind: "file"; fd: number } | { kind: "dir"; path: string; sent: boolean }) => {
		next += 1;
		handles.set(next, value);
		const buffer = Buffer.alloc(4);
		buffer.writeUInt32BE(next);
		return buffer;
	};
	const find = (buffer: Buffer) => handles.get(buffer.readUInt32BE(0));
	const local = (path: string) => toLocal(posix.resolve(home, path));
	// Runs a request; a missing file answers NO_SUCH_FILE, other errors FAILURE.
	const answer = (id: number, work: () => void) => {
		try {
			work();
		} catch (error) {
			const code = (error as NodeJS.ErrnoException).code;
			sftp.status(id, code === "ENOENT" ? STATUS.NO_SUCH_FILE : STATUS.FAILURE, (error as Error).message);
		}
	};
	sftp.on("REALPATH", (id, path) =>
		answer(id, () => {
			const real = toPosix(realpathSync(local(path)));
			sftp.name(id, [{ filename: real, longname: real, attrs: attributesOf(statSync(toLocal(real))) }]);
		}),
	);
	sftp.on("STAT", (id, path) => answer(id, () => sftp.attrs(id, attributesOf(statSync(local(path))))));
	sftp.on("LSTAT", (id, path) => answer(id, () => sftp.attrs(id, attributesOf(lstatSync(local(path))))));
	sftp.on("OPEN", (id, path, flags) =>
		answer(id, () => {
			const mode = ssh2.utils.sftp.flagsToString(flags) ?? "r";
			sftp.handle(id, handle({ kind: "file", fd: openSync(local(path), mode) }));
		}),
	);
	sftp.on("READ", (id, buffer, offset, length) =>
		answer(id, () => {
			const open = find(buffer);
			if (open?.kind !== "file") return sftp.status(id, STATUS.FAILURE);
			const data = Buffer.alloc(length);
			const read = readSync(open.fd, data, 0, length, offset);
			if (read === 0) sftp.status(id, STATUS.EOF);
			else sftp.data(id, data.subarray(0, read));
		}),
	);
	sftp.on("WRITE", (id, buffer, offset, data) =>
		answer(id, () => {
			const open = find(buffer);
			if (open?.kind !== "file") return sftp.status(id, STATUS.FAILURE);
			writeSync(open.fd, data, 0, data.length, offset);
			sftp.status(id, STATUS.OK);
		}),
	);
	sftp.on("FSTAT", (id, buffer) =>
		answer(id, () => {
			const open = find(buffer);
			if (open?.kind !== "file") return sftp.status(id, STATUS.FAILURE);
			sftp.attrs(id, attributesOf(fstatSync(open.fd)));
		}),
	);
	sftp.on("CLOSE", (id, buffer) =>
		answer(id, () => {
			const key = buffer.readUInt32BE(0);
			const open = handles.get(key);
			if (open?.kind === "file") closeSync(open.fd);
			handles.delete(key);
			sftp.status(id, STATUS.OK);
		}),
	);
	sftp.on("OPENDIR", (id, path) =>
		answer(id, () => {
			const folder = local(path);
			if (!statSync(folder).isDirectory()) throw Object.assign(new Error("Not a folder"), { code: "ENOTDIR" });
			sftp.handle(id, handle({ kind: "dir", path: folder, sent: false }));
		}),
	);
	sftp.on("READDIR", (id, buffer) =>
		answer(id, () => {
			const open = find(buffer);
			if (open?.kind !== "dir") return sftp.status(id, STATUS.FAILURE);
			if (open.sent) return sftp.status(id, STATUS.EOF);
			open.sent = true;
			const names = readdirSync(open.path).map((filename) => ({
				filename,
				longname: filename,
				attrs: attributesOf(lstatSync(join(open.path, filename))),
			}));
			sftp.name(id, names);
		}),
	);
	// Changes that answer OK once done.
	const change = (id: number, work: () => void) =>
		answer(id, () => {
			work();
			sftp.status(id, STATUS.OK);
		});
	sftp.on("MKDIR", (id, path) => change(id, () => mkdirSync(local(path))));
	sftp.on("RMDIR", (id, path) => change(id, () => rmdirSync(local(path))));
	sftp.on("REMOVE", (id, path) => change(id, () => unlinkSync(local(path))));
	// Plain SFTP rename, which refuses an existing target as OpenSSH's server does.
	sftp.on("RENAME", (id, from, to) =>
		answer(id, () => {
			if (lstatExists(local(to))) return sftp.status(id, STATUS.FAILURE, "The target exists.");
			renameSync(local(from), local(to));
			sftp.status(id, STATUS.OK);
		}),
	);
	sftp.on("SETSTAT", (id, path, attrs) =>
		answer(id, () => {
			if (attrs.mode !== undefined) chmodSync(local(path), attrs.mode);
			sftp.status(id, STATUS.OK);
		}),
	);
	sftp.on("FSETSTAT", (id) => sftp.status(id, STATUS.OK));
	sftp.on("EXTENDED", (id) => sftp.status(id, STATUS.OP_UNSUPPORTED));
}

function lstatExists(path: string): boolean {
	try {
		lstatSync(path);
		return true;
	} catch {
		return false;
	}
}
