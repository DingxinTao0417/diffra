import { describe, expect, it } from "vitest";
import { chordText, keyEvents, parseKeys } from "./browser-keys.ts";

describe("parseKeys", () => {
	it("reads named keys, characters and combinations, with the names models give modifiers", () => {
		expect(parseKeys("Enter", "win32")).toEqual({ modifiers: [], key: "Enter" });
		expect(parseKeys("arrowdown", "win32")).toEqual({ modifiers: [], key: "ArrowDown" });
		expect(parseKeys("a", "win32")).toEqual({ modifiers: [], key: "a" });
		expect(parseKeys("Ctrl+Shift+Tab", "win32")).toEqual({ modifiers: ["Control", "Shift"], key: "Tab" });
		expect(parseKeys("cmd+z", "darwin")).toEqual({ modifiers: ["Meta"], key: "z" });
		expect(parseKeys("+", "win32")).toEqual({ modifiers: [], key: "+" });
		expect(parseKeys("Control++", "win32")).toEqual({ modifiers: ["Control"], key: "+" });
		expect(chordText(parseKeys("shift+F5", "win32"))).toBe("Shift+F5");
	});

	it("presses ControlOrMeta as Meta on macOS and Control elsewhere", () => {
		expect(parseKeys("ControlOrMeta+A", "darwin").modifiers).toEqual(["Meta"]);
		expect(parseKeys("ControlOrMeta+A", "win32").modifiers).toEqual(["Control"]);
	});

	it("refuses what is not a key or a modifier", () => {
		expect(() => parseKeys("Hyper+A", "win32")).toThrow('"Hyper" in "Hyper+A" is not a modifier');
		expect(() => parseKeys("Enterr", "win32")).toThrow('"Enterr" is not a key');
		expect(() => parseKeys("hello", "win32")).toThrow('"hello" is not a key');
		expect(() => parseKeys("Control+", "win32")).toThrow('"" is not a key');
	});
});

describe("keyEvents", () => {
	it("types the text a key types, and presses a shortcut without text, modifiers around it", () => {
		expect(keyEvents(parseKeys("Enter", "win32"), "win32")).toEqual([
			{ type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, modifiers: 0, text: "\r" },
			{ type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, modifiers: 0 },
		]);
		expect(keyEvents(parseKeys("Control+a", "win32"), "win32")).toEqual([
			{ type: "rawKeyDown", key: "Control", code: "ControlLeft", windowsVirtualKeyCode: 17, modifiers: 2 },
			{ type: "rawKeyDown", key: "a", code: "KeyA", windowsVirtualKeyCode: 65, modifiers: 2 },
			{ type: "keyUp", key: "a", code: "KeyA", windowsVirtualKeyCode: 65, modifiers: 2 },
			{ type: "keyUp", key: "Control", code: "ControlLeft", windowsVirtualKeyCode: 17, modifiers: 0 },
		]);
		const shifted = keyEvents(parseKeys("Shift+a", "win32"), "win32");
		expect(shifted[1]).toEqual({
			type: "keyDown",
			key: "A",
			code: "KeyA",
			windowsVirtualKeyCode: 65,
			modifiers: 8,
			text: "A",
		});
		expect(keyEvents(parseKeys("Space", "win32"), "win32")[0]).toMatchObject({ key: " ", text: " " });
		expect(keyEvents(parseKeys("Escape", "win32"), "win32")[0]).toEqual({
			type: "rawKeyDown",
			key: "Escape",
			code: "Escape",
			windowsVirtualKeyCode: 27,
			modifiers: 0,
		});
	});

	it("names macOS's editing command for the keys whose meaning its text system gives, and only on macOS", () => {
		expect(keyEvents(parseKeys("Meta+A", "darwin"), "darwin")[1]).toMatchObject({ commands: ["selectAll"] });
		expect(keyEvents(parseKeys("Backspace", "darwin"), "darwin")[0]).toMatchObject({
			commands: ["deleteBackward"],
		});
		expect(keyEvents(parseKeys("Shift+ArrowLeft", "darwin"), "darwin")[1]).toMatchObject({
			commands: ["moveLeftAndModifySelection"],
		});
		expect(keyEvents(parseKeys("Backspace", "win32"), "win32")[0]).not.toHaveProperty("commands");
	});
});
