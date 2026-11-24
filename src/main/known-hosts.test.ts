import { createHash, createHmac } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import ssh2 from "ssh2";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { addHostKey, checkHostKey, fingerprint, hostKeyName, keyType } from "./known-hosts.ts";
import { testKeyPair } from "./ssh-test-server.ts";

let dir: string;
let file: string;

beforeEach(() => {
	dir = mkdtempSync(join(tmpdir(), "diffra-knownhosts-"));
	file = join(dir, "ssh", "known_hosts");
});

afterEach(() => {
	rmSync(dir, { recursive: true, force: true });
});

function newKey(type: "ed25519" | "ecdsa" = "ed25519"): Buffer {
	const pair = type === "ecdsa" ? ssh2.utils.generateKeyPairSync("ecdsa", { bits: 256 }) : testKeyPair();
	const parsed = ssh2.utils.parseKey(pair.public);
	if (parsed instanceof Error) throw parsed;
	return parsed.getPublicSSH();
}

describe("known_hosts", () => {
	it("names a server, its key's type and its SHA256 fingerprint as OpenSSH does", () => {
		const key = newKey();
		expect(hostKeyName("example.com", 22)).toBe("example.com");
		expect(hostKeyName("example.com", 2222)).toBe("[example.com]:2222");
		expect(keyType(key)).toBe("ssh-ed25519");
		expect(fingerprint(key)).toBe(`SHA256:${createHash("sha256").update(key).digest("base64").replace(/=+$/, "")}`);
	});

	it("knows no host without a file, and adds one in OpenSSH's format, making the folder", () => {
		const key = newKey();
		expect(checkHostKey(file, "example.com", 2222, key)).toEqual({
			kind: "unknown",
			keyType: "ssh-ed25519",
			fingerprint: fingerprint(key),
		});
		addHostKey(file, "example.com", 2222, key);
		expect(readFileSync(file, "utf8")).toBe(`[example.com]:2222 ssh-ed25519 ${key.toString("base64")}\n`);
		expect(checkHostKey(file, "example.com", 2222, key)).toEqual({ kind: "known" });
		// The same name on another port is another server.
		expect(checkHostKey(file, "example.com", 22, key).kind).toBe("unknown");
	});

	it("appends after a last line without a newline", () => {
		const key = newKey();
		addHostKey(file, "a.example", 22, key);
		writeFileSync(file, readFileSync(file, "utf8").trimEnd());
		addHostKey(file, "b.example", 22, key);
		expect(
			readFileSync(file, "utf8")
				.split("\n")
				.map((line) => line.split(" ")[0]),
		).toEqual(["a.example", "b.example", ""]);
	});

	it("matches patterns, comma lists, negations and hashed names", () => {
		const key = newKey();
		const blob = key.toString("base64");
		const salt = Buffer.from("0123456789abcdef0123");
		const hashed = `|1|${salt.toString("base64")}|${createHmac("sha1", salt).update("hidden.example").digest("base64")}`;
		addHostKey(file, "placeholder", 22, key);
		writeFileSync(
			file,
			[
				`# a comment`,
				`*.corp.example,!bad.corp.example ssh-ed25519 ${blob}`,
				`alias,10.0.0.1 ssh-ed25519 ${blob}`,
				`${hashed} ssh-ed25519 ${blob}`,
				"",
			].join("\n"),
		);
		expect(checkHostKey(file, "web.corp.example", 22, key).kind).toBe("known");
		expect(checkHostKey(file, "bad.corp.example", 22, key).kind).toBe("unknown");
		expect(checkHostKey(file, "10.0.0.1", 22, key).kind).toBe("known");
		expect(checkHostKey(file, "hidden.example", 22, key).kind).toBe("known");
	});

	it("says a key changed when the name's entry of that type holds another key, with its line", () => {
		const old = newKey();
		const key = newKey();
		addHostKey(file, "example.com", 22, newKey("ecdsa"));
		addHostKey(file, "example.com", 22, old);
		expect(checkHostKey(file, "example.com", 22, key)).toEqual({
			kind: "changed",
			keyType: "ssh-ed25519",
			fingerprint: fingerprint(key),
			line: 2,
		});
	});

	it("refuses a revoked key and skips certificate authorities", () => {
		const key = newKey();
		addHostKey(file, "placeholder", 22, key);
		writeFileSync(
			file,
			`@cert-authority * ssh-ed25519 ${key.toString("base64")}\n@revoked example.com ssh-ed25519 ${key.toString("base64")}\n`,
		);
		expect(checkHostKey(file, "example.com", 22, key).kind).toBe("revoked");
		expect(checkHostKey(file, "other.com", 22, key).kind).toBe("unknown");
	});
});
