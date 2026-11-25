import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DesktopStore } from "./store.ts";

let dir: string;
let file: string;

beforeEach(() => {
	dir = mkdtempSync(join(tmpdir(), "diffra-store-"));
	file = join(dir, "desktop-state.json");
});

afterEach(() => {
	rmSync(dir, { recursive: true, force: true });
});

describe("DesktopStore", () => {
	it("starts from defaults when the file is missing, and writes nothing until a change", () => {
		const store = DesktopStore.open(file);
		expect(store.opening).toEqual({ kind: "missing" });
		expect(store.state).toEqual({ version: 3, settings: { language: "system" }, workspaces: [], sessions: {} });
		expect(existsSync(file)).toBe(false);
	});

	it("saves changes and reads them back", () => {
		const store = DesktopStore.open(file);
		store.update((state) => ({ ...state, settings: { language: "en", transcriptDetail: "verbose" } }));
		const reopened = DesktopStore.open(file);
		expect(reopened.opening).toEqual({ kind: "loaded" });
		expect(reopened.state.settings).toEqual({ language: "en", transcriptDetail: "verbose" });
	});

	it("reads a file from before the transcript detail setting, which then is unset", () => {
		writeFileSync(
			file,
			JSON.stringify({ version: 3, settings: { language: "zh-CN" }, workspaces: [], sessions: {} }),
		);
		const store = DesktopStore.open(file);
		expect(store.opening).toEqual({ kind: "loaded" });
		expect(store.state.settings.transcriptDetail).toBeUndefined();
	});

	it("reads a file from before SSH servers without any, and keeps the servers once added", () => {
		writeFileSync(file, JSON.stringify({ version: 3, settings: { language: "en" }, workspaces: [], sessions: {} }));
		const store = DesktopStore.open(file);
		expect(store.opening).toEqual({ kind: "loaded" });
		expect(store.state.servers).toBeUndefined();
		const servers = [
			{ id: "s1", name: "prod", spec: { kind: "alias", alias: "prod" } },
			{
				id: "s2",
				name: "box",
				spec: { kind: "host", host: "10.0.0.2", port: 2222, user: null, identityFile: null },
			},
		] as const;
		store.update((state) => ({ ...state, servers: [...servers] }));
		expect(DesktopStore.open(file).state.servers).toEqual(servers);
	});

	it("reads workspaces from before remote ones as this machine's, and keeps a remote workspace's machine", () => {
		const local = { id: "w1", folder: join(dir, "project") };
		writeFileSync(
			file,
			JSON.stringify({ version: 3, settings: { language: "en" }, workspaces: [local], sessions: {} }),
		);
		const store = DesktopStore.open(file);
		expect(store.opening).toEqual({ kind: "loaded" });
		expect(store.state.workspaces).toEqual([local]);
		const remote = {
			id: "w2",
			folder: join(dir, "remote", "s1", "srv", "app"),
			remote: { machine: { kind: "ssh", serverId: "s1" }, path: "/srv/app" },
		} as const;
		const distro = {
			id: "w3",
			folder: join(dir, "remote", "wsl-Ubuntu", "home", "u"),
			remote: { machine: { kind: "wsl", distro: "Ubuntu" }, path: "/home/u" },
		} as const;
		store.update((state) => ({ ...state, workspaces: [local, remote, distro] }));
		expect(DesktopStore.open(file).state.workspaces).toEqual([local, remote, distro]);
	});

	it("keeps the settings pages' desktop settings, and a file without them reads them as unset", () => {
		const store = DesktopStore.open(file);
		store.update((state) => ({
			...state,
			settings: {
				language: "zh-CN",
				notifications: false,
				closeLastWindow: "quit",
				appearance: "dark",
				accent: "cyan",
				uiFont: "system",
				codeFont: "cascadia",
				sendWhileRunning: "follow-up",
				enterKey: "mod-enter",
			},
		}));
		expect(DesktopStore.open(file).state.settings).toEqual({
			language: "zh-CN",
			notifications: false,
			closeLastWindow: "quit",
			appearance: "dark",
			accent: "cyan",
			uiFont: "system",
			codeFont: "cascadia",
			sendWhileRunning: "follow-up",
			enterKey: "mod-enter",
		});
		writeFileSync(
			file,
			JSON.stringify({ version: 3, settings: { language: "en", accent: "orange" }, workspaces: [], sessions: {} }),
		);
		// An accent this version does not know makes the file unreadable, so it is moved aside, never half read.
		expect(DesktopStore.open(file).opening.kind).toBe("invalid");
	});

	it("reads a file from before the default workspace and the projects' marks, and keeps them once set", () => {
		writeFileSync(
			file,
			JSON.stringify({
				version: 3,
				settings: { language: "en" },
				workspaces: [{ id: "w1", folder: dir, name: "Project" }],
				sessions: {},
			}),
		);
		const store = DesktopStore.open(file);
		expect(store.opening).toEqual({ kind: "loaded" });
		expect(store.state.workspaces).toEqual([{ id: "w1", folder: dir, name: "Project" }]);
		const workspaces = [
			{ id: "w1", folder: dir, name: "Project", pinned: true, archivedAt: 1_800_000_000_000 },
			{ id: "d", folder: join(dir, "Diffra"), default: true, worktrees: [join(dir, "earlier")] },
		];
		store.update((state) => ({ ...state, workspaces }));
		const reopened = DesktopStore.open(file);
		expect(reopened.opening).toEqual({ kind: "loaded" });
		expect(reopened.state.version).toBe(3);
		expect(reopened.state.workspaces).toEqual(workspaces);
	});

	it("keeps the right panel's width, and loads the widths earlier versions kept per pane", () => {
		const store = DesktopStore.open(file);
		expect(store.state.panel).toBeUndefined();
		store.update((state) => ({ ...state, panel: { widths: { monitor: 360, plan: 480 } } }));
		expect(DesktopStore.open(file).state.panel).toEqual({ widths: { monitor: 360, plan: 480 } });
	});

	it("writes through a temp file and leaves no temp file behind", () => {
		const store = DesktopStore.open(file);
		store.update((state) => ({
			...state,
			window: { x: 10, y: 20, width: 1200, height: 800, maximized: false },
		}));
		expect(readdirSync(dir)).toEqual(["desktop-state.json"]);
		expect(JSON.parse(readFileSync(file, "utf8")).window.width).toBe(1200);
	});

	it("reads a version 1 file as version 3 without workspaces, and saves it as version 3", () => {
		const window = { x: 1, y: 2, width: 1000, height: 700, maximized: true };
		writeFileSync(file, JSON.stringify({ version: 1, settings: { language: "en" }, window }));
		const store = DesktopStore.open(file);
		expect(store.opening).toEqual({ kind: "loaded" });
		expect(store.state).toEqual({ version: 3, settings: { language: "en" }, window, workspaces: [], sessions: {} });
		store.update((state) => ({ ...state, workspaces: [{ id: "w1", folder: dir }] }));
		expect(JSON.parse(readFileSync(file, "utf8"))).toMatchObject({ version: 3, workspaces: [{ id: "w1" }] });
	});

	it("reads a version 2 file as version 3, keeping its workspaces, with no session flags", () => {
		writeFileSync(
			file,
			JSON.stringify({ version: 2, settings: { language: "en" }, workspaces: [{ id: "w1", folder: dir }] }),
		);
		const store = DesktopStore.open(file);
		expect(store.state).toEqual({
			version: 3,
			settings: { language: "en" },
			workspaces: [{ id: "w1", folder: dir }],
			sessions: {},
		});
	});

	it("never writes to a file from a newer version", () => {
		const newer = `${JSON.stringify({ version: 4, settings: { language: "en", theme: "dark" } })}\n`;
		writeFileSync(file, newer);
		const store = DesktopStore.open(file);
		expect(store.opening).toEqual({ kind: "newer", version: 4 });
		expect(store.state.settings.language).toBe("system");
		store.update((state) => ({ ...state, settings: { language: "zh-CN" } }));
		expect(store.state.settings.language).toBe("zh-CN");
		expect(readFileSync(file, "utf8")).toBe(newer);
	});

	it("moves an unreadable file aside, keeps it, and starts from defaults", () => {
		for (const content of ["{ not json", JSON.stringify({ version: 1, settings: { language: "fr" } })]) {
			writeFileSync(file, content);
			const store = DesktopStore.open(file, new Date("2026-11-22T10:20:30Z"));
			expect(store.opening).toEqual({ kind: "invalid", movedTo: `${file}.invalid-20261122102030` });
			expect(store.state.settings.language).toBe("system");
			expect(existsSync(file)).toBe(false);
			expect(readFileSync(`${file}.invalid-20261122102030`, "utf8")).toBe(content);
			rmSync(`${file}.invalid-20261122102030`);
		}
	});
});
