// How the Changes pane names scopes and file states, and explains why a commit, a push or a pull request failed:
// a title, a line of detail, and what git or gh printed.
import type { ChangeScope, FileStatus, GitFailure } from "../../shared/changes.ts";
import type { StringKey } from "../../shared/strings.ts";
import type { GitStep } from "./changes-view.ts";

type Translate = (key: StringKey, values?: Record<string, string>) => string;

/** A scope's name, as the scope menu and its chip show it. */
export function scopeName(scope: ChangeScope, defaultBranch: string | null, t: Translate): string {
	switch (scope.kind) {
		case "last-turn":
			return t("changes.lastTurn");
		case "uncommitted":
			return t("changes.uncommitted");
		case "unstaged":
			return t("changes.unstaged");
		case "staged":
			return t("changes.staged");
		case "branch":
			return t("changes.branch", { branch: defaultBranch ?? "main" });
		case "commit":
			return t("changes.commit", { commit: scope.sha.slice(0, 7) });
	}
}

/** A file status's letter and badge class, and what it means. */
export function statusBadge(status: FileStatus): { letter: string; className: string; title: StringKey } {
	switch (status) {
		case "modified":
			return { letter: "M", className: "badge b-info", title: "changes.modified" };
		case "added":
			return { letter: "A", className: "badge b-ok", title: "changes.added" };
		case "untracked":
			return { letter: "A", className: "badge b-ok", title: "changes.untracked" };
		case "deleted":
			return { letter: "D", className: "badge b-err", title: "changes.deleted" };
		case "conflicted":
			return { letter: "U", className: "badge b-warn", title: "changes.conflicted" };
	}
}

/** What git or gh printed about a failure, when it printed something. */
export function failureOutput(failure: GitFailure): string | null {
	switch (failure.kind) {
		case "identity":
		case "hook":
		case "rejected":
		case "gh-signed-out":
		case "failed":
			return failure.output || null;
		case "no-git":
		case "not-repo":
		case "nothing-to-commit":
		case "conflicts":
		case "detached":
		case "no-remote":
		case "no-gh":
			return null;
	}
}

/** A failure as the pane's note says it: a title for the step that failed, and a line of detail. */
export function failureText(step: GitStep, failure: GitFailure, t: Translate): { title: string; detail: string } {
	switch (failure.kind) {
		case "no-git":
			return { title: t("git.noGit"), detail: t("git.noGitDetail") };
		case "not-repo":
			return { title: t("git.notRepo"), detail: t("git.notRepoDetail") };
		case "identity":
			return { title: t("git.identity"), detail: t("git.identityDetail") };
		case "nothing-to-commit":
			return { title: t("git.nothing"), detail: t("git.nothingDetail") };
		case "conflicts":
			return { title: t("git.conflicts", { count: String(failure.count) }), detail: t("git.conflictsDetail") };
		case "hook":
			return { title: t("git.hook"), detail: t("git.hookDetail") };
		case "detached":
			return { title: t("git.detached"), detail: t("git.detachedDetail") };
		case "no-remote":
			return { title: t("git.noRemote"), detail: t("git.noRemoteDetail") };
		case "rejected":
			return { title: t("git.rejected"), detail: t("git.rejectedDetail") };
		case "no-gh":
			return { title: t("git.noGh"), detail: t("git.noGhDetail") };
		case "gh-signed-out":
			return { title: t("git.ghSignedOut"), detail: t("git.ghSignedOutDetail") };
		case "failed":
			return { title: t(STEP_FAILED[step]), detail: "" };
	}
}

const STEP_FAILED: Record<GitStep, StringKey> = {
	commit: "git.commitFailed",
	push: "git.pushFailed",
	"pull-request": "git.pullRequestFailed",
	merge: "git.mergeFailed",
};
