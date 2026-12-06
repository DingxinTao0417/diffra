import { describe, expect, it } from "vitest";
import { searchFields } from "./settings-search.ts";
import { type StringKey, translate } from "./strings.ts";

const en = (key: StringKey) => translate("en", key);
const zh = (key: StringKey) => translate("zh-CN", key);

describe("searchFields", () => {
	it("finds fields of every page by their label, in any case", () => {
		const found = searchFields("PROXY", en);
		expect(found.map(({ page, id }) => `${page}/${id}`)).toEqual(["general/proxy"]);
		expect(searchFields("nesting", en).map(({ page }) => page)).toEqual(["subagents"]);
	});

	it("finds fields by their help text", () => {
		expect(searchFields("DashScope", en).map(({ id }) => id)).toEqual(["web-search", "search-model", "open-pages"]);
	});

	it("searches the language shown", () => {
		expect(searchFields("代理", zh).map(({ id }) => id)).toContain("proxy");
		expect(searchFields("代理", en)).toEqual([]);
	});

	it("includes the unified data and about fields, but not the removed report section", () => {
		expect(searchFields("data folder", en).map(({ id }) => id)).toContain("data-folder");
		expect(searchFields("packages", en).map(({ id }) => id)).toContain("packages");
		expect(searchFields("model catalogs", en).map(({ id }) => id)).toContain("catalogs");
		expect(searchFields("report", en).some(({ page }) => page === "report")).toBe(false);
	});

	it("finds nothing for an empty query", () => {
		expect(searchFields("   ", en)).toEqual([]);
	});
});
