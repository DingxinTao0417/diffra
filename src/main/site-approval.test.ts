import { describe, expect, it } from "vitest";
import { isLocalPage, needsApproval, siteOf, webAddress } from "./site-approval.ts";

describe("site approval", () => {
	it("never asks for pages on this machine, where the session's dev servers run", () => {
		for (const url of [
			"http://localhost:5173/login",
			"http://app.localhost:3000/",
			"http://127.0.0.1:8080/",
			"http://127.1.2.3/",
			"http://[::1]:4000/",
		]) {
			expect(isLocalPage(new URL(url))).toBe(true);
			expect(needsApproval(new URL(url), [])).toBe(false);
		}
		expect(isLocalPage(new URL("http://localhost.example.com/"))).toBe(false);
		expect(isLocalPage(new URL("http://128.0.0.1/"))).toBe(false);
	});

	it("asks for other sites until the workspace allows them always, with their subdomains", () => {
		const page = new URL("https://www.github.com/earendil-works/pi/pull/57");
		expect(siteOf(page)).toBe("github.com");
		expect(needsApproval(page, [])).toBe(true);
		expect(needsApproval(page, ["github.com"])).toBe(false);
		expect(needsApproval(new URL("https://api.github.com/repos"), ["github.com"])).toBe(false);
		expect(needsApproval(new URL("https://github.com.evil.test/"), ["github.com"])).toBe(true);
		expect(needsApproval(new URL("https://notgithub.com/"), ["github.com"])).toBe(true);
	});
});

describe("webAddress", () => {
	it("keeps a scheme, gives local addresses http and others https", () => {
		expect(webAddress("http://example.com/a").href).toBe("http://example.com/a");
		expect(webAddress("  localhost:5173/login ").href).toBe("http://localhost:5173/login");
		expect(webAddress("127.0.0.1:8080").href).toBe("http://127.0.0.1:8080/");
		expect(webAddress("[::1]:4000/x").href).toBe("http://[::1]:4000/x");
		expect(webAddress("electronjs.org/docs").href).toBe("https://electronjs.org/docs");
	});

	it("refuses other schemes and what is no address", () => {
		expect(() => webAddress("file:///C:/Windows/win.ini")).toThrow("Only http and https pages open in the browser");
		expect(() => webAddress("javascript://alert(1)")).toThrow("Only http and https pages open in the browser");
		expect(() => webAddress("http://")).toThrow("is not a web address");
	});
});
