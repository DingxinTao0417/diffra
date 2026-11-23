import { type Context, fauxAssistantMessage, fauxProvider } from "@diffra-ai/ai";
import { describe, expect, it } from "vitest";
import { COMMIT_MESSAGE_PROMPT, draftCommitMessage, type ModelCompletion } from "./commit-message.ts";

const change = {
	stat: " src/todo.js | 2 +-\n 1 file changed, 1 insertion(+), 1 deletion(-)",
	diff: "diff --git a/src/todo.js b/src/todo.js\n-  return todos.filter((todo) => !todo.done);\n+  return todos.filter((todo) => todo.done);\n",
	recent: ["feat: add todo list", "fix: keep order"],
};
const model = fauxProvider().getModel();

// A model runtime whose one request answers `reply` and remembers what it was asked.
function runtime(reply: ReturnType<typeof fauxAssistantMessage>): {
	models: ModelCompletion;
	asked: Context[];
} {
	const asked: Context[] = [];
	return {
		asked,
		models: {
			complete: async (_model, context) => {
				asked.push(context);
				return reply;
			},
		},
	};
}

describe("draftCommitMessage", () => {
	it("asks with the diff, its files and the recent subjects, and returns the message", async () => {
		const { models, asked } = runtime(fauxAssistantMessage("fix: list done todos\n\nThe filter was inverted."));
		expect(await draftCommitMessage(models, model, change)).toBe("fix: list done todos\n\nThe filter was inverted.");
		expect(asked[0]?.systemPrompt).toBe(COMMIT_MESSAGE_PROMPT);
		const sent = JSON.stringify(asked[0]?.messages);
		for (const part of ["feat: add todo list", "1 file changed", "todo.done"]) expect(sent).toContain(part);
	});

	it("takes the message out of a code fence, and says when there is none", async () => {
		expect(await draftCommitMessage(runtime(fauxAssistantMessage("```\nfeat: x\n```")).models, model, change)).toBe(
			"feat: x",
		);
		await expect(draftCommitMessage(runtime(fauxAssistantMessage("  ")).models, model, change)).rejects.toThrow(
			"no commit message",
		);
		const failing = fauxAssistantMessage("", { stopReason: "error", errorMessage: "529 overloaded" });
		await expect(draftCommitMessage(runtime(failing).models, model, change)).rejects.toThrow("529 overloaded");
	});
});
