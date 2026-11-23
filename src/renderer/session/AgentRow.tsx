// A subagent in the transcript: its type in its own color, its task, where it stands (running with the time
// so far, in the background, done with how long it took, failed, cancelled) and, while it runs, its latest
// tool calls under it. The row opens the subagent's view.
import { memo } from "react";
import type { TranscriptItem } from "../../shared/session.ts";
import { useActions } from "../actions.tsx";
import { useT } from "../i18n.tsx";
import { duration } from "../time.ts";
import { StatusMark } from "./steps/StepRow.tsx";
import { toolLabel } from "./steps/step-text.ts";

type AgentItem = Extract<TranscriptItem, { kind: "agent" }>;

// Subagent types get one of these colors, the same one each time.
const COLORS = ["var(--info)", "var(--pink)", "var(--ok)", "var(--warn)", "var(--accent)"];
// A running subagent shows this many of its latest calls.
const SHOWN_CALLS = 3;

export const AgentRow = memo(function AgentRow({
	sessionId,
	agent,
	now,
}: {
	sessionId: string;
	agent: AgentItem;
	now: number;
}) {
	const t = useT();
	const actions = useActions();
	const running = agent.status === "running";
	return (
		<section className="agent" aria-label={t("transcript.agent", { type: agent.agentType })}>
			<button
				type="button"
				className="tli"
				aria-label={t("transcript.openAgent", { type: agent.agentType, description: agent.description })}
				onClick={() => actions.navigate({ kind: "subagent", sessionId, agentId: agent.id })}
			>
				<span className="agent-dot" style={{ background: agentColor(agent.agentType) }} aria-hidden="true" />
				<span className="b">{agent.agentType}</span>
				{agent.description && <span className="muted ell">· {agent.description}</span>}
				<span className="sp" />
				<AgentStatus agent={agent} now={now} />
			</button>
			{running && agent.calls.length > 0 && (
				<div className="tlg-b">
					{agent.calls.slice(-SHOWN_CALLS).map((call, index) => (
						// The latest calls, oldest first; a call has no identity of its own here.
						// biome-ignore lint/suspicious/noArrayIndexKey: see above
						<div key={index} className="tli">
							<StatusMark status={call.status} warning={false} />
							<span className="tli-name">{toolLabel(call.name, t)}</span>
							{call.summary && <span className="arg">{call.summary}</span>}
						</div>
					))}
				</div>
			)}
		</section>
	);
});

/** Where a subagent stands, in a few words. */
export function AgentStatus({ agent, now }: { agent: AgentItem; now: number }) {
	const t = useT();
	switch (agent.status) {
		case "running":
			return (
				<>
					<span className="spin" aria-hidden="true" />
					<span className="faint xs">
						{t("transcript.agentRunning", { time: duration(now - agent.startedAt, t) })}
					</span>
				</>
			);
		case "background":
			return (
				<>
					<span className="spin" aria-hidden="true" />
					<span className="faint xs">{t("transcript.agentBackground")}</span>
				</>
			);
		case "done":
			return (
				<span className="ok xs">
					{agent.durationMs === null
						? t("transcript.agentDone")
						: t("transcript.agentDoneIn", { time: duration(agent.durationMs, t) })}
				</span>
			);
		case "failed":
			return <span className="err xs">{t("transcript.agentFailed")}</span>;
		case "cancelled":
			return <span className="warn xs">{t("transcript.agentCancelled")}</span>;
	}
}

/** The color a subagent type shows in. */
export function agentColor(agentType: string): string {
	let hash = 0;
	for (const char of agentType) hash = (hash * 31 + (char.codePointAt(0) ?? 0)) % 997;
	return COLORS[hash % COLORS.length] ?? "var(--info)";
}
