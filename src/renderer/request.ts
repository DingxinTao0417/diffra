// Sends a request to main and returns its value; an error response becomes a thrown Error.
import type { RequestName, RequestParams, RequestResults } from "../shared/ipc.ts";

export async function request<N extends RequestName>(name: N, params: RequestParams<N>): Promise<RequestResults[N]> {
	const response = await window.diffra.request(name, params);
	if (response.kind === "error") throw new Error(`${name} failed: ${response.message}`);
	return response.value;
}
