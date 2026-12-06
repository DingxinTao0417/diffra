import { describe, expect, it, vi } from "vitest";
import { requestSchemas } from "../shared/ipc.ts";
import { createDispatcher, type Handlers } from "./requests.ts";

const info = { version: "1.2.3", platform: "win32", language: "en" } as const;

function dispatcher(overrides: Partial<Handlers<string>> = {}) {
	const notCalled = () => {
		throw new Error("This test does not call this request.");
	};
	// Every request needs a handler; these tests call only the ones they override.
	const handlers = {
		...Object.fromEntries(Object.keys(requestSchemas).map((name) => [name, notCalled])),
		"app.info": () => info,
		"app.menu": () => null,
		...overrides,
	} as Handlers<string>;
	return createDispatcher(handlers);
}

describe("createDispatcher", () => {
	it("runs the handler with validated params and the caller's context", async () => {
		const menu = vi.fn(() => null);
		const dispatch = dispatcher({ "app.menu": menu });
		const response = await dispatch({ name: "app.menu", params: { menu: "edit", x: 10, y: 40 } }, "window-1");
		expect(response).toEqual({ kind: "ok", value: null });
		expect(menu).toHaveBeenCalledWith({ menu: "edit", x: 10, y: 40 }, "window-1");
	});

	it("returns the handler's result", async () => {
		expect(await dispatcher()({ name: "app.info", params: {} }, "w")).toEqual({ kind: "ok", value: info });
	});

	it("rejects messages without a name and params", async () => {
		for (const message of [null, "app.info", { name: "app.info" }, { params: {} }]) {
			expect(await dispatcher()(message, "w")).toMatchObject({ kind: "error", code: "bad_request" });
		}
	});

	it("rejects unknown request names, including inherited object keys", async () => {
		for (const name of ["app.nope", "toString", "__proto__", 42]) {
			expect(await dispatcher()({ name, params: {} }, "w")).toMatchObject({
				kind: "error",
				code: "unknown_request",
			});
		}
	});

	it("rejects params that do not match the schema, without calling the handler", async () => {
		const menu = vi.fn(() => null);
		const dispatch = dispatcher({ "app.menu": menu });
		for (const params of [{}, { menu: "tools", x: 0, y: 0 }, { menu: "file", x: "0", y: 0 }, null]) {
			expect(await dispatch({ name: "app.menu", params }, "w")).toMatchObject({
				kind: "error",
				code: "bad_request",
			});
		}
		expect(menu).not.toHaveBeenCalled();
	});

	it("takes a todo with any text but blank", async () => {
		const add = vi.fn(() => ({ todoId: "abc123" }));
		const dispatch = dispatcher({ "todos.add": add });
		for (const content of ["买牛奶", "fix login"]) {
			expect(await dispatch({ name: "todos.add", params: { content, patch: {} } }, "w")).toMatchObject({
				kind: "ok",
			});
		}
		expect(await dispatch({ name: "todos.add", params: { content: "  \n", patch: {} } }, "w")).toMatchObject({
			kind: "error",
			code: "bad_request",
		});
		expect(add).toHaveBeenCalledTimes(2);
	});

	it("accepts only the run locations the schema allows", async () => {
		const create = vi.fn(() => ({ sessionId: "s1" }));
		const dispatch = dispatcher({ "session.create": create });
		for (const location of [
			{ kind: "local" },
			{ kind: "new-worktree", name: "feature-x" },
			{ kind: "worktree", path: "D:/repo/.diffra/worktrees/a" },
			{ kind: "pull-request", ref: "#12" },
		]) {
			expect(
				await dispatch(
					{
						name: "session.create",
						params: { workspaceId: "w", location, model: null, approval: { tier: null, plan: false } },
					},
					"w",
				),
			).toMatchObject({
				kind: "ok",
			});
		}
		for (const location of [
			{ kind: "new-worktree", name: "../escape" },
			{ kind: "new-worktree", name: "" },
			{ kind: "remote" },
			{ kind: "pull-request" },
		]) {
			expect(
				await dispatch(
					{
						name: "session.create",
						params: { workspaceId: "w", location, model: null, approval: { tier: null, plan: false } },
					},
					"w",
				),
			).toMatchObject({
				kind: "error",
				code: "bad_request",
			});
		}
		expect(create).toHaveBeenCalledTimes(4);
	});

	it("accepts a project's flags as booleans, and a default folder as a path", async () => {
		const flags = vi.fn(() => null);
		const folder = vi.fn(() => null);
		const dispatch = dispatcher({ "workspace.flags": flags, "workspace.setDefaultFolder": folder });
		const flag = (params: unknown) => dispatch({ name: "workspace.flags", params }, "w");
		expect(await flag({ workspaceId: "w1", flags: { pinned: true } })).toMatchObject({ kind: "ok" });
		expect(await flag({ workspaceId: "w1", flags: { archived: false } })).toMatchObject({ kind: "ok" });
		for (const bad of [
			{ workspaceId: "w1", flags: { pinned: "yes" } },
			{ workspaceId: "w1", flags: { archived: 1 } },
			{ workspaceId: "", flags: {} },
			{ workspaceId: "w1" },
		]) {
			expect(await flag(bad)).toMatchObject({ code: "bad_request" });
		}
		expect(flags).toHaveBeenCalledTimes(2);
		const move = (params: unknown) => dispatch({ name: "workspace.setDefaultFolder", params }, "w");
		expect(await move({ folder: "D:/work/default" })).toMatchObject({ kind: "ok" });
		for (const bad of [{ folder: "" }, { folder: null }, {}]) {
			expect(await move(bad)).toMatchObject({ code: "bad_request" });
		}
		expect(folder).toHaveBeenCalledTimes(1);
	});

	it("checks models, thinking levels and custom providers against the schema", async () => {
		const dispatch = dispatcher({
			"models.setThinking": () => null,
			"providers.saveCustom": () => null,
		});
		const model = { provider: "anthropic", id: "claude-opus-5-5" };
		const thinking = (params: unknown) => dispatch({ name: "models.setThinking", params }, "w");
		expect(await thinking({ model, level: "xhigh", sessionId: null })).toMatchObject({ kind: "ok" });
		expect(await thinking({ model, level: "extreme", sessionId: null })).toMatchObject({ code: "bad_request" });
		expect(await thinking({ model: { provider: "" }, level: "low", sessionId: "s" })).toMatchObject({
			code: "bad_request",
		});
		const custom = { api: "openai-completions", baseUrl: "https://llm.example/v1", apiKey: null, models: null };
		const save = (params: unknown) => dispatch({ name: "providers.saveCustom", params }, "w");
		expect(await save({ id: "my-gateway", ...custom })).toMatchObject({ kind: "ok" });
		for (const bad of [
			{ id: "../x", ...custom },
			{ id: "my gateway", ...custom },
			{ id: "g", ...custom, api: "google-generative-ai" },
			{ id: "g", ...custom, apiKey: "" },
		]) {
			expect(await save(bad)).toMatchObject({ code: "bad_request" });
		}
	});

	it("turns a thrown error into a failed response", async () => {
		const error = vi.spyOn(console, "error").mockImplementation(() => {});
		const dispatch = dispatcher({
			"app.info": () => {
				throw new Error("disk full");
			},
		});
		expect(await dispatch({ name: "app.info", params: {} }, "w")).toEqual({
			kind: "error",
			code: "failed",
			message: "disk full",
		});
		error.mockRestore();
	});
});
