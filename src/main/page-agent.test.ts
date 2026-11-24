import { describe, expect, it } from "vitest";
import { agentScript, type FieldFacts, isSecretField, isSignInPage, silentPage, UPLOAD_MARKER } from "./page-agent.ts";

function field(facts: Partial<FieldFacts>): FieldFacts {
	return { tag: "input", type: "text", autocomplete: "", name: "", id: "", label: "", visible: true, ...facts };
}

describe("secret fields", () => {
	it("are password inputs, fields the page marks for passwords or one-time codes, and fields named so", () => {
		expect(isSecretField(field({ type: "password" }))).toBe(true);
		expect(isSecretField(field({ autocomplete: "one-time-code" }))).toBe(true);
		expect(isSecretField(field({ autocomplete: "section-login current-password" }))).toBe(true);
		expect(isSecretField(field({ autocomplete: "new-password" }))).toBe(true);
		// A password field shown as text keeps its label.
		expect(isSecretField(field({ label: "Password" }))).toBe(true);
		expect(isSecretField(field({ name: "otp" }))).toBe(true);
		expect(isSecretField(field({ id: "totp-code" }))).toBe(true);
		expect(isSecretField(field({ label: "Verification code" }))).toBe(true);
		expect(isSecretField(field({ name: "sms_code" }))).toBe(true);
		expect(isSecretField(field({ label: "2FA" }))).toBe(true);
		expect(isSecretField(field({ label: "One-time password" }))).toBe(true);
		expect(isSecretField(field({ label: "密码" }))).toBe(true);
		expect(isSecretField(field({ label: "短信验证码" }))).toBe(true);
	});

	it("are not the other fields of a sign-in form", () => {
		expect(isSecretField(field({ type: "email", name: "email", label: "Email" }))).toBe(false);
		expect(isSecretField(field({ name: "username", autocomplete: "username", label: "Username" }))).toBe(false);
		expect(isSecretField(field({ type: "search", label: "Search docs" }))).toBe(false);
		expect(isSecretField(field({ name: "zip", label: "Postal code" }))).toBe(false);
		expect(isSecretField(field({ label: "Promo code" }))).toBe(false);
		expect(isSecretField(field({ name: "hotpot", label: "Hotpot order" }))).toBe(false);
	});
});

describe("sign-in pages", () => {
	it("are pages with a visible password or code field", () => {
		expect(isSignInPage([field({ type: "email" }), field({ type: "password" })])).toBe(true);
		expect(isSignInPage([field({ autocomplete: "one-time-code" })])).toBe(true);
		// Hidden fields that password managers fill do not make a sign-in page.
		expect(isSignInPage([field({ type: "password", visible: false })])).toBe(false);
		expect(isSignInPage([field({ type: "email" }), field({ tag: "textarea", type: "" })])).toBe(false);
		expect(isSignInPage([])).toBe(false);
	});
});

describe("agentScript", () => {
	it("installs the agent with the secret-field rule and calls it with the arguments as JSON", () => {
		const script = agentScript("type", ["e3", 'say "hi"', true, "Diffra typed"]);
		expect(script).toContain("function installPageAgent(isSecret, marker)");
		expect(script).toContain("function isSecretField(field)");
		expect(script).toContain('globalThis.__diffraAgent.type(...["e3","say \\"hi\\"",true,"Diffra typed"]);');
	});

	it("gives the agent the upload marker, and the calls of the newer tools their arguments", () => {
		expect(agentScript("keys", [null, "mark"])).toContain(`, ${JSON.stringify(UPLOAD_MARKER)});`);
		expect(agentScript("keys", [null, "mark"])).toContain('globalThis.__diffraAgent.keys(...[null,"mark"]);');
		expect(agentScript("select", ["e2", ["Large", "Red"], "mark"])).toContain(
			'globalThis.__diffraAgent.select(...["e2",["Large","Red"],"mark"]);',
		);
		expect(agentScript("check", [{ kind: "text-gone", text: "Loading" }])).toContain(
			'globalThis.__diffraAgent.check(...[{"kind":"text-gone","text":"Loading"}]);',
		);
	});
});

describe("a page that does not answer", () => {
	it("names DevTools when they are open on the tab, since their debugger may have paused the page", () => {
		expect(silentPage("b2", 15, true)).toBe(
			"The page in tab b2 does not answer: DevTools are open on this tab, and their debugger may have paused it (a breakpoint or a debugger statement). Ask the user to resume the page in DevTools or close them, then try again.",
		);
		expect(silentPage("b2", 15, false)).toBe(
			"The page in tab b2 did not answer within 15s: its scripts may be busy. Try again in a moment.",
		);
	});
});
