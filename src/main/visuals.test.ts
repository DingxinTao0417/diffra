import { describe, expect, it } from "vitest";
import { readVisualMessage, visualUrl } from "../shared/visual.ts";
import { VISUAL_CSP, visualPage, visualResponse, visualTarget } from "./visuals.ts";

describe("visuals", () => {
	it("reads the session and the item back from a visual's address, and nothing else", () => {
		expect(visualTarget(visualUrl("s 1/x", "call#2"))).toEqual({ sessionId: "s 1/x", itemId: "call#2" });
		expect(visualTarget("diffra-visual://visual/s1/v1?x=1")).toEqual({ sessionId: "s1", itemId: "v1" });
		expect(visualTarget("diffra-visual://visual/s1")).toBeUndefined();
		expect(visualTarget("diffra-visual://visual/s1/v1/extra")).toBeUndefined();
		expect(visualTarget("diffra-visual://other/s1/v1")).toBeUndefined();
		expect(visualTarget("diffra-visual://visual/%E0%A4%A/v1")).toBeUndefined();
	});

	it("serves the page with its policy and a sandbox, and 404 for a visual that is not open", async () => {
		const response = visualResponse("<p>hi</p>");
		expect(response.headers.get("Content-Security-Policy")).toBe(`${VISUAL_CSP}; sandbox allow-scripts`);
		const page = await response.text();
		expect(page).toContain(`content="${VISUAL_CSP}"`);
		expect(page.endsWith("<body><p>hi</p></body></html>")).toBe(true);
		expect(visualResponse(undefined).status).toBe(404);
		expect(VISUAL_CSP).toContain("default-src 'none'");
		expect(VISUAL_CSP).not.toMatch(/https?:|connect-src/);
		expect(visualPage("")).toContain("--accent");
	});

	it("reads only the messages Diffra's script posts", () => {
		expect(readVisualMessage({ tag: "diffra-visual", kind: "height", height: 120.2 })).toEqual({
			kind: "height",
			height: 121,
		});
		expect(readVisualMessage({ tag: "diffra-visual", kind: "error", message: "x".repeat(400) })).toMatchObject({
			kind: "error",
		});
		expect(readVisualMessage({ tag: "diffra-visual", kind: "height", height: -1 })).toBeUndefined();
		expect(readVisualMessage({ kind: "height", height: 10 })).toBeUndefined();
		expect(readVisualMessage("height")).toBeUndefined();
		expect(readVisualMessage(null)).toBeUndefined();
	});
});
