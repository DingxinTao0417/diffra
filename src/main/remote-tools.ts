// The tools of a session on an SSH server or a WSL distro (architecture A: the agent loop, the keys and the session
// files stay here, the tools act there). They are the SDK's own definitions with the session's Machine as their
// operations, given to the session under the built-in tools' names so they replace them: read, write, edit and ls,
// find with a remote listing (fd would run here), grep searching there with rg when the machine has it and grep -rn
// otherwise (the SDK's grep always runs the local rg), and bash. Paths go through RemotePaths. A call that finds the
// connection gone fails with a clear error and the next call connects again: nothing ever falls back to this machine.
import { posix } from "node:path";
import {
	type BashOperations,
	createBashToolDefinition,
	createEditToolDefinition,
	createFindToolDefinition,
	createGrepToolDefinition,
	createLsToolDefinition,
	createReadToolDefinition,
	createWriteToolDefinition,
	DEFAULT_MAX_BYTES,
	defineTool,
	formatSize,
	type GrepToolDetails,
	type ToolDefinition,
	truncateHead,
	truncateLine,
} from "@diffra-ai/cli";
import type { Static, TSchema } from "typebox";
import { Disconnected, type Machine, type MachineStat, shellQuote } from "./machine.ts";
import { listRemoteFiles } from "./remote-files.ts";
import type { RemotePaths } from "./remote-paths.ts";

export interface RemoteToolsOptions {
	machine: Machine;
	paths: RemotePaths;
	/** The server's or distro's name, for the error a dropped connection gives. */
	name: string;
}

// A read of more than this is refused: the read tool takes a file whole before it cuts it to what the model sees.
const MAX_READ_BYTES = 50 * 1024 * 1024;
// The image types the read tool sends as images.
const IMAGE_TYPES: Record<string, string> = {
	png: "image/png",
	jpg: "image/jpeg",
	jpeg: "image/jpeg",
	gif: "image/gif",
	webp: "image/webp",
	bmp: "image/bmp",
};
// The variables the bash tool sets for a command (the session's id and model); the rest of this machine's environment
// stays here. The session file's path is this machine's, so it stays too.
const SESSION_VARIABLES = ["DIFFRA_SESSION_ID", "DIFFRA_PROVIDER", "DIFFRA_MODEL", "DIFFRA_REASONING_LEVEL"];
const GREP_LIMIT = 100;
// How the tools with a `path` argument name it.
const PATH = {
	of: (params: { path?: string }) => params.path,
	with: <T extends { path?: string }>(params: T, path: string): T => ({ ...params, path }),
};

/** The error a tool call gets when the machine's connection dropped or cannot be made. */
export function connectionLost(name: string): Error {
	return new Error(`The connection to ${name} was lost; Diffra is reconnecting.`);
}

/** The tool definitions that replace the built-in ones in a remote session. */
export function remoteToolDefinitions(options: RemoteToolsOptions): ToolDefinition[] {
	const { machine, paths } = options;
	const call = <T>(work: () => Promise<T>) => remoteCall(options.name, work);
	const remote = (local: string) => paths.toRemote(local);
	const cwd = paths.localCwd;
	// What `ls` listed last, so its stat of each entry costs nothing more; a listing replaces the one before.
	let listed = new Map<string, MachineStat>();
	const followed = async (path: string): Promise<MachineStat | null> => {
		const found = await call(() => machine.stat(path));
		if (found?.kind !== "symlink") return found;
		return call(async () => machine.stat(await machine.realPath(path))).catch(() => null);
	};
	const exists = async (local: string) => (await followed(remote(local))) !== null;
	const access = async (local: string) => {
		const path = remote(local);
		if (!(await call(() => machine.stat(path))))
			throw new Error(`ENOENT: no such file or directory, access '${path}'`);
	};
	const readFile = (local: string) => call(() => machine.readFile(remote(local), MAX_READ_BYTES));
	const writeFile = (local: string, content: string) => call(() => machine.writeFile(remote(local), content));
	const bash: BashOperations = {
		exec: async (command, folder, { onData, signal, timeout, env }) => {
			const stop = new AbortController();
			let timedOut = false;
			const timer =
				timeout && timeout > 0
					? setTimeout(() => {
							timedOut = true;
							stop.abort();
						}, timeout * 1000)
					: undefined;
			const onAbort = () => stop.abort();
			signal?.addEventListener("abort", onAbort, { once: true });
			if (signal?.aborted) stop.abort();
			try {
				const end = await call(() =>
					machine.run(bashLine(command), {
						cwd: remote(folder),
						env: sessionVariables(env),
						onData: (chunk) => onData(chunk),
						signal: stop.signal,
					}),
				);
				switch (end.kind) {
					case "exit":
						return { exitCode: end.code };
					case "signal":
						return { exitCode: null };
					case "aborted":
						throw new Error(timedOut ? `timeout:${timeout}` : "aborted");
					case "disconnected":
						throw connectionLost(options.name);
				}
			} finally {
				clearTimeout(timer);
				signal?.removeEventListener("abort", onAbort);
			}
		},
	};
	const grep = createGrepToolDefinition(cwd);
	return [
		withRemotePath(
			createReadToolDefinition(cwd, {
				operations: {
					access,
					readFile,
					detectImageMimeType: async (local) => IMAGE_TYPES[posix.extname(local).slice(1).toLowerCase()] ?? null,
				},
			}),
			options,
			false,
			PATH,
		),
		withRemotePath(
			createWriteToolDefinition(cwd, {
				operations: { writeFile, mkdir: (dir) => call(() => machine.mkdir(remote(dir))) },
			}),
			options,
			true,
			PATH,
		),
		withRemotePath(
			createEditToolDefinition(cwd, { operations: { access, readFile, writeFile } }),
			options,
			true,
			PATH,
		),
		withRemotePath(
			createLsToolDefinition(cwd, {
				operations: {
					exists,
					stat: async (local) => {
						const path = remote(local);
						const found = listed.get(path) ?? (await followed(path));
						if (!found) throw new Error(`ENOENT: no such file or directory, stat '${path}'`);
						return { isDirectory: () => found.kind === "directory" };
					},
					readdir: async (local) => {
						const folder = remote(local);
						const entries = await call(() => machine.list(folder));
						// A link's stat follows it, which the listing does not.
						listed = new Map(
							entries
								.filter((entry) => entry.kind !== "symlink")
								.map((entry) => [posix.join(folder, entry.name), entry]),
						);
						return entries.map((entry) => entry.name);
					},
				},
			}),
			options,
			false,
			PATH,
		),
		withRemotePath(
			createFindToolDefinition(cwd, {
				operations: {
					exists,
					glob: async (pattern, folder, { limit }) => {
						const matches = globMatcher(pattern);
						const files = await call(() => listRemoteFiles(machine, remote(folder)));
						const found: string[] = [];
						for (const file of files) {
							if (matches(file)) found.push(file);
							if (found.length >= limit) break;
						}
						return found;
					},
				},
			}),
			options,
			false,
			PATH,
		),
		defineTool({ ...grep, execute: (_id, params, signal) => remoteGrep(options, params, signal) }),
		defineTool(createBashToolDefinition(cwd, { operations: bash })),
	];
}

// A tool whose `path` the model names: the path is made relative to the session's folder before the SDK resolves it
// (RemotePaths.toolPath), and with `says` the model's own path comes back in what the tool says about the file.
function withRemotePath<P extends TSchema, D, S>(
	definition: ToolDefinition<P, D, S>,
	options: RemoteToolsOptions,
	says: boolean,
	path: { of: (params: Static<P>) => string | undefined; with: (params: Static<P>, path: string) => Static<P> },
) {
	return defineTool({
		...definition,
		execute: async (id, params, signal, onUpdate, ctx) => {
			const given = path.of(params);
			if (given === undefined) return definition.execute(id, params, signal, onUpdate, ctx);
			const home = /^@?~(\/|$)/.test(given) ? await remoteCall(options.name, () => options.machine.home()) : "";
			const relative = options.paths.toolPath(given, home);
			try {
				const result = await definition.execute(id, path.with(params, relative), signal, onUpdate, ctx);
				if (!says || relative === given) return result;
				return {
					...result,
					content: result.content.map((part) =>
						part.type === "text" ? { ...part, text: part.text.replaceAll(relative, given) } : part,
					),
				};
			} catch (error) {
				if (error instanceof Error && relative !== given) error.message = error.message.replaceAll(relative, given);
				throw error;
			}
		},
	});
}

// A machine's operation, with a dropped connection reported as the session's error for it.
async function remoteCall<T>(name: string, work: () => Promise<T>): Promise<T> {
	try {
		return await work();
	} catch (error) {
		if (error instanceof Disconnected) throw connectionLost(name);
		throw error;
	}
}

// The bash tool's command on the machine: in bash where it has one (the tool promises bash), else in its sh.
function bashLine(command: string): string {
	const quoted = shellQuote(command);
	return `if command -v bash >/dev/null 2>&1; then exec bash -c ${quoted}; else exec sh -c ${quoted}; fi`;
}

function sessionVariables(env: NodeJS.ProcessEnv | undefined): Record<string, string> {
	const picked: Record<string, string> = {};
	for (const name of SESSION_VARIABLES) {
		const value = env?.[name];
		if (value !== undefined) picked[name] = value;
	}
	return picked;
}

/**
 * A glob as the find tool takes it, against paths relative to the search folder: without `/` it matches file names
 * at any depth, with `/` the whole path; `*` matches dot files too; an all-lowercase pattern ignores case (fd's rules).
 */
export function globMatcher(pattern: string): (path: string) => boolean {
	const glob = pattern.replace(/^(?:\.\/)+/, "");
	const byName = !glob.includes("/");
	const expression = new RegExp(`^${globSource(glob)}$`, glob === glob.toLowerCase() ? "i" : "");
	return (path) => expression.test(byName ? path.slice(path.lastIndexOf("/") + 1) : path);
}

function globSource(glob: string): string {
	let source = "";
	for (let index = 0; index < glob.length; index += 1) {
		const char = glob[index] ?? "";
		if (char === "*" && glob[index + 1] === "*") {
			const whole = (index === 0 || glob[index - 1] === "/") && glob[index + 2] === "/";
			source += whole ? "(?:.*/)?" : ".*";
			index += whole ? 2 : 1;
		} else if (char === "*") {
			source += "[^/]*";
		} else if (char === "?") {
			source += "[^/]";
		} else if (char === "[" && glob.indexOf("]", index + 2) !== -1) {
			const end = glob.indexOf("]", index + 2);
			const body = glob.slice(index + 1, end).replace(/^!/, "^");
			source += `[${body.replaceAll("\\", "\\\\")}]`;
			index = end;
		} else if (char === "{" && glob.indexOf("}", index) !== -1) {
			const end = glob.indexOf("}", index);
			source += `(?:${glob
				.slice(index + 1, end)
				.split(",")
				.map(globSource)
				.join("|")})`;
			index = end;
		} else {
			source += char.replace(/[.+^$()|[\]{}\\/]/g, "\\$&");
		}
	}
	return source;
}

type GrepParams = Parameters<ReturnType<typeof createGrepToolDefinition>["execute"]>[1];

// One line of the search's output: a match or a line of context around one.
interface FoundLine {
	file: string;
	line: number;
	text: string;
	match: boolean;
}

/**
 * The grep tool on the machine: rg there when it has one (its JSON output, as the SDK reads it), else grep -rn,
 * which knows no .gitignore and skips .git and node_modules. The output is the SDK's: `path:line: text` for matches,
 * `path-line- text` for context, cut at the match limit and the byte limit.
 */
async function remoteGrep(
	options: RemoteToolsOptions,
	{ pattern, path: searchDir, glob, ignoreCase, literal, context, limit }: GrepParams,
	signal: AbortSignal | undefined,
) {
	const { machine, paths } = options;
	const call = <T>(work: () => Promise<T>) => remoteCall(options.name, work);
	const home = searchDir && /^@?~(\/|$)/.test(searchDir) ? await call(() => machine.home()) : "";
	const target = paths.absolute((searchDir ?? ".").replace(/^@/, ""), home);
	const found = await call(() => machine.stat(target));
	if (!found) throw new Error(`Path not found: ${searchDir ?? "."}`);
	const real =
		found.kind === "symlink"
			? await call(async () => machine.stat(await machine.realPath(target))).catch(() => null)
			: found;
	const directory = real?.kind === "directory";
	const folder = directory ? target : posix.dirname(target);
	const name = directory ? "." : posix.basename(target);
	const contextLines = context && context > 0 ? Math.floor(context) : 0;
	const wanted = Math.max(1, Math.floor(limit ?? GREP_LIMIT));
	const rg = await call(() => machine.hasCommand("rg"));
	// grep's --include matches file names only: a glob with a folder in it is matched here.
	const pathGlob = glob && (!rg || glob.includes("/")) ? globMatcher(glob.replace(/^!/, "")) : null;
	const command = rg
		? [
				"rg --no-config --json --line-number --color=never --hidden",
				ignoreCase ? "--ignore-case" : "",
				literal ? "--fixed-strings" : "",
				glob ? `--glob ${shellQuote(glob.replace(/^(!?)(?:\.\/)+/, "$1"))}` : "",
				contextLines > 0 ? `--context ${contextLines}` : "",
				`-- ${shellQuote(pattern)} ${shellQuote(name)}`,
			]
		: [
				"grep -rnIH --null --exclude-dir=.git --exclude-dir=node_modules",
				ignoreCase ? "-i" : "",
				literal ? "-F" : "-E",
				glob && !glob.includes("/") ? `--include=${shellQuote(glob.replace(/^!/, ""))}` : "",
				contextLines > 0 ? `-C ${contextLines}` : "",
				`-e ${shellQuote(pattern)} -- ${shellQuote(name)}`,
			];
	const stop = new AbortController();
	const onAbort = () => stop.abort();
	signal?.addEventListener("abort", onAbort, { once: true });
	const lines: string[] = [];
	let matches = 0;
	let limitReached = false;
	let linesTruncated = false;
	let bytes = 0;
	let pending = "";
	let errors = "";
	const shownPath = (file: string) => {
		const relative = file.replace(/^\.\//, "");
		return directory ? relative : posix.basename(relative);
	};
	const take = (found: FoundLine) => {
		if (limitReached) return;
		if (pathGlob && !pathGlob(found.file.replace(/^\.\//, ""))) return;
		if (found.match && matches >= wanted) {
			limitReached = true;
			stop.abort();
			return;
		}
		if (found.match) matches += 1;
		const { text, wasTruncated } = truncateLine(found.text.replace(/\r?\n?$/, ""));
		linesTruncated ||= wasTruncated;
		const line = found.match
			? `${shownPath(found.file)}:${found.line}: ${text}`
			: `${shownPath(found.file)}-${found.line}- ${text}`;
		if (bytes <= DEFAULT_MAX_BYTES) lines.push(line);
		bytes += Buffer.byteLength(line, "utf8") + 1;
	};
	const read = (line: string) => {
		const parsed = rg ? rgLine(line) : grepLine(line);
		if (parsed) take(parsed);
	};
	try {
		const end = await call(() =>
			machine.run(command.filter(Boolean).join(" "), {
				cwd: folder,
				signal: stop.signal,
				onData: (chunk, stream) => {
					if (stream === "stderr") {
						errors += chunk.toString("utf8");
						return;
					}
					const text = pending + chunk.toString("utf8");
					const parts = text.split("\n");
					pending = parts.pop() ?? "";
					for (const part of parts) read(part);
				},
			}),
		);
		if (pending !== "") read(pending);
		if (end.kind === "disconnected") throw connectionLost(options.name);
		if (end.kind === "aborted" && !limitReached) throw new Error("Operation aborted");
		// Both exit with 1 when nothing matched; 2 is an error, unless some files could be searched.
		if (end.kind === "exit" && end.code > 1 && matches === 0) {
			throw new Error(errors.trim() || `The search failed (exit code ${end.code}).`);
		}
	} finally {
		signal?.removeEventListener("abort", onAbort);
	}
	if (matches === 0) return { content: [{ type: "text" as const, text: "No matches found" }], details: undefined };
	const truncation = truncateHead(lines.join("\n"), { maxLines: Number.MAX_SAFE_INTEGER });
	const details: GrepToolDetails = {};
	const notices: string[] = [];
	if (limitReached) {
		notices.push(`${wanted} matches limit reached. Use limit=${wanted * 2} for more, or refine pattern`);
		details.matchLimitReached = wanted;
	}
	if (truncation.truncated) {
		notices.push(`${formatSize(DEFAULT_MAX_BYTES)} limit reached`);
		details.truncation = truncation;
	}
	if (linesTruncated) {
		notices.push("Some lines truncated to 500 chars. Use read tool to see full lines");
		details.linesTruncated = true;
	}
	const text = notices.length > 0 ? `${truncation.content}\n\n[${notices.join(". ")}]` : truncation.content;
	return {
		content: [{ type: "text" as const, text }],
		details: Object.keys(details).length > 0 ? details : undefined,
	};
}

// A line of rg's JSON output: a match or a context line, with its file (text, or base64 bytes when not UTF-8).
function rgLine(line: string): FoundLine | null {
	let event: unknown;
	try {
		event = JSON.parse(line);
	} catch {
		return null;
	}
	// Trust boundary: the machine's output.
	if (typeof event !== "object" || event === null || !("type" in event) || !("data" in event)) return null;
	if (event.type !== "match" && event.type !== "context") return null;
	const data = event.data;
	if (typeof data !== "object" || data === null || !("path" in data) || !("line_number" in data)) return null;
	const file = rgText(data.path);
	const number = data.line_number;
	if (!file || typeof number !== "number") return null;
	return { file, line: number, text: "lines" in data ? rgText(data.lines) : "", match: event.type === "match" };
}

function rgText(field: unknown): string {
	if (typeof field !== "object" || field === null) return "";
	if ("text" in field && typeof field.text === "string") return field.text;
	if ("bytes" in field && typeof field.bytes === "string") return Buffer.from(field.bytes, "base64").toString("utf8");
	return "";
}

// A line of `grep -n --null`: the file, a NUL, the line number, then `:` before a match or `-` before context.
function grepLine(line: string): FoundLine | null {
	const nul = line.indexOf("\0");
	if (nul === -1) return null;
	const rest = /^(\d+)([:-])/.exec(line.slice(nul + 1));
	if (!rest?.[1]) return null;
	return {
		file: line.slice(0, nul),
		line: Number(rest[1]),
		text: line.slice(nul + 1 + rest[0].length),
		match: rest[2] === ":",
	};
}
