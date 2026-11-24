import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ExtensionIssue, PackageTask } from "../shared/extensions.ts";
import { Extensions, sourceKind } from "./extensions.ts";
import type { StreamTarget } from "./streams.ts";

let root: string;
let agentDir: string;
let project: string;
let issues: ExtensionIssue[];
// The folders whose open sessions a change reloaded (null: every session), in order.
let reloads: Array<string | null>;

const write = (path: string, content: string) => {
	mkdirSync(join(path, ".."), { recursive: true });
	writeFileSync(path, content);
};
const settings = (file: string) => JSON.parse(readFileSync(file, "utf8"));

// A package in a local folder, as `diffra install ./tools` takes it: nothing is copied or installed, so no npm runs.
function localPackage(folder: string) {
	write(join(folder, "package.json"), JSON.stringify({ name: "diffra-deploy", version: "0.3.0" }));
	write(join(folder, "extensions", "deploy.ts"), "export default () => {};\n");
	write(
		join(folder, "skills", "release", "SKILL.md"),
		"---\nname: release\ndescription: Publish by hand\n---\nSteps.\n",
	);
	write(join(folder, "prompts", "ship.md"), '---\ndescription: Ship it\nargument-hint: "[version]"\n---\nShip.\n');
}

function service() {
	return new Extensions({
		agentDir,
		builtins: ["mcp", "hooks"],
		issues: () => issues,
		commit: async () => null,
		reload: async (folder) => {
			reloads.push(folder);
		},
	});
}

// The task a run ends with, followed as a window follows the `packages` stream.
async function finished(extensions: Extensions, run: () => void): Promise<PackageTask> {
	const tasks: PackageTask[] = [];
	const target: StreamTarget = {
		id: 1,
		send: (_channel, message) => tasks.push((message as { event: PackageTask }).event),
		once: () => {},
	};
	extensions.stream.subscribe(target);
	run();
	await vi.waitFor(() => expect(tasks.at(-1)?.kind).toMatch(/done|failed/), { timeout: 10_000 });
	extensions.stream.unsubscribe(target.id);
	const last = tasks.at(-1);
	if (!last) throw new Error("No task.");
	return last;
}

beforeEach(() => {
	root = mkdtempSync(join(tmpdir(), "diffra-extensions-"));
	agentDir = join(root, "agent");
	project = join(root, "project");
	mkdirSync(project, { recursive: true });
	write(join(agentDir, "settings.json"), "{}");
	issues = [];
	reloads = [];
});

afterEach(() => {
	rmSync(root, { recursive: true, force: true });
});

describe("Extensions packages", () => {
	it("installs a local package into the user's settings and lists what it provides", async () => {
		const extensions = service();
		const folder = join(root, "tools", "diffra-deploy");
		localPackage(folder);
		expect(extensions.plan(folder, "user", null)).toEqual({
			source: folder,
			scope: "user",
			kind: "local",
			folder,
			settingsFile: join(agentDir, "settings.json"),
		});
		const task = await finished(extensions, () => extensions.install(folder, "user", null));
		expect(task).toMatchObject({ kind: "done", action: "install", source: folder });
		// The SDK writes a local path relative to the settings' folder.
		expect(settings(join(agentDir, "settings.json")).packages).toEqual([join("..", "tools", "diffra-deploy")]);

		const view = await extensions.read(null);
		expect(view.packages).toHaveLength(1);
		expect(view.packages[0]).toMatchObject({ scope: "user", kind: "local", version: "0.3.0", filtered: false });
		expect(view.packages[0]?.resources.map(({ kind, name, enabled }) => [kind, name, enabled])).toEqual([
			["extensions", "deploy.ts", true],
			["skills", "release", true],
			["prompts", "ship.md", true],
		]);
		expect(view.skills).toEqual([
			expect.objectContaining({ name: "release", description: "Publish by hand", enabled: true, shadowedBy: null }),
		]);
		expect(view.prompts).toEqual([
			expect.objectContaining({ name: "ship", description: "Ship it", argumentHint: "[version]", enabled: true }),
		]);
		expect(view.skills[0]?.origin).toEqual({
			kind: "package",
			source: join("..", "tools", "diffra-deploy"),
			scope: "user",
		});
	});

	it("chooses a package's resources in one write to its filter, then updates and removes it", async () => {
		const extensions = service();
		const folder = join(root, "tools", "diffra-deploy");
		localPackage(folder);
		await finished(extensions, () => extensions.install(folder, "user", null));
		const pkg = (await extensions.read(null)).packages[0];
		if (!pkg) throw new Error("No package.");
		const skill = pkg.resources.find((resource) => resource.kind === "skills");
		const prompt = pkg.resources.find((resource) => resource.kind === "prompts");
		if (!skill || !prompt) throw new Error("No resources.");
		await extensions.choose(
			pkg.source,
			"user",
			[
				{ kind: "skills", path: skill.path, enabled: false },
				{ kind: "prompts", path: prompt.path, enabled: true },
			],
			null,
		);
		expect(settings(join(agentDir, "settings.json")).packages).toEqual([
			{ source: pkg.source, skills: [`-${join("skills", "release", "SKILL.md")}`] },
		]);
		const chosen = await extensions.read(null);
		expect(chosen.packages[0]?.filtered).toBe(true);
		expect(chosen.skills[0]?.enabled).toBe(false);
		expect(chosen.prompts[0]?.enabled).toBe(true);

		// A local package has nothing to fetch: the update ends without a change, as `diffra update` says.
		expect(await finished(extensions, () => extensions.update(pkg.source, "user", null))).toMatchObject({
			kind: "done",
			action: "update",
			results: [],
		});
		expect(await finished(extensions, () => extensions.remove(pkg.source, "user", null))).toMatchObject({
			kind: "done",
			action: "remove",
		});
		expect(settings(join(agentDir, "settings.json")).packages).toEqual([]);
		expect(readFileSync(join(folder, "package.json"), "utf8")).toContain("diffra-deploy");
		expect(await finished(extensions, () => extensions.remove(pkg.source, "user", null))).toMatchObject({
			kind: "failed",
			error: expect.stringContaining("No matching package"),
		});
	});

	it("says where npm and git sources land, and refuses what it cannot place", () => {
		const extensions = service();
		const trusted = { folder: project, trusted: true, decided: true };
		expect(extensions.plan("npm:@acme/review@1.2.0", "user", null)).toMatchObject({
			kind: "npm",
			folder: join(agentDir, "npm"),
		});
		expect(extensions.plan("git:github.com/me/prompts@main", "project", trusted)).toMatchObject({
			kind: "git",
			folder: join(project, ".diffra", "git"),
			settingsFile: join(project, ".diffra", "settings.json"),
		});
		expect(extensions.plan("./tools/x", "project", trusted)).toMatchObject({ folder: join(project, "tools", "x") });
		expect(() => extensions.plan("./tools/x", "user", null)).toThrow(/full path/);
		expect(() => extensions.plan("npm:x", "project", { ...trusted, trusted: false })).toThrow(/not trusted/);
		expect(() => extensions.plan("npm:x", "project", null)).toThrow(/Project scope/);
		expect([sourceKind("npm:x"), sourceKind("https://github.com/a/b"), sourceKind("C:\\tools\\x")]).toEqual([
			"npm",
			"git",
			"local",
		]);
	});

	it("runs one task at a time and forgets a finished one when asked", async () => {
		const extensions = service();
		const folder = join(root, "tools", "slow");
		localPackage(folder);
		const done = finished(extensions, () => extensions.install(folder, "user", null));
		expect(() => extensions.install(folder, "user", null)).toThrow(/Wait until/);
		await done;
		extensions.dismissTask();
		expect(extensions.stream.subscribe({ id: 2, send: () => {}, once: () => {} }).snapshot).toEqual({ kind: "idle" });
	});
});

describe("Extensions resources", () => {
	it("turns built-in extensions and the user's own skills and prompt templates on and off as diffra config does", async () => {
		write(join(agentDir, "skills", "notes", "SKILL.md"), "---\nname: notes\ndescription: Take notes\n---\nx\n");
		write(join(agentDir, "prompts", "fix-tests.md"), "Fix the failing tests and explain the cause\n");
		const extensions = service();
		const before = await extensions.read(null);
		expect(before.builtins).toEqual([
			{ name: "mcp", enabled: true, scope: "user" },
			{ name: "hooks", enabled: true, scope: "user" },
		]);
		expect(before.prompts[0]).toMatchObject({
			name: "fix-tests",
			description: "Fix the failing tests and explain the cause",
		});
		const notes = before.skills.find(({ name }) => name === "notes");
		const prompt = before.prompts[0];
		if (!notes || !prompt) throw new Error("No resources.");

		await extensions.toggle({ kind: "extensions", path: "builtin:mcp", enabled: false }, "user", null);
		await extensions.toggle({ kind: "skills", path: notes.resource, enabled: false }, "user", null);
		await extensions.toggle({ kind: "prompts", path: prompt.path, enabled: false }, "user", null);
		const file = settings(join(agentDir, "settings.json"));
		expect(file.extensions).toEqual(["-builtin:mcp"]);
		expect(file.skills).toEqual([`-${join("skills", "notes", "SKILL.md")}`]);
		expect(file.prompts).toEqual([`-${join("prompts", "fix-tests.md")}`]);
		const after = await extensions.read(null);
		expect(after.builtins.find(({ name }) => name === "mcp")?.enabled).toBe(false);
		expect(after.skills.find(({ name }) => name === "notes")?.enabled).toBe(false);
		expect(after.prompts[0]?.enabled).toBe(false);

		await extensions.toggle({ kind: "extensions", path: "builtin:mcp", enabled: true }, "user", null);
		expect(settings(join(agentDir, "settings.json")).extensions).toEqual(["+builtin:mcp"]);
	});

	it("overrides a built-in extension in a trusted project only where it differs from the user's choice", async () => {
		const extensions = service();
		const trusted = { folder: project, trusted: true, decided: true };
		await extensions.toggle({ kind: "extensions", path: "builtin:hooks", enabled: false }, "project", trusted);
		const file = join(project, ".diffra", "settings.json");
		expect(settings(file).extensions).toEqual(["-builtin:hooks"]);
		const view = await extensions.read(trusted);
		expect(view.builtins.find(({ name }) => name === "hooks")).toEqual({
			name: "hooks",
			enabled: false,
			scope: "project",
		});
		await extensions.toggle({ kind: "extensions", path: "builtin:hooks", enabled: true }, "project", trusted);
		expect(settings(file).extensions).toEqual([]);
	});

	it("keeps the project's resources out of an untrusted project and the other scope's switches out of reach", async () => {
		write(join(project, ".diffra", "skills", "deploy", "SKILL.md"), "---\nname: deploy\ndescription: d\n---\nx\n");
		write(join(agentDir, "skills", "notes", "SKILL.md"), "---\nname: notes\ndescription: n\n---\nx\n");
		const extensions = service();
		const untrusted = await extensions.read({ folder: project, trusted: false, decided: true });
		expect(untrusted.project?.trusted).toBe(false);
		expect(untrusted.skills.map(({ name }) => name)).toEqual(["notes"]);
		const trusted = { folder: project, trusted: true, decided: true };
		const view = await extensions.read(trusted);
		expect(view.skills.map(({ name, origin }) => [name, origin.scope])).toEqual([
			["deploy", "project"],
			["notes", "user"],
		]);
		const notes = view.skills.find(({ name }) => name === "notes");
		if (!notes) throw new Error("No skill.");
		await expect(
			extensions.toggle({ kind: "skills", path: notes.resource, enabled: false }, "project", trusted),
		).rejects.toThrow(/other scope/);
	});

	it("marks a skill another enabled skill of the same name loads before, and passes the sessions' issues on", async () => {
		write(join(project, ".diffra", "skills", "review", "SKILL.md"), "---\nname: review\ndescription: p\n---\nx\n");
		write(join(agentDir, "skills", "review", "SKILL.md"), "---\nname: review\ndescription: u\n---\nx\n");
		issues = [{ kind: "conflict", text: "/review from diffra-review renamed to /review:1" }];
		const view = await service().read({ folder: project, trusted: true, decided: true });
		const [first, second] = view.skills;
		expect(first?.shadowedBy).toBeNull();
		expect(second?.shadowedBy).toEqual({ kind: "folder", scope: "project" });
		expect(first?.origin).toEqual({ kind: "folder", scope: "project" });
		expect(view.issues).toEqual(issues);
		expect(view.offline).toBe(false);
	});
});

describe("Extensions commands", () => {
	const commandsOf = (builtins: string[]) =>
		new Extensions({ agentDir, builtins, issues: () => [], commit: async () => null, reload: async () => {} });

	it("lists the recommended built-in commands while their extensions are on, then templates and skills", async () => {
		write(join(agentDir, "skills", "notes", "SKILL.md"), "---\nname: notes\ndescription: Take notes\n---\nx\n");
		write(join(agentDir, "prompts", "fix-tests.md"), "Fix the failing tests\n");
		const extensions = commandsOf(["approval", "goals", "mcp"]);
		const names = async () => (await extensions.commands(null)).map(({ name, source }) => `${source}:${name}`);
		expect(await names()).toEqual(["extension:plan", "extension:goal", "prompt:fix-tests", "skill:skill:notes"]);

		await extensions.toggle({ kind: "extensions", path: "builtin:goals", enabled: false }, "user", null);
		const notes = (await extensions.read(null)).skills.find(({ name }) => name === "notes");
		if (!notes) throw new Error("No skill.");
		await extensions.toggle({ kind: "skills", path: notes.resource, enabled: false }, "user", null);
		expect(await names()).toEqual(["extension:plan", "prompt:fix-tests"]);
	});

	it("lists no skills when the settings turn skill commands off", async () => {
		write(join(agentDir, "skills", "notes", "SKILL.md"), "---\nname: notes\ndescription: Take notes\n---\nx\n");
		write(join(agentDir, "settings.json"), JSON.stringify({ enableSkillCommands: false }));
		const commands = await commandsOf([]).commands(null);
		expect(commands.filter(({ source }) => source === "skill")).toEqual([]);
	});
});

describe("Extensions reloads", () => {
	it("reloads every session after a change to the user's settings and a project's after a change to its own", async () => {
		write(join(agentDir, "skills", "notes", "SKILL.md"), "---\nname: notes\ndescription: Take notes\n---\nx\n");
		const extensions = service();
		const trusted = { folder: project, trusted: true, decided: true };
		const notes = (await extensions.read(null)).skills[0];
		if (!notes) throw new Error("No skill.");
		await extensions.toggle({ kind: "skills", path: notes.resource, enabled: false }, "user", trusted);
		expect(reloads).toEqual([null]);
		await extensions.toggle({ kind: "extensions", path: "builtin:hooks", enabled: false }, "project", trusted);
		expect(reloads).toEqual([null, project]);

		// An install, an update and a removal reload before their task is done, so `/` lists what they brought.
		const tasks: Array<[string, number]> = [];
		const target: StreamTarget = {
			id: 3,
			send: (_channel, message) => tasks.push([(message as { event: PackageTask }).event.kind, reloads.length]),
			once: () => {},
		};
		extensions.stream.subscribe(target);
		const tools = join(root, "tools", "project-tools");
		localPackage(tools);
		await finished(extensions, () => extensions.install(tools, "project", trusted));
		expect(reloads).toEqual([null, project, project]);
		expect(tasks.at(-1)).toEqual(["done", 3]);
		const folder = join(root, "tools", "diffra-deploy");
		localPackage(folder);
		await finished(extensions, () => extensions.install(folder, "user", null));
		expect(reloads).toEqual([null, project, project, null]);
		const pkg = (await extensions.read(null)).packages[0];
		const skill = pkg?.resources.find((resource) => resource.kind === "skills");
		if (!pkg || !skill) throw new Error("No package.");
		await extensions.choose(pkg.source, "user", [{ kind: "skills", path: skill.path, enabled: false }], null);
		expect(reloads).toHaveLength(5);
		// Choosing what already loads writes nothing and reloads nothing.
		await extensions.choose(pkg.source, "user", [{ kind: "skills", path: skill.path, enabled: false }], null);
		expect(reloads).toHaveLength(5);
		await finished(extensions, () => extensions.update(pkg.source, "user", null));
		await finished(extensions, () => extensions.remove(pkg.source, "user", null));
		expect(reloads).toEqual([null, project, project, null, null, null, null]);
		// A removal that fails changed nothing to reload.
		await finished(extensions, () => extensions.remove(pkg.source, "user", null));
		expect(reloads).toHaveLength(7);
		extensions.stream.unsubscribe(target.id);
	});

	it("finishes an install whose reload fails", async () => {
		const extensions = new Extensions({
			agentDir,
			builtins: [],
			issues: () => [],
			commit: async () => null,
			reload: async () => {
				throw new Error("A session would not reload.");
			},
		});
		const folder = join(root, "tools", "diffra-deploy");
		localPackage(folder);
		const error = vi.spyOn(console, "error").mockImplementation(() => {});
		expect(await finished(extensions, () => extensions.install(folder, "user", null))).toMatchObject({
			kind: "done",
			action: "install",
		});
		expect(error).toHaveBeenCalledWith(expect.stringContaining("could not reload"), expect.any(Error));
		error.mockRestore();
	});
});
