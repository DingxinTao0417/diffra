import { describe, expect, it } from "vitest";
import { fileReference, insideFolder, latestEdit, paletteSession, stepFile } from "./files.ts";
import type { SessionSummary } from "./ipc.ts";
import type { TranscriptItem } from "./session.ts";

describe("stepFile", () => {
	it("opens what Read read at its first line, what Write wrote, and what Edit changed at its first changed line", () => {
		expect(stepFile({ kind: "read", path: "src/todo.js", lines: "14-25" })).toEqual({
			path: "src/todo.js",
			lines: { start: 14, end: 25 },
		});
		expect(stepFile({ kind: "read", path: "src/todo.js", lines: "19" })).toEqual({
			path: "src/todo.js",
			lines: { start: 19, end: 19 },
		});
		expect(stepFile({ kind: "write", path: "docs/notes.md" })).toEqual({ path: "docs/notes.md", lines: null });
		expect(
			stepFile({
				kind: "edit",
				path: "src/todo.js",
				change: {
					added: 1,
					removed: 1,
					diff: {
						lines: [
							{ kind: "ctx", number: 18, text: "  // marks the todo" },
							{ kind: "del", number: 19, text: "old" },
							{ kind: "add", number: 19, text: "new" },
						],
						hidden: 0,
					},
				},
			}),
		).toEqual({ path: "src/todo.js", lines: { start: 19, end: 19 } });
		expect(stepFile({ kind: "edit", path: "src/todo.js", change: null })).toEqual({
			path: "src/todo.js",
			lines: null,
		});
	});

	it("opens nothing for other steps and for files outside the session's folder", () => {
		expect(stepFile({ kind: "read", path: "C:\\Users\\me\\notes.txt", lines: null })).toBeNull();
		expect(stepFile({ kind: "read", path: "/etc/hosts", lines: null })).toBeNull();
		expect(stepFile({ kind: "write", path: "../elsewhere/a.md" })).toBeNull();
		expect(stepFile({ kind: "command", shell: "bash", command: "cat a.txt", outcome: null })).toBeNull();
		expect(stepFile({ kind: "list", path: "src" })).toBeNull();
	});
});

describe("fileReference", () => {
	it("reads a link's file and lines in the forms replies write them", () => {
		expect(fileReference("src/todo.js:19", "link")).toEqual({ path: "src/todo.js", lines: { start: 19, end: 19 } });
		expect(fileReference("src/todo.js:19-25", "link")).toEqual({
			path: "src/todo.js",
			lines: { start: 19, end: 25 },
		});
		expect(fileReference("./src/todo.js#L19-L25", "link")).toEqual({
			path: "src/todo.js",
			lines: { start: 19, end: 25 },
		});
		expect(fileReference("docs/my%20notes.md", "link")).toEqual({ path: "docs/my notes.md", lines: null });
		expect(fileReference("todo.js:19", "link")).toEqual({ path: "todo.js", lines: { start: 19, end: 19 } });
		expect(fileReference("C:\\project\\src\\todo.js:12", "link")).toEqual({
			path: "C:\\project\\src\\todo.js",
			lines: { start: 12, end: 12 },
		});
	});

	it("leaves web addresses, anchors and other schemes to the browser", () => {
		expect(fileReference("https://example.test/src/todo.js", "link")).toBeNull();
		expect(fileReference("mailto:someone@example.test", "link")).toBeNull();
		expect(fileReference("javascript:alert(1)", "link")).toBeNull();
		expect(fileReference("#usage", "link")).toBeNull();
		expect(fileReference("", "link")).toBeNull();
	});

	it("counts inline code as a path only with a folder and an extension in it", () => {
		expect(fileReference("test/todo.test.js:12", "code")).toEqual({
			path: "test/todo.test.js",
			lines: { start: 12, end: 12 },
		});
		expect(fileReference("package.json", "code")).toBeNull();
		expect(fileReference("v1.2.3", "code")).toBeNull();
		expect(fileReference("npm run build", "code")).toBeNull();
		expect(fileReference("src/", "code")).toBeNull();
	});
});

describe("insideFolder", () => {
	it("tells paths relative to the folder from absolute ones and ones that leave it", () => {
		expect(insideFolder("notes.md")).toBe(true);
		expect(insideFolder("docs/notes.md")).toBe(true);
		expect(insideFolder("..notes.md")).toBe(true);
		expect(insideFolder("../notes.md")).toBe(false);
		expect(insideFolder("..")).toBe(false);
		expect(insideFolder("/tmp/notes.md")).toBe(false);
		expect(insideFolder("C:\\Users\\me\\notes.md")).toBe(false);
		expect(insideFolder("C:/Users/me/notes.md")).toBe(false);
		expect(insideFolder(".")).toBe(false);
	});
});

describe("paletteSession", () => {
	const session = (id: string, workspaceId: string, modified: number, archivedAt: number | null = null) =>
		({ id, workspaceId, modified, archivedAt }) as SessionSummary;
	const sessions = [
		session("a", "w1", 10),
		session("b", "w1", 30),
		session("c", "w1", 50, 60),
		session("d", "w2", 99),
	];

	it("opens the session on screen when it is the file's workspace's, else the workspace's latest one", () => {
		expect(paletteSession(sessions, "w1", "a")).toBe("a");
		expect(paletteSession(sessions, "w1", "d")).toBe("b");
		expect(paletteSession(sessions, "w1", null)).toBe("b");
		expect(paletteSession(sessions, "w3", "a")).toBeNull();
	});
});

describe("latestEdit", () => {
	const user = (id: string): TranscriptItem => ({
		kind: "user",
		id,
		text: "go",
		images: [],
		files: [],
		skill: null,
		at: 0,
	});
	const edit = (id: string, path: string, status: "done" | "failed" = "done"): TranscriptItem => ({
		kind: "tool",
		id,
		step: { kind: "edit", path, change: null },
		status,
		output: "",
		cut: null,
		images: [],
		approval: null,
		startedAt: 0,
		durationMs: 1,
	});
	const turn = (id: string, path: string, kind: "modified" | "deleted", undone = false): TranscriptItem => ({
		kind: "turn_files",
		id,
		turnId: id,
		files: [{ path, kind, additions: 1, deletions: 1, undoable: true }],
		undone,
	});

	it("finds the latest turn's edit of a file, and none once a new message started another turn", () => {
		expect(latestEdit([user("u1"), edit("e1", "src/todo.js")], "src/todo.js")).toBe("e1");
		expect(
			latestEdit([user("u1"), edit("e1", "src/todo.js"), turn("t1", "src/todo.js", "modified")], "src/todo.js"),
		).toBe("t1");
		expect(latestEdit([user("u1"), edit("e1", "src/todo.js")], "src/other.js")).toBeNull();
		expect(latestEdit([user("u1"), edit("e1", "src/todo.js", "failed")], "src/todo.js")).toBeNull();
		expect(latestEdit([user("u1"), edit("e1", "src/todo.js"), user("u2")], "src/todo.js")).toBeNull();
		expect(latestEdit([user("u1"), turn("t1", "src/todo.js", "modified", true)], "src/todo.js")).toBeNull();
		expect(latestEdit([user("u1"), turn("t1", "src/todo.js", "deleted")], "src/todo.js")).toBeNull();
	});
});
