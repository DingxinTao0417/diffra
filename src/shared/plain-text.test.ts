import { describe, expect, it } from "vitest";
import { plainOutput, plainText } from "./plain-text.ts";

const ESC = "\u001b";

describe("plain text", () => {
	it("drops colors and links", () => {
		expect(
			plainText(`${ESC}[1;31merror${ESC}[0m: see ${ESC}]8;;https://x.test${ESC}\\the log${ESC}]8;;${ESC}\\`),
		).toBe("error: see the log");
	});

	it("keeps Windows line ends apart and shows a progress line as it ended", () => {
		const output = `${ESC}[32mok${ESC}[0m\r\nbuilding\r\n 10%\r 50%\r100%\ndone`;
		expect(plainOutput(output)).toBe("ok\nbuilding\n100%\ndone");
	});
});
