// Dispatches renderer requests: checks the name and the parameters against the contract, then runs the handler.
import { Compile } from "typebox/compile";
import {
	type RequestName,
	type RequestParams,
	type RequestResults,
	type Response,
	requestSchemas,
} from "../shared/ipc.ts";

export type Handlers<C> = {
	[N in RequestName]: (params: RequestParams<N>, context: C) => Promise<RequestResults[N]> | RequestResults[N];
};

// Compiled once at startup. Its keys are exactly the contract's request names.
const validators = new Map<string, { Check(value: unknown): boolean }>(
	Object.entries(requestSchemas).map(([name, schema]) => [name, Compile(schema)]),
);

/** Returns a dispatcher that answers every request with a `Response`, never a thrown error. */
export function createDispatcher<C>(
	handlers: Handlers<C>,
): (message: unknown, context: C) => Promise<Response<unknown>> {
	return async (message, context) => {
		// Trust boundary: the message comes from a renderer process.
		if (typeof message !== "object" || message === null || !("name" in message) || !("params" in message)) {
			return { kind: "error", code: "bad_request", message: "A request needs a name and params." };
		}
		const { name, params } = message;
		const validator = typeof name === "string" ? validators.get(name) : undefined;
		if (!validator) return { kind: "error", code: "unknown_request", message: `Unknown request: ${String(name)}` };
		if (!validator.Check(params))
			return { kind: "error", code: "bad_request", message: `Invalid params for ${name}.` };
		// A validator exists only for the contract's names, so `name` is a RequestName here.
		return run(name as RequestName, params, context);
	};

	async function run<N extends RequestName>(name: N, params: unknown, context: C): Promise<Response<unknown>> {
		try {
			const handler = handlers[name] as (params: RequestParams<N>, context: C) => Promise<RequestResults[N]>;
			return { kind: "ok", value: await handler(params as RequestParams<N>, context) };
		} catch (error) {
			console.error(`Request ${name} failed`, error);
			return { kind: "error", code: "failed", message: error instanceof Error ? error.message : String(error) };
		}
	}
}
