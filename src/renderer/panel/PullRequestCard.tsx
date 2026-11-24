// The pull request of a session's branch, in Changes and in the overview card's Environment: its number and title,
// how many checks passed, the failing ones with Ask Diffra to fix, approvals, Merge… once every check passed, and
// Open on GitHub. It reads the pull request through gh when it shows and again while checks run, every 30 seconds,
// only while some window shows it.
import { useEffect, useState, useSyncExternalStore } from "react";
import type { PullRequest } from "../../shared/changes.ts";
import { MergeDialog } from "../dialogs/MergeDialog.tsx";
import { useT } from "../i18n.tsx";
import { request } from "../request.ts";
import type { PanelHost } from "./Panel.tsx";

const POLL_MS = 30_000;

interface PullRequestStore {
	pullRequest: PullRequest | null;
	listeners: Set<() => void>;
	timer: ReturnType<typeof setTimeout> | undefined;
	subscribe: (listener: () => void) => () => void;
	read: () => PullRequest | null;
	load: () => void;
}

const stores = new Map<string, PullRequestStore>();

function store(sessionId: string): PullRequestStore {
	const known = stores.get(sessionId);
	if (known) return known;
	const created: PullRequestStore = {
		pullRequest: null,
		listeners: new Set(),
		timer: undefined,
		subscribe: (listener) => {
			created.listeners.add(listener);
			if (created.listeners.size === 1) created.load();
			return () => {
				created.listeners.delete(listener);
				if (created.listeners.size === 0) clearTimeout(created.timer);
			};
		},
		read: () => created.pullRequest,
		load: () => {
			clearTimeout(created.timer);
			request("git.pullRequest", { sessionId })
				.then((pullRequest) => {
					created.pullRequest = pullRequest;
					for (const listener of created.listeners) listener();
					const running =
						pullRequest?.state === "open" && pullRequest.checks.some((check) => check.state === "pending");
					if (running && created.listeners.size > 0) created.timer = setTimeout(created.load, POLL_MS);
				})
				.catch((error: unknown) => console.error("Reading the pull request failed", error));
		},
	};
	stores.set(sessionId, created);
	return created;
}

/** Reads a session's pull request again, after a push, a new pull request or a merge. */
export function refreshPullRequest(sessionId: string): void {
	store(sessionId).load();
}

/** The session's pull request; null while unknown or when there is none. */
export function usePullRequest(sessionId: string): PullRequest | null {
	const target = store(sessionId);
	return useSyncExternalStore(target.subscribe, target.read);
}

/** `running` reads the pull request again when a run ends: Diffra may have pushed. */
export function PullRequestCard({
	sessionId,
	running,
	host,
}: {
	sessionId: string;
	running: boolean;
	host: PanelHost;
}) {
	const t = useT();
	const pullRequest = usePullRequest(sessionId);
	const [merging, setMerging] = useState(false);

	useEffect(() => {
		if (!running) refreshPullRequest(sessionId);
	}, [running, sessionId]);

	if (!pullRequest) return null;
	const { number, title, url, checks, approvals } = pullRequest;
	const counted = checks.filter((check) => check.state !== "skipped");
	const passed = counted.filter((check) => check.state === "passed").length;
	const failing = checks.filter((check) => check.state === "failed");
	const pending = counted.some((check) => check.state === "pending");
	const green = pullRequest.state === "open" && failing.length === 0 && !pending;
	const dot = pullRequest.state !== "open" ? "" : failing.length > 0 ? " warn" : pending ? " info" : " ok";
	const fix = () => {
		const details = failing
			.map((check) => (check.description ? `${check.name} (${check.description})` : check.name))
			.join(", ");
		request("session.followUp", {
			sessionId,
			text: t("pr.fixMessage", { number: String(number), checks: details }),
			images: [],
		}).catch(host.report);
	};
	const summary = [
		green && counted.length > 0 ? t("pr.allPassed") : null,
		green && approvals > 0
			? approvals === 1
				? t("pr.approval")
				: t("pr.approvals", { count: String(approvals) })
			: null,
	].filter(Boolean);

	return (
		<section className="rcard" aria-label={t("pr.label", { number: String(number) })}>
			<div className="rcard-h">
				<span className={`dot${dot}`} aria-hidden="true" />
				<span className="grow ell" title={title}>
					{summary.length > 0 ? `#${number} · ${summary.join(" · ")}` : `#${number} ${title}`}
				</span>
				{pullRequest.state === "merged" && <span className="badge b-acc">{t("pr.merged")}</span>}
				{pullRequest.state === "closed" && <span className="badge">{t("pr.closed")}</span>}
				{pullRequest.state === "open" && pullRequest.draft && <span className="badge">{t("pr.draft")}</span>}
				{pullRequest.state === "open" && !green && counted.length > 0 && (
					<span className="faint nowrap">
						{t(pending ? "pr.checksRunning" : "pr.checks", {
							passed: String(passed),
							total: String(counted.length),
						})}
					</span>
				)}
			</div>
			<div className="rcard-b">
				{failing.map((check) => (
					<div key={check.name} className="row">
						<span className="err nowrap">✕ {check.name}</span>
						{check.description && <span className="grow muted ell">{check.description}</span>}
					</div>
				))}
				<div className="row wrap">
					{failing.length > 0 && pullRequest.state === "open" && (
						<button type="button" className="btn sm" onClick={fix}>
							{t("pr.fix")}
						</button>
					)}
					{green && (
						<button type="button" className="btn sm" onClick={() => setMerging(true)}>
							{t("pr.merge")}
						</button>
					)}
					<a className="btn ghost sm" href={url} target="_blank" rel="noreferrer">
						{t("pr.open")}
					</a>
				</div>
			</div>
			{merging && (
				<MergeDialog
					sessionId={sessionId}
					pullRequest={pullRequest}
					onClose={() => setMerging(false)}
					onMerged={() => {
						setMerging(false);
						refreshPullRequest(sessionId);
					}}
				/>
			)}
		</section>
	);
}
