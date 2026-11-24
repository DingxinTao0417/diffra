// The user's `~/.ssh/known_hosts`, as OpenSSH reads and writes it: which key a server must show. A server whose key
// matches an entry for its name is known; a name with no entry of that key type is unknown, and the user is shown
// the key's SHA256 fingerprint to accept, which appends an entry; a name whose entry of that type holds another key
// has changed, and the connection is refused (OpenSSH's "REMOTE HOST IDENTIFICATION HAS CHANGED"), never accepted
// silently. Hashed names (`|1|salt|hash`), patterns with `*`, `?` and `!`, `[host]:port`, and `@revoked` are read;
// `@cert-authority` lines are skipped, as Diffra checks plain host keys only.
import { createHash, createHmac } from "node:crypto";
import { appendFileSync, chmodSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";

/** What known_hosts says about a server's key. */
export type HostKeyCheck =
	| { kind: "known" }
	| { kind: "unknown"; keyType: string; fingerprint: string }
	| { kind: "changed"; keyType: string; fingerprint: string; line: number }
	| { kind: "revoked"; keyType: string; fingerprint: string };

/** The name a server has in known_hosts: the host, or `[host]:port` off port 22. */
export function hostKeyName(host: string, port: number): string {
	return port === 22 ? host : `[${host}]:${port}`;
}

/** The key's type, from the key blob the server sent (its first SSH string). */
export function keyType(key: Buffer): string {
	const length = key.length >= 4 ? key.readUInt32BE(0) : 0;
	return key.subarray(4, 4 + length).toString("latin1");
}

/** The SHA256 fingerprint OpenSSH prints: `SHA256:` and the unpadded base64 of the key blob's hash. */
export function fingerprint(key: Buffer): string {
	return `SHA256:${createHash("sha256").update(key).digest("base64").replace(/=+$/, "")}`;
}

/** Checks the key `host` (port `port`) showed against the file; a missing file knows no host. */
export function checkHostKey(file: string, host: string, port: number, key: Buffer): HostKeyCheck {
	const name = hostKeyName(host, port);
	const type = keyType(key);
	const print = fingerprint(key);
	const blob = key.toString("base64");
	let changed: number | null = null;
	let known = false;
	const lines = existsSync(file) ? readFileSync(file, "utf8").split(/\r?\n/) : [];
	for (const [index, raw] of lines.entries()) {
		const line = raw.trim();
		if (line === "" || line.startsWith("#")) continue;
		const fields = line.split(/\s+/);
		const marker = fields[0]?.startsWith("@") ? fields.shift() : undefined;
		const [hosts, entryType, entryKey] = fields;
		if (!hosts || !entryType || !entryKey || marker === "@cert-authority") continue;
		if (!matchesHost(hosts, name)) continue;
		if (marker === "@revoked") {
			if (entryKey === blob) return { kind: "revoked", keyType: type, fingerprint: print };
			continue;
		}
		if (entryType !== type) continue;
		if (entryKey === blob) known = true;
		else changed ??= index + 1;
	}
	// OpenSSH accepts a key any matching line holds, even when another line for the name holds an older one.
	if (known) return { kind: "known" };
	if (changed !== null) return { kind: "changed", keyType: type, fingerprint: print, line: changed };
	return { kind: "unknown", keyType: type, fingerprint: print };
}

/** Appends an entry for the server's key, making the file (and `~/.ssh`, private to the user) when missing. */
export function addHostKey(file: string, host: string, port: number, key: Buffer): void {
	const folder = dirname(file);
	if (!existsSync(folder)) mkdirSync(folder, { recursive: true, mode: 0o700 });
	const existing = existsSync(file) ? readFileSync(file, "utf8") : null;
	const separator = existing && !existing.endsWith("\n") ? "\n" : "";
	appendFileSync(file, `${separator}${hostKeyName(host, port)} ${keyType(key)} ${key.toString("base64")}\n`);
	if (existing === null) chmodSync(file, 0o600);
}

// Whether an entry's host field (comma-separated names, patterns or one hashed name) names `name`.
function matchesHost(field: string, name: string): boolean {
	if (field.startsWith("|1|")) {
		const [, , salt, hash] = field.split("|");
		if (!salt || !hash) return false;
		return createHmac("sha1", Buffer.from(salt, "base64")).update(name).digest("base64") === hash;
	}
	let matched = false;
	for (const pattern of field.split(",")) {
		const negated = pattern.startsWith("!");
		if (!matchesPattern(negated ? pattern.slice(1) : pattern, name)) continue;
		if (negated) return false;
		matched = true;
	}
	return matched;
}

function matchesPattern(pattern: string, name: string): boolean {
	const source = pattern
		.replace(/[.+^${}()|[\]\\]/g, "\\$&")
		.replaceAll("*", ".*")
		.replaceAll("?", ".");
	return new RegExp(`^${source}$`, "i").test(name);
}
