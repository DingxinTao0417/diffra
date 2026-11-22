import { describe, expect, it } from "vitest";
import { translate } from "../shared/strings.ts";
import { resolveLanguage } from "./language.ts";

describe("resolveLanguage", () => {
	it("uses an explicit setting as is", () => {
		expect(resolveLanguage("en", ["zh-CN"])).toBe("en");
		expect(resolveLanguage("zh-CN", ["en-US"])).toBe("zh-CN");
	});

	it("follows the system's first preferred language when set to system", () => {
		expect(resolveLanguage("system", ["zh-CN", "en-US"])).toBe("zh-CN");
		expect(resolveLanguage("system", ["zh-Hant-TW"])).toBe("zh-CN");
		expect(resolveLanguage("system", ["en-GB", "zh-CN"])).toBe("en");
		expect(resolveLanguage("system", ["fr-FR"])).toBe("en");
		expect(resolveLanguage("system", [])).toBe("en");
	});
});

describe("translate", () => {
	it("fills placeholders in both languages", () => {
		expect(translate("en", "home.version", { version: "0.1.0" })).toBe("Version 0.1.0");
		expect(translate("zh-CN", "home.version", { version: "0.1.0" })).toBe("版本 0.1.0");
	});

	it("leaves a placeholder without a value visible", () => {
		expect(translate("en", "home.version")).toBe("Version {version}");
	});
});
