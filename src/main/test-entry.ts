// Main process entry for the end-to-end tests: the app with the faux model from @diffra-ai/ai, system
// dialogs answered from the environment (DIFFRA_E2E_FOLDER for the folder picker, DIFFRA_E2E_SAVE_DIR for
// exports, DIFFRA_E2E_IMPORT for the file to import), and deletions that remove the files instead of
// filling the user's system trash. electron-vite builds it only in e2e mode; it is never packaged.
import { rm } from "node:fs/promises";
import { join } from "node:path";
import {
	type AssistantMessage,
	fauxAssistantMessage,
	fauxProvider,
	fauxToolCall,
	type TranscriptContext,
} from "@diffra-ai/ai";
import { startApp } from "./app.ts";

// Sessions write to the agent folder; the tests must never touch the user's real ~/.diffra.
if (!process.env.DIFFRA_CODING_AGENT_DIR) throw new Error("Set DIFFRA_CODING_AGENT_DIR to a temporary folder.");

// At this speed the slow answer streams for about four seconds: time to steer, queue or stop it.
const faux = fauxProvider({ tokensPerSecond: 80 });
const SLOW_ANSWER = Array.from({ length: 60 }, (_, line) => `Line ${line + 1} of a slow answer.`).join("\n");

/** Answers by the last message: "read <file>" calls the read tool, "slow" streams for a while, "fail" fails. */
function respond(context: TranscriptContext): AssistantMessage {
	const last = context.messages.at(-1);
	if (last?.role === "toolResult") {
		const text = last.content.map((part) => (part.type === "text" ? part.text : "")).join("");
		return fauxAssistantMessage(`The file says: ${text.trim()}`);
	}
	const prompt =
		last?.role !== "user"
			? ""
			: typeof last.content === "string"
				? last.content
				: last.content.map((part) => (part.type === "text" ? part.text : "")).join("");
	const read = /^read (\S+)/.exec(prompt);
	if (read?.[1]) return fauxAssistantMessage([fauxToolCall("read", { path: read[1] })], { stopReason: "toolUse" });
	if (prompt.startsWith("slow")) return fauxAssistantMessage(SLOW_ANSWER);
	if (prompt.startsWith("fail"))
		return fauxAssistantMessage("", { stopReason: "error", errorMessage: "Faux failure" });
	return fauxAssistantMessage(`Echo: ${prompt}`);
}

faux.setResponses(Array.from({ length: 1000 }, () => respond));

startApp({
	prepareModels: (modelRuntime) => {
		modelRuntime.registerNativeProvider(faux.provider);
		return faux.getModel();
	},
	dialogs: {
		pickFolder: async () => process.env.DIFFRA_E2E_FOLDER,
		saveFile: async (_window, name) => {
			const folder = process.env.DIFFRA_E2E_SAVE_DIR;
			return folder ? join(folder, name) : undefined;
		},
		openSessionFile: async () => process.env.DIFFRA_E2E_IMPORT,
	},
	trash: (path) => rm(path, { recursive: true, force: true }),
});
