import { describe, expect, it, vi } from "vitest";
import { createDispatcher, type Handlers } from "./requests.ts";

const info = { version: "1.2.3", platform: "win32", language: "en" } as const;

function dispatcher(overrides: Partial<Handlers<string>> = {}) {
	const handlers: Handlers<string> = {
		"app.info": () => info,
		"app.menu": () => null,
		"workspace.pickFolder": () => null,
		"session.create": () => ({ sessionId: "s1" }),
		"session.prompt": () => null,
		"session.followUp": () => null,
		"session.abort": () => null,
		...overrides,
	};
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
