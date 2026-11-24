// Pull requests through the GitHub CLI (gh) for the Changes pane and the overview card: the pull request of the
// session's branch with its checks and approvals, opening one for the branch, and merging it. gh signs in and talks
// to GitHub itself; a missing gh or a signed-out one is a state the pane explains, not an error.
import { Type } from "typebox";
import { Compile } from "typebox/compile";
import type { GitOutcome, MergeMethod, PullRequest, PullRequestCheck } from "../shared/changes.ts";
import type { ToolResult, ToolRunner } from "./tool-runner.ts";

const VIEW_FIELDS = "number,title,url,state,isDraft,latestReviews,statusCheckRollup";
const GH_TIMEOUT_MS = 60_000;

/** The pull request of the branch checked out in `root`; null without gh, signed out, or with no pull request. */
export async function readPullRequest(run: ToolRunner, root: string): Promise<PullRequest | null> {
	const result = await gh(run, root, ["pr", "view", "--json", VIEW_FIELDS]);
	return result.kind === "ok" ? toPullRequest(result.stdout) : null;
}

/**
 * Opens a pull request from `head` into `base`, titled and described from the branch's commits as `gh pr create
 * --fill` does; a pull request the branch already has is returned as it is.
 */
export async function createPullRequest(
	run: ToolRunner,
	root: string,
	head: string,
	base: string | null,
): Promise<GitOutcome<PullRequest>> {
	const ready = await signedIn(run, root);
	if (ready.kind === "failed") return ready;
	const created = await gh(run, root, ["pr", "create", "--fill", "--head", head, ...(base ? ["--base", base] : [])]);
	if (created.kind === "missing") return { kind: "failed", failure: { kind: "no-gh" } };
	const existing = await gh(run, root, ["pr", "view", "--json", VIEW_FIELDS]);
	const pullRequest = existing.kind === "ok" ? toPullRequest(existing.stdout) : null;
	if (pullRequest) return { kind: "done", value: pullRequest };
	return { kind: "failed", failure: { kind: "failed", output: printed(created) } };
}

/** Merges a pull request the way the user picked. */
export async function mergePullRequest(
	run: ToolRunner,
	root: string,
	number: number,
	method: MergeMethod,
): Promise<GitOutcome<null>> {
	const ready = await signedIn(run, root);
	if (ready.kind === "failed") return ready;
	const merged = await gh(run, root, ["pr", "merge", String(number), `--${method}`]);
	if (merged.kind === "ok") return { kind: "done", value: null };
	return {
		kind: "failed",
		failure: merged.kind === "missing" ? { kind: "no-gh" } : { kind: "failed", output: printed(merged) },
	};
}

async function signedIn(run: ToolRunner, root: string): Promise<GitOutcome<null>> {
	const status = await gh(run, root, ["auth", "status"]);
	if (status.kind === "missing") return { kind: "failed", failure: { kind: "no-gh" } };
	if (status.kind === "failed") return { kind: "failed", failure: { kind: "gh-signed-out", output: printed(status) } };
	return { kind: "done", value: null };
}

function gh(run: ToolRunner, root: string, args: string[]): Promise<ToolResult> {
	return run("gh", { cwd: root, args, timeoutMs: GH_TIMEOUT_MS });
}

// Trust boundary: gh prints what GitHub answered; only the fields the card shows are read.
const CheckRun = Type.Object({
	__typename: Type.Literal("CheckRun"),
	name: Type.String(),
	status: Type.String(),
	conclusion: Type.Union([Type.String(), Type.Null()]),
	detailsUrl: Type.Optional(Type.Union([Type.String(), Type.Null()])),
});
const StatusContext = Type.Object({
	__typename: Type.Literal("StatusContext"),
	context: Type.String(),
	state: Type.String(),
	description: Type.Optional(Type.Union([Type.String(), Type.Null()])),
	targetUrl: Type.Optional(Type.Union([Type.String(), Type.Null()])),
});
const View = Compile(
	Type.Object({
		number: Type.Integer(),
		title: Type.String(),
		url: Type.String(),
		state: Type.String(),
		isDraft: Type.Boolean(),
		latestReviews: Type.Array(Type.Object({ state: Type.String() })),
		statusCheckRollup: Type.Array(Type.Union([CheckRun, StatusContext, Type.Object({ __typename: Type.String() })])),
	}),
);
const isCheckRun = Compile(CheckRun);
const isStatusContext = Compile(StatusContext);

function toPullRequest(output: string): PullRequest | null {
	let parsed: unknown;
	try {
		parsed = JSON.parse(output);
	} catch {
		return null;
	}
	if (!View.Check(parsed)) return null;
	const checks: PullRequestCheck[] = [];
	for (const item of parsed.statusCheckRollup) {
		if (isCheckRun.Check(item)) {
			checks.push({
				name: item.name,
				state: runState(item.status, item.conclusion),
				description: null,
				url: item.detailsUrl ?? null,
			});
		} else if (isStatusContext.Check(item)) {
			checks.push({
				name: item.context,
				state: contextState(item.state),
				description: item.description || null,
				url: item.targetUrl ?? null,
			});
		}
	}
	return {
		number: parsed.number,
		title: parsed.title,
		url: parsed.url,
		state: parsed.state === "MERGED" ? "merged" : parsed.state === "CLOSED" ? "closed" : "open",
		draft: parsed.isDraft,
		approvals: parsed.latestReviews.filter((review) => review.state === "APPROVED").length,
		checks,
	};
}

function runState(status: string, conclusion: string | null): PullRequestCheck["state"] {
	if (status !== "COMPLETED") return "pending";
	if (conclusion === "SUCCESS" || conclusion === "NEUTRAL") return "passed";
	if (conclusion === "SKIPPED") return "skipped";
	return "failed";
}

function contextState(state: string): PullRequestCheck["state"] {
	if (state === "SUCCESS") return "passed";
	if (state === "PENDING" || state === "EXPECTED") return "pending";
	return "failed";
}

function printed(result: ToolResult): string {
	return result.kind === "missing" ? "" : [result.stderr.trim(), result.stdout.trim()].filter(Boolean).join("\n");
}
