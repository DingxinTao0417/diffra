import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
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
		expect(await new Permissions(agentDir).read()).toEqual({
			approvalMode: "yolo",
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
		expect(await permissions.read()).toMatchObject({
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
		await permissions.setApprovalMode("default");
		expect((await permissions.read()).approvalMode).toBe("default");
		const saved = JSON.parse(readFileSync(file, "utf8"));
		expect(saved).toMatchObject({
			defaultProvider: "faux",
			approvalMode: "default",
			sandbox: { mode: "workspace-write" },
		});
	});
});
