import { describe, expect, it } from "vitest";
import { outgoing, todoAttachment } from "./attachments.ts";

describe("outgoing", () => {
	it("sends a todo chip as its reference at the end of the message", () => {
		expect(outgoing(" Fix login ", [todoAttachment("abc123", "Fix login")])).toEqual({
			text: "Fix login\n\n[todo:abc123]",
			images: [],
		});
	});

	it("sends nothing for a todo chip alone", () => {
		expect(outgoing("  ", [todoAttachment("abc123", "Fix login")])).toBeNull();
	});
});
