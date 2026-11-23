// A subagent's view, in the session's place next to its panel: the task the parent gave it, its tool calls as a
// group of steps (live while it runs), its answer once the call returned it, and that it can be stopped (in the
// background) but not messaged. The title names the session it belongs to, which Back to the session returns to.
import type { TranscriptDetail } from "../../shared/ipc.ts";
import type { TranscriptItem } from "../../shared/session.ts";
import { useActions } from "../actions.tsx";
import { useT } from "../i18n.tsx";
import { request } from "../request.ts";
import { useSubagent } from "../streams.ts";
import { useNow } from "../time.ts";
import { AgentStatus, agentColor } from "./AgentRow.tsx";
import { Markdown } from "./Markdown.tsx";
import { StepGroup } from "./Transcript.tsx";

type AgentItem = Extract<TranscriptItem, { kind: "agent" }>;

/** The title bar's text and buttons for a subagent of the session titled `sessionTitle`. */
export function SubagentTitle({
	sessionId,
	sessionTitle,
	agent,
}: {
	sessionId: string;
	sessionTitle: string;
	agent: AgentItem;
}) {
	const t = useT();
	const actions = useActions();
	const now = useNow(agent.status === "running" || agent.status === "background");
	const back = () => actions.navigate({ kind: "session", sessionId });
	return (
		<>
			<div className="titlebar-text">
				<div className="row">
					<button type="button" className="link muted sm ell" onClick={back}>
						{sessionTitle}
					</button>
					<span className="faint" aria-hidden="true">
						›
					</span>
					<h2 className="h2 ell">
						{agent.agentType} · {agent.description}
					</h2>
				</div>
				<div className="row xs muted">
					<span
						className="agent-dot small"
						style={{ background: agentColor(agent.agentType) }}
						aria-hidden="true"
					/>
					<span>{t("subagent.kind")}</span>
					<span aria-hidden="true">·</span>
					<AgentStatus agent={agent} now={now} />
				</div>
			</div>
			<span className="sp" />
			{agent.status === "background" && (
				<button
					type="button"
					className="btn sm"
					onClick={() => request("session.stopAgent", { sessionId, agentId: agent.id }).catch(actions.report)}
				>
					{t("subagent.stop")}
				</button>
			)}
			<button type="button" className="btn ghost sm" onClick={back}>
				{t("subagent.back")}
			</button>
		</>
	);
}

/** The subagent's transcript. */
export function SubagentView({
	sessionId,
	agent,
	detail,
}: {
	sessionId: string;
	agent: AgentItem;
	detail: TranscriptDetail;
}) {
	const t = useT();
	const log = useSubagent(sessionId, agent.id);
	const running = agent.status === "running" || agent.status === "background";
	const now = useNow(running);
	return (
		<div className="session-scroll">
			<div className="tx" role="log" aria-label={t("subagent.label")}>
				{log && (
					<>
						<div className="umsg task">
							<span className="xs faint">{t("subagent.task")}</span>
							{log.task}
						</div>
						{log.calls.length > 0 && (
							<StepGroup key={log.calls[0]?.id} steps={log.calls} live={running} detail={detail} now={now} />
						)}
						{running && log.calls.length === 0 && (
							<div className="tlg-h">
								<span className="spin" aria-hidden="true" />
								{t("subagent.starting")}
							</div>
						)}
						{log.answer !== null && log.answer.trim() !== "" && (
							<div className="narr">
								<Markdown text={log.answer} />
							</div>
						)}
					</>
				)}
				<div className="sysline">
					<span className="dot hollow" aria-hidden="true" />
					{t(agent.status === "background" ? "subagent.readOnlyBackground" : "subagent.readOnly")}
				</div>
			</div>
		</div>
	);
}
