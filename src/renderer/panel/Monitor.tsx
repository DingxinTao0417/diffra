// Monitor: what goes on in a session besides its transcript. The goal (its objective, or the goal extension's status;
// it opens the goal), the latest plan, the environment (what the session's turns changed, which opens Changes, where
// it runs, its branch with Commit or push…, and the branch's pull request with its checks), the documents it
// made, its subagents (each opens its own view; one in the background can be stopped), its background commands
// (with their output, and Stop), its loops (New loop, the cron extension's list in the transcript, Clear all), its
// browser tabs (each opens the Browser pane, and says when Diffra uses it), the MCP servers and skills it used, the
// other statuses and widgets extensions show, and its context use and cost.
import { type CSSProperties, useEffect, useState } from "react";
import type { ExtensionStatus, ExtensionWidget, SessionSnapshot, TranscriptItem } from "../../shared/session.ts";
import { GoalDialog } from "../dialogs/GoalDialog.tsx";
import { LoopDialog } from "../dialogs/LoopDialog.tsx";
import { useT } from "../i18n.tsx";
import { cacheWarmingText, contextText } from "../models/model-text.ts";
import { request } from "../request.ts";
import { outline, PlanBadge } from "../session/PlanCard.tsx";
import { fileExtension, isOutput, openOutput } from "../session/TurnFilesCard.tsx";
import { duration, useNow } from "../time.ts";
import { tabLabel } from "./Browser.tsx";
import { CommandRow } from "./CommandRow.tsx";
import { openChanges } from "./changes-view.ts";
import type { PaneProps } from "./Panel.tsx";
import { PullRequestCard } from "./PullRequestCard.tsx";

type AgentItem = Extract<TranscriptItem, { kind: "agent" }>;
type TurnFilesItem = Extract<TranscriptItem, { kind: "turn_files" }>;

// Statuses and widgets of the CLI's built-in extensions that the desktop shows in places of its own: the goal
// extension's status is Monitor's Goal, the approval extension's mode is the composer's approval control, and
// the agents extension's widget lists the background subagents Monitor's Subagents lists.
const GOAL_STATUS = "goal";
const SHOWN_ELSEWHERE = new Set(["approval-mode", "agents"]);

export function Monitor({ sessionId, snapshot, summary, workspace, host }: PaneProps) {
	const t = useT();
	const items = snapshot.items;
	const agents = items.filter((item): item is AgentItem => item.kind === "agent");
	const plan = items.findLast((item) => item.kind === "plan");
	const turns = items.filter((item): item is TurnFilesItem => item.kind === "turn_files" && !item.undone);
	const changed = changedLines(turns);
	const outputs = turns.flatMap((turn) => turn.files.filter(isOutput).map((file) => ({ turn, file })));
	const used = usedResources(items, t);
	const goal = snapshot.statuses.find((status) => status.key === GOAL_STATUS);
	const statuses = snapshot.statuses.filter(
		(status) => status.key !== GOAL_STATUS && !SHOWN_ELSEWHERE.has(status.key),
	);
	const widgets = snapshot.widgets.filter((widget) => !SHOWN_ELSEWHERE.has(widget.key));
	const ticking = agents.some((agent) => agent.status === "running" || agent.status === "background");
	const now = useNow(ticking || snapshot.commands.some((command) => command.status === "running"));
	const branch = useBranch(sessionId, snapshot.running);
	const local = !summary || !workspace || summary.cwd === workspace.folder;
	const pages = snapshot.browser.tabs.filter((tab) => tab.url !== null);
	const [goalOpen, setGoalOpen] = useState(false);
	const known = snapshot.goal.kind === "goal" ? snapshot.goal : null;

	return (
		<div className="mon">
			{(known || goal) && (
				<section className="mon-s" aria-label={t("monitor.goal")}>
					<span className="eyebrow">{t("monitor.goal")}</span>
					<button
						type="button"
						className="mon-i link-row"
						aria-label={t("monitor.openGoal")}
						onClick={() => setGoalOpen(true)}
					>
						<span className="accent" aria-hidden="true">
							◎
						</span>
						<span className="grow ell">{known?.objective ?? goal?.text}</span>
					</button>
				</section>
			)}
			{goalOpen && (
				<GoalDialog
					sessionId={sessionId}
					mode={known?.status === "complete" ? "set" : "edit"}
					objective={known?.objective ?? null}
					trusted={snapshot.approval.trusted}
					onClose={() => setGoalOpen(false)}
					report={host.report}
				/>
			)}
			{plan && (
				<section className="mon-s" aria-label={t("monitor.plan")}>
					<span className="eyebrow">{t("monitor.plan")}</span>
					<button
						type="button"
						className="mon-i link-row"
						onClick={() => request("panel.open", { sessionId, pane: "plan" }).catch(host.report)}
					>
						<span aria-hidden="true">▤</span>
						<span className="grow ell">{outline(plan.plan).title}</span>
						<PlanBadge status={plan.status} />
					</button>
				</section>
			)}
			<section className="mon-s" aria-label={t("monitor.environment")}>
				<span className="eyebrow">{t("monitor.environment")}</span>
				{changed.files > 0 && (
					<button
						type="button"
						className="mon-i link-row"
						aria-label={t("monitor.reviewChanges", {
							files:
								changed.files === 1
									? t("monitor.oneFile")
									: t("monitor.files", { count: String(changed.files) }),
						})}
						onClick={() => openChanges(sessionId, { scope: { kind: "uncommitted" } }).catch(host.report)}
					>
						<span className="ok">+{changed.added}</span>
						<span className="err">−{changed.removed}</span>
						<span className="muted">
							{changed.files === 1 ? t("monitor.oneFile") : t("monitor.files", { count: String(changed.files) })}
						</span>
					</button>
				)}
				<div className="mon-i">
					<span className="muted">
						{local ? t("monitor.local") : (summary?.cwd.split(/[\\/]/).at(-1) ?? t("monitor.local"))}
					</span>
					{branch && (
						<>
							<span className="faint">·</span>
							<span className="ell">⎇ {branch}</span>
						</>
					)}
				</div>
				{branch && (
					<>
						<button
							type="button"
							className="btn sm start"
							onClick={() => openChanges(sessionId, { commit: true }).catch(host.report)}
						>
							{t("monitor.commitOrPush")}
						</button>
						<PullRequestCard sessionId={sessionId} running={snapshot.running} host={host} />
					</>
				)}
			</section>
			{outputs.length > 0 && (
				<section className="mon-s" aria-label={t("monitor.outputs")}>
					<span className="eyebrow">{t("monitor.outputs")}</span>
					{outputs.map(({ turn, file }) => (
						<button
							key={`${turn.turnId}:${file.path}`}
							type="button"
							className="mon-i link-row"
							title={file.path}
							onClick={() => openOutput(sessionId, turn.turnId, file.path).catch(host.report)}
						>
							<span className="ficon small" aria-hidden="true">
								{fileExtension(file.path)}
							</span>
							<span className="grow ell">{file.path}</span>
						</button>
					))}
				</section>
			)}
			{agents.length > 0 && (
				<section className="mon-s" aria-label={t("monitor.subagents")}>
					<span className="eyebrow">{t("monitor.subagents")}</span>
					{agents.map((agent) => (
						<AgentLine key={agent.id} sessionId={sessionId} agent={agent} now={now} host={host} />
					))}
				</section>
			)}
			{snapshot.commands.length > 0 && (
				<section className="mon-s" aria-label={t("monitor.commands")}>
					<span className="eyebrow">{t("monitor.commands")}</span>
					{snapshot.commands.map((command) => (
						<CommandRow key={command.id} sessionId={sessionId} command={command} now={now} host={host} />
					))}
				</section>
			)}
			<Loops sessionId={sessionId} snapshot={snapshot} host={host} />
			{pages.length > 0 && (
				<section className="mon-s" aria-label={t("monitor.browser")}>
					<span className="eyebrow">{t("monitor.browser")}</span>
					{pages.map((tab) => (
						<button
							key={tab.id}
							type="button"
							className="mon-i link-row"
							onClick={() =>
								request("browser.select", { sessionId, tabId: tab.id })
									.then(() => request("panel.open", { sessionId, pane: "browser" }))
									.catch(host.report)
							}
						>
							<span className={tab.control.kind === "diffra" ? "dot info" : "dot hollow"} aria-hidden="true" />
							<span className="grow ell">{tabLabel(tab, t)}</span>
							{tab.control.kind !== "user" && (
								<span className="faint xs">
									{t(tab.control.kind === "diffra" ? "monitor.browserDiffra" : "monitor.browserTakenOver")}
								</span>
							)}
						</button>
					))}
				</section>
			)}
			{used.length > 0 && (
				<section className="mon-s" aria-label={t("monitor.used")}>
					<span className="eyebrow">{t("monitor.used")}</span>
					<div className="row wrap g4">
						{used.map((name) => (
							<span key={name} className="badge">
								{name}
							</span>
						))}
					</div>
				</section>
			)}
			{(statuses.length > 0 || widgets.length > 0) && <Extensions statuses={statuses} widgets={widgets} />}
			{snapshot.usage && <ContextCard sessionId={sessionId} usage={snapshot.usage} host={host} />}
		</div>
	);
}

function AgentLine({
	sessionId,
	agent,
	now,
	host,
}: {
	sessionId: string;
	agent: AgentItem;
	now: number;
	host: PaneProps["host"];
}) {
	const t = useT();
	const name = `${agent.agentType} · ${agent.description}`;
	const mark =
		agent.status === "running" || agent.status === "background" ? (
			<span className="spin" aria-hidden="true" />
		) : agent.status === "done" ? (
			<span className="ok" aria-hidden="true">
				✓
			</span>
		) : (
			<span className={agent.status === "failed" ? "err" : "warn"} aria-hidden="true">
				✕
			</span>
		);
	const state =
		agent.status === "running" || agent.status === "background" ? (
			<span className="faint xs">{duration(now - agent.startedAt, t)}</span>
		) : agent.status === "done" ? (
			<span className="faint xs">
				{agent.durationMs === null ? t("transcript.agentDone") : duration(agent.durationMs, t)}
			</span>
		) : (
			<span className={agent.status === "failed" ? "err xs" : "warn xs"}>
				{t(agent.status === "failed" ? "transcript.agentFailed" : "transcript.agentCancelled")}
			</span>
		);
	const open = host.openAgent;
	return (
		<div className="mon-i">
			{open ? (
				<button
					type="button"
					className="link-row grow"
					aria-label={t("monitor.openAgent", { name })}
					onClick={() => open(agent.id)}
				>
					{mark}
					<span className="grow ell">{name}</span>
				</button>
			) : (
				<span className="row grow">
					{mark}
					<span className="grow ell">{name}</span>
				</span>
			)}
			{state}
			{agent.status === "background" && (
				<button
					type="button"
					className="btn ghost sm"
					aria-label={t("monitor.stopAgent", { name })}
					onClick={() => request("session.stopAgent", { sessionId, agentId: agent.id }).catch(host.report)}
				>
					{t("monitor.stop")}
				</button>
			)}
		</div>
	);
}

// The session's loops: off (and why), or New loop, the list the cron extension prints into the transcript, Clear
// all, and that a loop was scheduled; the extension tells hosts nothing more (C44).
function Loops({
	sessionId,
	snapshot,
	host,
}: {
	sessionId: string;
	snapshot: SessionSnapshot;
	host: PaneProps["host"];
}) {
	const t = useT();
	const [open, setOpen] = useState(false);
	const loops = snapshot.loops;
	const run = (command: "list" | "clear") => {
		request("session.loopCommand", { sessionId, command }).catch(host.report);
	};
	return (
		<section className="mon-s" aria-label={t("monitor.loops")}>
			<span className="eyebrow">{t("monitor.loops")}</span>
			{loops.kind === "off" ? (
				<p className="note sm">{t(loops.reason === "setting" ? "loop.offSetting" : "loop.offExtension")}</p>
			) : (
				<>
					{loops.scheduled && (
						<div className="mon-i">
							<span className="accent" aria-hidden="true">
								↻
							</span>
							<span className="grow">{t("monitor.loopsScheduled")}</span>
						</div>
					)}
					<div className="row wrap g4">
						<button type="button" className="btn sm" onClick={() => setOpen(true)}>
							{t("monitor.newLoop")}
						</button>
						<button type="button" className="btn ghost sm" onClick={() => run("list")}>
							{t("monitor.listLoops")}
						</button>
						<button type="button" className="btn ghost sm" onClick={() => run("clear")}>
							{t("monitor.clearLoops")}
						</button>
					</div>
					<p className="xs faint">{t("loop.notice")}</p>
					{open && (
						<LoopDialog sessionId={sessionId} loops={loops} onClose={() => setOpen(false)} report={host.report} />
					)}
				</>
			)}
		</section>
	);
}

function Extensions({ statuses, widgets }: { statuses: ExtensionStatus[]; widgets: ExtensionWidget[] }) {
	const t = useT();
	return (
		<section className="mon-s" aria-label={t("monitor.extensions")}>
			<span className="eyebrow">{t("monitor.extensions")}</span>
			{statuses.map((status) => (
				<div key={status.key} className="mon-i">
					<span className="grow ell" title={status.key}>
						{status.text}
					</span>
				</div>
			))}
			{widgets.map((widget) => (
				<div key={widget.key} className="mon-widget" title={widget.key}>
					{widget.lines.join("\n")}
				</div>
			))}
		</section>
	);
}

function ContextCard({
	sessionId,
	usage,
	host,
}: {
	sessionId: string;
	usage: NonNullable<PaneProps["snapshot"]["usage"]>;
	host: PaneProps["host"];
}) {
	const t = useT();
	const now = useNow(usage.cacheWarming.state.kind === "scheduled");
	const percent =
		usage.contextTokens !== null && usage.contextWindow > 0
			? Math.min(100, Math.round((usage.contextTokens / usage.contextWindow) * 100))
			: null;
	const cost = `$${usage.cost.toFixed(2)}`;
	return (
		<section className="rcard" aria-label={t("monitor.context")}>
			<div className="rcard-h">
				<span>{t("monitor.context")}</span>
				<span className="sp" />
				{usage.contextWindow > 0 && (
					<>
						<span className="ring" style={ring(percent ?? 0)} aria-hidden="true" />
						<span className="muted">
							{t(percent === null ? "monitor.contextUnknown" : "monitor.contextUse", {
								percent: String(percent),
								window: contextText(usage.contextWindow),
							})}
						</span>
					</>
				)}
			</div>
			<div className="rcard-b muted">
				<div className="row">
					<span className="grow">{t(usage.cacheHits === null ? "monitor.cost" : "monitor.costHits")}</span>
					<span>{usage.cacheHits === null ? cost : `${cost} · ${Math.round(usage.cacheHits)}%`}</span>
				</div>
				<div className="row">
					<span className="grow">{cacheWarmingText(usage.cacheWarming, now, t)}</span>
				</div>
				<div className="row">
					<span className="grow xs">
						{usage.compactAt === null
							? t("monitor.autoCompactOff")
							: t("monitor.autoCompactAt", { tokens: contextText(usage.compactAt) })}
					</span>
					<button
						type="button"
						className="btn ghost sm"
						onClick={() => request("session.compact", { sessionId, instructions: null }).catch(host.report)}
					>
						{t("monitor.compactNow")}
					</button>
				</div>
			</div>
		</section>
	);
}

// React types custom properties only through an assertion.
function ring(percent: number): CSSProperties {
	return { "--p": percent } as CSSProperties;
}

// The lines the session's turns changed, in files they did not undo, and how many files.
function changedLines(turns: TurnFilesItem[]): { added: number; removed: number; files: number } {
	const files = new Set<string>();
	let added = 0;
	let removed = 0;
	for (const turn of turns) {
		for (const file of turn.files) {
			files.add(file.path);
			added += file.additions;
			removed += file.deletions;
		}
	}
	return { added, removed, files: files.size };
}

// The MCP servers and skills the transcript shows the session using.
function usedResources(items: TranscriptItem[], t: ReturnType<typeof useT>): string[] {
	const used = new Set<string>();
	for (const item of items) {
		if (item.kind !== "tool") continue;
		if (item.step.kind === "mcp") used.add(t("monitor.usedMcp", { name: item.step.server }));
		if (item.step.kind === "skill") used.add(t("monitor.usedSkill", { name: item.step.name }));
	}
	return [...used];
}

// The session folder's branch, read again when a run ends.
function useBranch(sessionId: string, running: boolean): string | null {
	const [branch, setBranch] = useState<string | null>(null);
	useEffect(() => {
		if (running) return;
		let current = true;
		request("session.branch", { sessionId })
			.then((found) => {
				if (current) setBranch(found);
			})
			.catch((error: unknown) => console.error("Reading the branch failed", error));
		return () => {
			current = false;
		};
	}, [sessionId, running]);
	return branch;
}
