// The line at the end of the conversation while a run goes on and writes nothing into it: it waits for the model,
// the model thinks, the model writes a tool call's arguments, or the context is compacted. Main says which; the line
// only draws it, with how long the quiet stretch has lasted once that is a second.
import type { TranscriptDetail } from "../../shared/ipc.ts";
import type { RunActivity } from "../../shared/session.ts";
import { useT } from "../i18n.tsx";
import { duration } from "../time.ts";
import { toolLabel } from "./steps/step-text.ts";

export function ActivityLine({
	activity,
	detail,
	now,
}: {
	activity: RunActivity;
	detail: TranscriptDetail;
	now: number;
}) {
	const t = useT();
	// At the Thinking and Verbose levels a thought streams as a block of its own, so something is being written.
	if (activity.kind === "none" || (activity.kind === "thinking" && detail !== "normal")) return null;
	const elapsed = now - activity.since;
	const text =
		activity.kind === "writing"
			? t("activity.writing", { tool: toolLabel(activity.tool, t), target: activity.target }).trim()
			: t(`activity.${activity.kind}`);
	return (
		<output className="activity">
			<span className="shimmer">{text}</span>
			{elapsed >= 1000 && <span className="faint">{duration(elapsed, t)}</span>}
		</output>
	);
}
