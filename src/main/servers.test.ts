import { EventEmitter } from "node:events";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Servers } from "./servers.ts";
import { startTestServer, type TestServer, testKeyPair } from "./ssh-test-server.ts";
import { DesktopStore } from "./store.ts";
import type { SpawnPty } from "./terminal-service.ts";
import type { SpawnWsl, WslProcess } from "./wsl-machine.ts";

class Listing extends EventEmitter implements WslProcess {
	readonly stdout = new PassThrough();
	readonly stderr = new PassThrough();
	readonly stdin = new PassThrough();

	constructor(text: string, code: number) {
		super();
		setImmediate(() => {
			this.stdout.end(Buffer.from(text, "utf16le"));
			this.stderr.end();
			this.emit("close", code);
		});
	}

	kill(): void {}
}

const noPty: SpawnPty = () => {
	throw new Error("not in this test");
};

let dir: string;
let home: string;
let sshDir: string;
let store: DesktopStore;
let changes: number;

beforeEach(() => {
	dir = realpathSync(mkdtempSync(join(tmpdir(), "diffra-servers-")));
	home = join(dir, "home");
	sshDir = join(home, ".ssh");
	mkdirSync(sshDir, { recursive: true });
	store = DesktopStore.open(join(dir, "desktop-state.json"));
	changes = 0;
});

afterEach(() => {
	rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

function servers(spawnWsl: SpawnWsl | null = null): Servers {
	return new Servers({
		store,
		sshDir,
		home,
		agent: null,
		spawnWsl,
		spawnPty: noPty,
		promptTimeoutMs: 5000,
		onChange: () => {
			changes += 1;
		},
	});
}

describe("Servers: the store", () => {
	it("adds, edits and removes servers, kept in the desktop store", () => {
		const list = servers();
		const id = list.add(" box ", { kind: "host", host: "10.0.0.2", port: 2222, user: "me", identityFile: null });
		expect(store.state.servers).toEqual([
			{ id, name: "box", spec: { kind: "host", host: "10.0.0.2", port: 2222, user: "me", identityFile: null } },
		]);
		expect(list.view().servers[0]).toMatchObject({
			name: "box",
			address: "me@10.0.0.2:2222",
			state: { kind: "disconnected", reason: null },
			lastError: null,
		});
		list.update(id, "renamed", { kind: "host", host: "10.0.0.3", port: 22, user: null, identityFile: null });
		expect(list.view().servers[0]).toMatchObject({ name: "renamed", address: "10.0.0.3:22" });
		list.remove(id);
		expect(store.state.servers).toEqual([]);
		expect(() => list.remove(id)).toThrow(/No server/);
		expect(changes).toBe(3);
	});

	it("imports the config's concrete aliases not added yet, resolving each to its address", () => {
		writeFileSync(
			join(sshDir, "config"),
			"Include extra\nHost prod\n  HostName 10.0.0.5\n  User deploy\nHost *.corp\n  User x\nHost *\n  Port 2200\n",
		);
		writeFileSync(join(sshDir, "extra"), "Host staging\n  HostName stage.example\n");
		const list = servers();
		expect(list.importable()).toEqual({
			file: join(sshDir, "config"),
			exists: true,
			hosts: [
				{ alias: "staging", address: "stage.example:2200" },
				{ alias: "prod", address: "deploy@10.0.0.5:2200" },
			],
			errors: [],
		});
		list.importAliases(["prod"]);
		expect(list.importable().hosts.map(({ alias }) => alias)).toEqual(["staging"]);
		expect(list.view().servers).toMatchObject([{ name: "prod", spec: { kind: "alias", alias: "prod" } }]);
		expect(() => list.importAliases(["gone"])).toThrow(/not a Host/);
		expect(() => list.add("again", { kind: "alias", alias: "prod" })).toThrow(/added already/);
	});

	it("reads an alias from the config each time: an edit there applies, and a removed alias says so", () => {
		writeFileSync(join(sshDir, "config"), "Host prod\n  HostName one.example\n");
		const list = servers();
		list.importAliases(["prod"]);
		expect(list.view().servers[0]?.address).toBe("one.example:22");
		writeFileSync(join(sshDir, "config"), "Host prod\n  HostName two.example\n");
		expect(list.view().servers[0]?.address).toBe("two.example:22");
		writeFileSync(join(sshDir, "config"), "");
		expect(list.view().servers[0]?.address).toBeNull();
	});
});

describe("Servers: WSL", () => {
	it("is absent where there is no WSL", async () => {
		expect((await servers(null).refresh()).wsl).toEqual({ kind: "absent" });
	});

	it("says WSL is not installed when wsl.exe fails", async () => {
		const list = servers(() => new Listing("Class not registered\r\n", 1));
		expect((await list.refresh()).wsl).toEqual({ kind: "unavailable", reason: "Class not registered" });
		expect(() => list.machine("wsl:Ubuntu")).toThrow(/No WSL distro/);
	});

	it("lists the distros as machines of their own", async () => {
		const list = servers(() => new Listing("Ubuntu\r\nDebian\r\n", 0));
		expect((await list.refresh()).wsl).toEqual({
			kind: "available",
			distros: [
				{ id: "wsl:Ubuntu", name: "Ubuntu", state: { kind: "disconnected", reason: null }, lastError: null },
				{ id: "wsl:Debian", name: "Debian", state: { kind: "disconnected", reason: null }, lastError: null },
			],
		});
		expect(list.machine("wsl:Debian").kind).toBe("wsl");
	});
});

describe("Servers: connections", () => {
	let server: TestServer;
	let keyFile: string;

	beforeEach(async () => {
		const pair = testKeyPair();
		keyFile = join(sshDir, "id_test");
		writeFileSync(keyFile, pair.private);
		mkdirSync(join(dir, "remote"));
		server = await startTestServer({ home: join(dir, "remote"), user: "tester", keys: [pair.public] });
		writeFileSync(
			join(sshDir, "known_hosts"),
			`[127.0.0.1]:${server.port} ssh-ed25519 ${server.hostKey.toString("base64")}\n`,
		);
	});

	afterEach(async () => {
		await server.close();
	});

	it("tests a server: connects, runs uname -a and reports the system and home folder", async () => {
		const list = servers();
		const id = list.add("test", {
			kind: "host",
			host: "127.0.0.1",
			port: server.port,
			user: "tester",
			identityFile: keyFile,
		});
		const tested = await list.test(id);
		expect(tested.home).toBe(server.home);
		expect(tested.uname.length).toBeGreaterThan(0);
		expect(list.view().servers[0]?.state).toEqual({ kind: "connected" });
		const folder = await list.listDir(id, null);
		expect(folder.path).toBe(server.home);
		list.disconnect(id);
		expect(list.view().servers[0]?.state).toEqual({ kind: "disconnected", reason: null });
		list.dispose();
	});

	it("keeps the last error after a failed connection", async () => {
		const list = servers();
		const id = list.add("wrong", {
			kind: "host",
			host: "127.0.0.1",
			port: server.port,
			user: "nobody",
			identityFile: keyFile,
		});
		await expect(list.connect(id)).rejects.toThrow(/could not sign in/);
		expect(list.view().servers[0]).toMatchObject({
			state: { kind: "failed" },
			lastError: expect.stringMatching(/sign in/),
		});
	});

	it("resolves an alias through the config with its user, port and key", async () => {
		writeFileSync(
			join(sshDir, "config"),
			`Host local\n  HostName 127.0.0.1\n  Port ${server.port}\n  User tester\n  IdentityFile ~/.ssh/id_test\n`,
		);
		const list = servers();
		list.importAliases(["local"]);
		const id = list.view().servers[0]?.id ?? "";
		expect((await list.listDir(id, null)).path).toBe(server.home);
		list.dispose();
	});
});
