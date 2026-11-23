// One session: its title bar, the transcript (kept scrolled to the end while the user is there) and the
// composer, with the decision area: approvals dock above the composer, questions and plans take its place.
import { useEffect, useLayoutEffect, useRef } from "react";
import type { SessionSummary, Workspace } from "../../shared/ipc.ts";
import type { TranscriptItem } from "../../shared/session.ts";
import { useActions } from "../actions.tsx";
import { DecisionArea } from "../decision/DecisionArea.tsx";
import { useT } from "../i18n.tsx";
import { modelControlText } from "../models/model-text.ts";
import { request } from "../request.ts";
import { useSession } from "../streams.ts";
import type { PopoverAnchor } from "../ui/Popover.tsx";
import type { ApprovalControls } from "./ApprovalControl.tsx";
import { Composer } from "./Composer.tsx";
import { Transcript } from "./Transcript.tsx";

// How close to the end counts as "at the end": new output then keeps the view there.
const FOLLOW_DISTANCE = 80;

export function SessionView({ summary, workspace }: { summary: SessionSummary; workspace: Workspace | undefined }) {
	const t = useT();
	const actions = useActions();
	const snapshot = useSession(summary.id);
	const scroller = useRef<HTMLDivElement>(null);
	const following = useRef(true);
	const movedTo = snapshot?.movedTo ?? null;

	// The runtime now runs another session (a new one, or one it switched to): show that one instead.
	useEffect(() => {
		if (movedTo) actions.navigate({ kind: "session", sessionId: movedTo });
	}, [movedTo, actions]);

	useLayoutEffect(() => {
		const element = scroller.current;
		if (element && following.current && snapshot) element.scrollTop = element.scrollHeight;
	}, [snapshot]);

	// The decision area changes the composer's height (a question's next page, a note row): the transcript
	// above it keeps showing its end.
	useEffect(() => {
		const element = scroller.current;
		if (!element) return;
		const observer = new ResizeObserver(() => {
			if (following.current) element.scrollTop = element.scrollHeight;
		});
		observer.observe(element);
		return () => observer.disconnect();
	}, []);

	const send = (name: "session.prompt" | "session.followUp") => (text: string) => {
		following.current = true;
		request(name, { sessionId: summary.id, text }).catch((error: unknown) => console.error(error));
	};
	const stop = () => {
		request("session.abort", { sessionId: summary.id }).catch((error: unknown) => console.error(error));
	};
	const model = snapshot?.model ?? null;
	const modelControl = model && {
		text: modelControlText(model, snapshot?.thinking ?? null, t),
		open: (anchor: PopoverAnchor) => actions.modelMenu(anchor, { kind: "session", sessionId: summary.id }),
	};
	const approval: ApprovalControls | null = snapshot && {
		state: snapshot.approval,
		setMode: (mode) => request("session.setApprovalMode", { sessionId: summary.id, mode }).catch(actions.report),
		leavePlan: () => request("session.leavePlanMode", { sessionId: summary.id }).catch(actions.report),
	};
	const decisions = snapshot?.decisions ?? [];
	const first = decisions[0];
	const area = first && <DecisionArea sessionId={summary.id} decisions={decisions} model={modelControl} />;

	return (
		<div className="session">
			<header className="titlebar">
				<div className="titlebar-text">
					<h2 className="h2 ell">{summary.title ?? t("session.untitled")}</h2>
					{workspace && (
						<span className="xs muted ell" title={summary.cwd}>
							{workspace.name}
							{summary.cwd !== workspace.folder && ` · ${summary.cwd.split(/[\\/]/).at(-1)}`}
						</span>
					)}
				</div>
				<span className="sp" />
				<button
					type="button"
					className="btn ghost sm icon"
					aria-label={t("menu.session")}
					onClick={(event) =>
						actions.sessionMenu(
							summary,
							{ kind: "below", rect: event.currentTarget.getBoundingClientRect() },
							lastReply(snapshot?.items ?? []),
						)
					}
				>
					⋯
				</button>
			</header>
			<div
				className="session-scroll"
				ref={scroller}
				onScroll={(event) => {
					const element = event.currentTarget;
					following.current = element.scrollHeight - element.scrollTop - element.clientHeight < FOLLOW_DISTANCE;
				}}
			>
				{snapshot && <Transcript snapshot={snapshot} />}
			</div>
			<Composer
				disabled={snapshot === null}
				queue={snapshot?.queue ?? null}
				model={modelControl}
				approval={approval}
				dock={area ?? null}
				replaced={first?.kind === "questions" || first?.kind === "plan"}
				run={snapshot?.running ? { onQueue: send("session.followUp"), onStop: stop } : null}
				onSend={send("session.prompt")}
			/>
		</div>
	);
}

// The text of the latest assistant reply, for Copy last reply.
function lastReply(items: TranscriptItem[]): string | undefined {
	return items.findLast((item) => item.kind === "text")?.text;
}
