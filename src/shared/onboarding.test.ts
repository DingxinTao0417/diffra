import { describe, expect, it } from "vitest";
import { doneSteps, nextStep, type OnboardingProgress, previousStep } from "./onboarding.ts";

const fresh: OnboardingProgress = {
	signedIn: false,
	defaultModel: false,
	workspace: null,
	trustSettled: false,
	passed: [],
};

describe("doneSteps", () => {
	it("marks nothing done on a fresh machine", () => {
		expect([...doneSteps(fresh)]).toEqual([]);
	});

	it("marks what the CLI and the app set up already", () => {
		expect([
			...doneSteps({ ...fresh, signedIn: true, defaultModel: true, workspace: "w1", trustSettled: true }),
		]).toEqual(["sign-in", "model", "workspace", "trust"]);
	});

	it("counts a default model only with a signed-in provider, and trust only with a workspace", () => {
		expect(doneSteps({ ...fresh, defaultModel: true }).has("model")).toBe(false);
		expect(doneSteps({ ...fresh, trustSettled: true }).has("trust")).toBe(false);
	});

	it("marks the steps the user went through", () => {
		expect([...doneSteps({ ...fresh, passed: ["language", "look"] })]).toEqual(["language", "look"]);
	});
});

describe("nextStep", () => {
	it("goes to the next step that is not done, skipping done ones", () => {
		const done = doneSteps({ ...fresh, signedIn: true, defaultModel: true });
		expect(nextStep("language", done)).toBe("workspace");
		expect(nextStep("workspace", done)).toBe("trust");
	});

	it("goes through every step on a fresh machine and ends after the last", () => {
		const order = [];
		let step = nextStep("language", new Set());
		while (step !== null) {
			order.push(step);
			step = nextStep(step, new Set());
		}
		expect(order).toEqual(["sign-in", "model", "workspace", "trust", "look", "tools"]);
	});

	it("ends when every later step is done", () => {
		expect(nextStep("look", new Set(["tools"]))).toBeNull();
		expect(nextStep("tools", new Set())).toBeNull();
	});
});

describe("previousStep", () => {
	it("goes back one step, done or not, and has none before the first", () => {
		expect(previousStep("model")).toBe("sign-in");
		expect(previousStep("language")).toBeNull();
	});
});
