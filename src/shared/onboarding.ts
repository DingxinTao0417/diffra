// The first-run setup's steps and when each counts as done: what the CLI already set up (a signed-in provider, a
// default model) and what the desktop has (a workspace) is marked done and skipped, as the board's note says.
// Onboarding never asks for the approval mode (design decision 2).

export const ONBOARDING_STEPS = ["language", "sign-in", "model", "workspace", "trust", "look", "tools"] as const;
export type OnboardingStep = (typeof ONBOARDING_STEPS)[number];

/** What is set up already, which marks steps done before the user reaches them. */
export interface OnboardingProgress {
	/** A provider has credentials, so models are listed. */
	signedIn: boolean;
	/** A default model is set and one of the listed models. */
	defaultModel: boolean;
	/** The workspace the setup works in, created or picked; null until there is one. */
	workspace: string | null;
	/** That workspace's folder needs no trust question: decided, trusted, or nothing in it needs trust. */
	trustSettled: boolean;
	/** The steps the user went through with Continue or Skip. */
	passed: readonly OnboardingStep[];
}

/** The steps that are done: passed, or set up already. */
export function doneSteps(progress: OnboardingProgress): Set<OnboardingStep> {
	const done = new Set<OnboardingStep>(progress.passed);
	if (progress.signedIn) done.add("sign-in");
	if (progress.signedIn && progress.defaultModel) done.add("model");
	if (progress.workspace !== null) done.add("workspace");
	if (progress.workspace !== null && progress.trustSettled) done.add("trust");
	return done;
}

/** The step after `current` that is not done yet, or null when none is left. */
export function nextStep(current: OnboardingStep, done: ReadonlySet<OnboardingStep>): OnboardingStep | null {
	const after = ONBOARDING_STEPS.slice(ONBOARDING_STEPS.indexOf(current) + 1);
	return after.find((step) => !done.has(step)) ?? null;
}

/** The step before `current`, done or not; null on the first. */
export function previousStep(current: OnboardingStep): OnboardingStep | null {
	return ONBOARDING_STEPS[ONBOARDING_STEPS.indexOf(current) - 1] ?? null;
}

/** A folder the workspace step offers: a workspace there already, or a folder the CLI's sessions ran in. */
export interface FolderChoice {
	folder: string;
	name: string;
	/** The workspace of the folder, when it is one. */
	workspaceId: string | null;
	/** The folder's git branch; null outside a repository. */
	branch: string | null;
}

/** A program sessions use, and whether this machine has it. */
export interface ToolCheck {
	tool: "shell" | "git" | "ripgrep" | "fd" | "pdftotext" | "gh";
	/** The shell's name ("Git Bash", "zsh"); the other tools are named by the page. */
	name: string | null;
	/** Only some features need it. */
	optional: boolean;
	state:
		| { kind: "found"; detail: string; managed: boolean }
		/** The agent downloads ripgrep and fd when a session first needs them (unless offline). */
		| { kind: "missing"; downloads: boolean };
}
