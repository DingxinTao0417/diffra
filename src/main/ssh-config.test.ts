import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { concreteAliases, hasAlias, parseJump, readSshConfig, resolveHost } from "./ssh-config.ts";

let home: string;
let sshDir: string;

beforeEach(() => {
	home = mkdtempSync(join(tmpdir(), "diffra-sshconfig-"));
	sshDir = join(home, ".ssh");
	mkdirSync(join(sshDir, "config.d"), { recursive: true });
});

afterEach(() => {
	rmSync(home, { recursive: true, force: true });
});

const read = () => readSshConfig(join(sshDir, "config"), sshDir, home);

describe("readSshConfig", () => {
	it("reads a missing file as an empty config", () => {
		const { config, errors } = read();
		expect(concreteAliases(config)).toEqual([]);
		expect(errors).toEqual([]);
	});

	it("reads Include globs relative to ~/.ssh, nested, in sorted order", () => {
		writeFileSync(join(sshDir, "config"), "Include config.d/*.conf\n\nHost main\n  HostName main.example\n");
		writeFileSync(join(sshDir, "config.d", "b.conf"), "Host bravo\n  HostName b.example\n");
		writeFileSync(join(sshDir, "config.d", "a.conf"), "Include ~/.ssh/nested\nHost alpha\n  HostName a.example\n");
		writeFileSync(join(sshDir, "nested"), "Host nested\n  HostName n.example\n");
		writeFileSync(join(sshDir, "config.d", "skip.txt"), "Host skipped\n");
		const { config } = read();
		expect(concreteAliases(config)).toEqual(["nested", "alpha", "bravo", "main"]);
		expect(resolveHost(config, "bravo", home, "me").host).toBe("b.example");
	});

	it("applies an Include inside a Host block to that block only", () => {
		writeFileSync(join(sshDir, "config"), "Host web\n  Include web.conf\n\nHost other\n  HostName other.example\n");
		writeFileSync(join(sshDir, "web.conf"), "User deploy\nPort 2200\n");
		const { config } = read();
		expect(resolveHost(config, "web", home, "me")).toMatchObject({ user: "deploy", port: 2200 });
		expect(resolveHost(config, "other", home, "me")).toMatchObject({ user: null, port: 22 });
	});

	it("stops at includes nested too deep, saying why", () => {
		writeFileSync(join(sshDir, "config"), "Include loop\n");
		writeFileSync(join(sshDir, "loop"), "Include loop\n");
		expect(read().errors[0]).toMatch(/nested more than 16 levels/);
	});
});

describe("concreteAliases", () => {
	it("offers concrete aliases only: not wildcard-only, negated or pattern entries", () => {
		writeFileSync(
			join(sshDir, "config"),
			"Host *\n  User everyone\nHost *.internal db?\n  User x\nHost prod staging !old\n  User y\nHost prod\n  Port 2\n",
		);
		const { config } = read();
		expect(concreteAliases(config)).toEqual(["prod", "staging"]);
		expect(hasAlias(config, "staging")).toBe(true);
		expect(hasAlias(config, "db1")).toBe(false);
	});
});

describe("resolveHost", () => {
	it("resolves HostName, User, Port and IdentityFile, the first value winning and Host * last", () => {
		writeFileSync(
			join(sshDir, "config"),
			[
				"Host prod",
				"  HostName 10.0.0.5",
				"  User deploy",
				"  Port 2222",
				"  IdentityFile ~/.ssh/prod_key",
				"  IdentityFile %d/.ssh/%r_%h",
				"  IdentitiesOnly yes",
				"Host *",
				"  User nobody",
				"  Port 22",
				"  IdentityAgent none",
				"",
			].join("\n"),
		);
		const { config } = read();
		expect(resolveHost(config, "prod", home, "me")).toEqual({
			host: "10.0.0.5",
			port: 2222,
			user: "deploy",
			identityFiles: [join(home, ".ssh/prod_key"), `${home}/.ssh/deploy_10.0.0.5`],
			identitiesOnly: true,
			identityAgent: "none",
			jumps: [],
		});
		expect(resolveHost(config, "other.example", home, "me")).toMatchObject({ host: "other.example", user: "nobody" });
	});

	it("reads ProxyJump as a list of hops, and none as no hops", () => {
		writeFileSync(
			join(sshDir, "config"),
			"Host inner\n  ProxyJump bastion,ops@gate.example:2022\nHost direct\n  ProxyJump none\n",
		);
		const { config } = read();
		expect(resolveHost(config, "inner", home, "me").jumps).toEqual(["bastion", "ops@gate.example:2022"]);
		expect(resolveHost(config, "direct", home, "me").jumps).toEqual([]);
	});

	it("never runs a Match exec command", () => {
		const marker = join(home, "ran");
		writeFileSync(join(sshDir, "config"), `Match exec "touch ${marker.replaceAll("\\", "/")}"\n  User matched\n`);
		const { config } = read();
		expect(resolveHost(config, "any", home, "me").user).toBeNull();
		expect(existsSync(marker)).toBe(false);
	});
});

describe("parseJump", () => {
	it("splits user, host and port, with an IPv6 address in brackets", () => {
		expect(parseJump("bastion")).toEqual({ user: null, host: "bastion", port: null });
		expect(parseJump("ops@gate.example:2022")).toEqual({ user: "ops", host: "gate.example", port: 2022 });
		expect(parseJump("root@[::1]:22")).toEqual({ user: "root", host: "::1", port: 22 });
	});
});
