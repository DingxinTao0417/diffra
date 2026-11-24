import type { SessionEntry } from "@diffra-ai/cli";
import { describe, expect, it } from "vitest";
import { contentImages, ImageStore, imageBytes, imageId, imagePlace } from "./image-store.ts";

// Entries of a session file: a user message with an image and a tool result with two.
const entries = [
	{
		type: "message",
		id: "e1",
		parentId: null,
		timestamp: "2026-11-23T10:00:00.000Z",
		message: {
			role: "user",
			content: [
				{ type: "text", text: "look" },
				{ type: "image", mimeType: "image/png", data: "QUJD" },
			],
			timestamp: 1000,
		},
	},
	{
		type: "message",
		id: "e2",
		parentId: "e1",
		timestamp: "2026-11-23T10:00:01.000Z",
		message: {
			role: "toolResult",
			toolCallId: "call|1",
			toolName: "browser_screenshot",
			content: [
				{ type: "text", text: "two shots" },
				{ type: "image", mimeType: "image/png", data: "AAAA" },
				{ type: "image", mimeType: "image/jpeg", data: "BBBBBB==" },
			],
			isError: false,
			timestamp: 1001,
		},
	},
] as unknown as SessionEntry[];

describe("ImageStore", () => {
	it("gives an image by the id its item carries, with its type and size", () => {
		const store = new ImageStore(1024, () => []);
		const ref = store.put({ kind: "tool", callId: "c1", index: 0 }, { mimeType: "image/png", data: "QUJD" });
		expect(ref).toEqual({ id: "t:0:c1", mimeType: "image/png", bytes: 3 });
		expect(store.get("t:0:c1")).toEqual({ mimeType: "image/png", data: "QUJD" });
		expect(store.get("t:1:c1")).toBeUndefined();
	});

	it("drops the least recently used images past its limit and reads them again from the session's entries", () => {
		let reads = 0;
		const store = new ImageStore(12, () => {
			reads += 1;
			return entries;
		});
		store.put({ kind: "user", at: 1000, index: 0 }, { mimeType: "image/png", data: "QUJD" });
		store.put({ kind: "tool", callId: "call|1", index: 0 }, { mimeType: "image/png", data: "AAAA" });
		// Using the user's image makes the tool's the oldest, which the third one pushes out.
		store.get("u:0:1000");
		store.put({ kind: "tool", callId: "call|1", index: 1 }, { mimeType: "image/jpeg", data: "BBBBBB==" });
		expect(reads).toBe(0);
		expect(store.get("t:0:call|1")).toEqual({ mimeType: "image/png", data: "AAAA" });
		expect(reads).toBe(1);
		// Read again, it is kept: the next ask needs no read.
		expect(store.get("t:0:call|1")).toEqual({ mimeType: "image/png", data: "AAAA" });
		expect(reads).toBe(1);
		expect(store.get("u:0:1000")).toEqual({ mimeType: "image/png", data: "QUJD" });
	});

	it("keeps one image larger than its limit until the next one comes", () => {
		const store = new ImageStore(2, () => []);
		store.put({ kind: "user", at: 1, index: 0 }, { mimeType: "image/png", data: "QUJD" });
		expect(store.get("u:0:1")).toEqual({ mimeType: "image/png", data: "QUJD" });
		store.put({ kind: "user", at: 2, index: 0 }, { mimeType: "image/png", data: "AAAA" });
		expect(store.get("u:0:1")).toBeUndefined();
	});

	it("finds nothing for ids no image can have, and images the entries do not hold", () => {
		const store = new ImageStore(1024, () => entries);
		for (const id of ["", "x:0:1", "u:0:soon", "u:-1:1000", "t:0:", "u:0:1000/../x"]) {
			expect(store.get(id)).toBeUndefined();
		}
		expect(store.get("t:2:call|1")).toBeUndefined();
		expect(store.get("u:0:999")).toBeUndefined();
		expect(store.get("t:1:call|1")).toEqual({ mimeType: "image/jpeg", data: "BBBBBB==" });
	});
});

describe("image ids and contents", () => {
	it("names a place and reads it back", () => {
		expect(imagePlace(imageId({ kind: "user", at: 1700000000000, index: 2 }))).toEqual({
			kind: "user",
			at: 1700000000000,
			index: 2,
		});
		expect(imagePlace(imageId({ kind: "tool", callId: "toolu_01:a", index: 0 }))).toEqual({
			kind: "tool",
			callId: "toolu_01:a",
			index: 0,
		});
	});

	it("takes the images of a content list and their decoded size", () => {
		expect(contentImages("text only")).toEqual([]);
		expect(
			contentImages([{ type: "text", text: "a" }, { type: "image", mimeType: "image/png", data: "AAAA" }, null]),
		).toEqual([{ mimeType: "image/png", data: "AAAA" }]);
		expect(imageBytes("AAAA")).toBe(3);
		expect(imageBytes("BBBBBB==")).toBe(4);
		expect(imageBytes("BBBBBBB=")).toBe(5);
	});
});
