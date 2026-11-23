import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SettingsManager } from "@diffra-ai/cli";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Permissions } from "./permission-settings.ts";

let agentDir: string;

beforeEach(() => {
	agentDir = mkdtempSync(join(tmpdir(), "diffra-permissions-"));
});

afterEach(() => {
	rmSync(agentDir, { recursive: true, force: true });
});

describe("Permissions", () => {
	it("reads the CLI's defaults when the settings say nothing", async () => {
		expect(await new Permissions(agentDir).read(null)).toEqual({
			approvalMode: "yolo",
			project: null,
			autoMode: {
				allow: [],
				softDeny: [],
				hardDeny: [],
				environment: [],
				classifyAllShell: false,
				timeoutMs: 10_000,
			},
			sandbox: { mode: "off", network: false, writableRoots: [], windows: "unelevated" },
			file: join(agentDir, "settings.json"),
		});
	});

	it("reads Auto-approve's hints and the sandbox, and saves the default mode next to them", async () => {
		const file = join(agentDir, "settings.json");
		writeFileSync(
			file,
			JSON.stringify({
				defaultProvider: "faux",
				permissions: {
					autoMode: {
						hints: {
							allow: ["running tests"],
							softDeny: ["git push"],
							deny: ["migrations"],
							hardDeny: ["rm -rf /"],
						},
						environment: ["monorepo"],
						classifyAllShell: true,
						classifier: { timeouts: { stage1Ms: 5000 } },
					},
				},
				sandbox: { mode: "workspace-write", network: true, writableRoots: ["~/.npm"] },
			}),
		);
		const permissions = new Permissions(agentDir);
		expect(await permissions.read(null)).toMatchObject({
			autoMode: {
				allow: ["running tests"],
				softDeny: ["git push", "migrations"],
				hardDeny: ["rm -rf /"],
				environment: ["monorepo"],
				classifyAllShell: true,
				timeoutMs: 5000,
			},
			sandbox: { mode: "workspace-write", network: true, writableRoots: ["~/.npm"] },
		});
		await permissions.setApprovalMode("default", null);
		expect((await permissions.read(null)).approvalMode).toBe("default");
		const saved = JSON.parse(readFileSync(file, "utf8"));
		expect(saved).toMatchObject({
			defaultProvider: "faux",
			approvalMode: "default",
			sandbox: { mode: "workspace-write" },
		});
	});

	it("saves a project's approval mode in its .diffra/settings.json, which the CLI reads there and nowhere else", async () => {
		const project = join(agentDir, "project");
		mkdirSync(project);
		const permissions = new Permissions(agentDir);
		expect((await permissions.read({ folder: project, trusted: true })).project).toEqual({
			folder: project,
			file: join(project, ".diffra", "settings.json"),
			trusted: true,
			approvalMode: null,
		});
		await permissions.setApprovalMode("auto", project);
		expect(JSON.parse(readFileSync(join(project, ".diffra", "settings.json"), "utf8"))).toEqual({
			approvalMode: "auto",
		});
		expect((await permissions.read({ folder: project, trusted: true })).project?.approvalMode).toBe("auto");
		expect((await permissions.read(null)).approvalMode).toBe("yolo");
		expect(SettingsManager.create(project, agentDir).getApprovalMode()).toBe("auto");
		expect(SettingsManager.create(agentDir, agentDir, { projectTrusted: false }).getApprovalMode()).toBe("yolo");
	});

	it("shows a project's mode the file holds when the folder is not trusted, and an unknown mode as unset", async () => {
		const project = join(agentDir, "project");
		mkdirSync(join(project, ".diffra"), { recursive: true });
		writeFileSync(join(project, ".diffra", "settings.json"), JSON.stringify({ approvalMode: "default" }));
		const permissions = new Permissions(agentDir);
		expect((await permissions.read({ folder: project, trusted: false })).project).toMatchObject({
			trusted: false,
			approvalMode: "default",
		});
		writeFileSync(join(project, ".diffra", "settings.json"), JSON.stringify({ approvalMode: "careful" }));
		expect((await permissions.read({ folder: project, trusted: true })).project?.approvalMode).toBeNull();
	});
});
