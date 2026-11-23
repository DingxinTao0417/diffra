import { describe, expect, it } from "vitest";
import { agentScript, type FieldFacts, isSecretField, isSignInPage } from "./page-agent.ts";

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
		expect(script).toContain("function installPageAgent(isSecret)");
		expect(script).toContain("function isSecretField(field)");
		expect(script).toContain('globalThis.__diffraAgent.type(...["e3","say \\"hi\\"",true,"Diffra typed"]);');
	});
});
