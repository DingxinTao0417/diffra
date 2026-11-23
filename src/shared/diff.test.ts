import { describe, expect, it } from "vitest";
import { parseUnifiedDiff } from "./diff.ts";

describe("parseUnifiedDiff", () => {
	it("numbers removed lines by the old file and the others by the new one, with a gap between hunks", () => {
		const patch = [
			"--- src/a.ts",
			"+++ src/a.ts",
			"@@ -18,3 +18,3 @@",
			" const a = 1;",
			"-const b = 2;",
			"+const b = 3;",
			" ",
			"@@ -40,2 +40,3 @@",
			" end();",
			"+more();",
			"\\ No newline at end of file",
			"",
		].join("\n");
		expect(parseUnifiedDiff(patch)).toEqual({
			lines: [
				{ kind: "ctx", number: 18, text: "const a = 1;" },
				{ kind: "del", number: 19, text: "const b = 2;" },
				{ kind: "add", number: 19, text: "const b = 3;" },
				{ kind: "ctx", number: 20, text: "" },
				{ kind: "gap" },
				{ kind: "ctx", number: 40, text: "end();" },
				{ kind: "add", number: 41, text: "more();" },
			],
			hidden: 0,
		});
	});

	it("keeps the first 400 lines of a long diff and counts the rest", () => {
		const added = Array.from({ length: 450 }, (_, index) => `+line ${index + 1}`);
		const diff = parseUnifiedDiff(["--- new.txt", "+++ new.txt", "@@ -0,0 +1,450 @@", ...added].join("\n"));
		expect(diff.lines).toHaveLength(400);
		expect(diff.lines.at(-1)).toEqual({ kind: "add", number: 400, text: "line 400" });
		expect(diff.hidden).toBe(50);
	});
});
