import { describe, expect, it } from "vitest";
import { createPullRequest, mergePullRequest, readPullRequest } from "./github.ts";
import type { ToolResult, ToolRun, ToolRunner } from "./tool-runner.ts";

// A gh that answers from a script by its arguments and records what it was asked; git is never asked.
function fakeGh(answers: Record<string, ToolResult>): { run: ToolRunner; calls: string[] } {
	const calls: string[] = [];
	const run: ToolRunner = async (tool, { args }: ToolRun) => {
		if (tool !== "gh") throw new Error("Only gh is expected.");
		const command = args.join(" ");
		calls.push(command);
		const answer = Object.entries(answers).find(([prefix]) => command.startsWith(prefix))?.[1];
		return answer ?? { kind: "failed", code: 1, stdout: "", stderr: `unexpected: ${command}` };
	};
	return { run, calls };
}

const ok = (stdout: string): ToolResult => ({ kind: "ok", stdout, stderr: "" });
const failed = (stderr: string): ToolResult => ({ kind: "failed", code: 1, stdout: "", stderr });

const VIEW = {
	number: 57,
	title: "feat(desktop): three-pane shell",
	url: "https://github.com/o/r/pull/57",
	state: "OPEN",
	isDraft: false,
	latestReviews: [{ state: "APPROVED" }, { state: "COMMENTED" }],
	statusCheckRollup: [
		{ __typename: "CheckRun", name: "lint", status: "COMPLETED", conclusion: "SUCCESS", detailsUrl: "https://ci/1" },
		{ __typename: "CheckRun", name: "build", status: "IN_PROGRESS", conclusion: null, detailsUrl: null },
		{ __typename: "CheckRun", name: "docs", status: "COMPLETED", conclusion: "SKIPPED" },
		{
			__typename: "StatusContext",
			context: "check (ubuntu)",
			state: "FAILURE",
			description: "tsc: 'collapsible' does not exist",
			targetUrl: "https://ci/2",
		},
		{ __typename: "SomethingNew", whatever: true },
	],
};

describe("github", () => {
	it("reads the branch's pull request with its checks and approvals", async () => {
		const { run } = fakeGh({ "pr view": ok(JSON.stringify(VIEW)) });
		expect(await readPullRequest(run, "/repo")).toEqual({
			number: 57,
			title: "feat(desktop): three-pane shell",
			url: "https://github.com/o/r/pull/57",
			state: "open",
			draft: false,
			approvals: 1,
			checks: [
				{ name: "lint", state: "passed", description: null, url: "https://ci/1" },
				{ name: "build", state: "pending", description: null, url: null },
				{ name: "docs", state: "skipped", description: null, url: null },
				{
					name: "check (ubuntu)",
					state: "failed",
					description: "tsc: 'collapsible' does not exist",
					url: "https://ci/2",
				},
			],
		});
	});

	it("has no pull request without gh, signed out, without one, or with output it cannot read", async () => {
		expect(await readPullRequest(async () => ({ kind: "missing" }), "/repo")).toBeNull();
		expect(await readPullRequest(fakeGh({ "pr view": failed("no pull requests found") }).run, "/repo")).toBeNull();
		expect(await readPullRequest(fakeGh({ "pr view": ok("not json") }).run, "/repo")).toBeNull();
		expect(
			await readPullRequest(fakeGh({ "pr view": ok(JSON.stringify({ number: "57" })) }).run, "/repo"),
		).toBeNull();
	});

	it("opens a pull request from the branch into the default branch", async () => {
		const { run, calls } = fakeGh({
			"auth status": ok("Logged in"),
			"pr create": ok("https://github.com/o/r/pull/57\n"),
			"pr view": ok(JSON.stringify(VIEW)),
		});
		expect(await createPullRequest(run, "/repo", "feature", "main")).toMatchObject({
			kind: "done",
			value: { number: 57 },
		});
		expect(calls).toEqual([
			"auth status",
			"pr create --fill --head feature --base main",
			"pr view --json number,title,url,state,isDraft,latestReviews,statusCheckRollup",
		]);
	});

	it("returns the pull request the branch already has", async () => {
		const { run } = fakeGh({
			"auth status": ok("Logged in"),
			"pr create": failed('a pull request for branch "feature" into branch "main" already exists'),
			"pr view": ok(JSON.stringify(VIEW)),
		});
		expect(await createPullRequest(run, "/repo", "feature", null)).toMatchObject({ kind: "done" });
	});

	it("says when gh is missing, signed out, or fails", async () => {
		expect(await createPullRequest(async () => ({ kind: "missing" }), "/repo", "feature", "main")).toEqual({
			kind: "failed",
			failure: { kind: "no-gh" },
		});
		const signedOut = fakeGh({ "auth status": failed("You are not logged into any GitHub hosts.") });
		expect(await createPullRequest(signedOut.run, "/repo", "feature", "main")).toEqual({
			kind: "failed",
			failure: { kind: "gh-signed-out", output: "You are not logged into any GitHub hosts." },
		});
		const broken = fakeGh({
			"auth status": ok("Logged in"),
			"pr create": failed("GraphQL: No commits between main and feature"),
		});
		expect(await createPullRequest(broken.run, "/repo", "feature", "main")).toEqual({
			kind: "failed",
			failure: { kind: "failed", output: "GraphQL: No commits between main and feature" },
		});
	});

	it("merges a pull request the way the user picked", async () => {
		const { run, calls } = fakeGh({ "auth status": ok("Logged in"), "pr merge": ok("") });
		expect(await mergePullRequest(run, "/repo", 57, "squash")).toEqual({ kind: "done", value: null });
		expect(calls).toContain("pr merge 57 --squash");
		const refused = fakeGh({ "auth status": ok("Logged in"), "pr merge": failed("Pull request is not mergeable") });
		expect(await mergePullRequest(refused.run, "/repo", 57, "rebase")).toEqual({
			kind: "failed",
			failure: { kind: "failed", output: "Pull request is not mergeable" },
		});
	});
});
