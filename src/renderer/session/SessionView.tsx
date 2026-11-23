// One session: its title bar, the transcript (kept scrolled to the end while the user is there) and the composer.
import { useLayoutEffect, useRef } from "react";
import type { SessionSummary, Workspace } from "../../shared/ipc.ts";
import { useT } from "../i18n.tsx";
import { request } from "../request.ts";
import { useSession } from "../streams.ts";
import { Composer } from "./Composer.tsx";
import { Transcript } from "./Transcript.tsx";

// How close to the end counts as "at the end": new output then keeps the view there.
const FOLLOW_DISTANCE = 80;

export function SessionView({ summary, workspace }: { summary: SessionSummary; workspace: Workspace | undefined }) {
	const t = useT();
	const snapshot = useSession(summary.id);
	const scroller = useRef<HTMLDivElement>(null);
	const following = useRef(true);

	useLayoutEffect(() => {
		const element = scroller.current;
		if (element && following.current && snapshot) element.scrollTop = element.scrollHeight;
	}, [snapshot]);

	const send = (name: "session.prompt" | "session.followUp") => (text: string) => {
		following.current = true;
		request(name, { sessionId: summary.id, text }).catch((error: unknown) => console.error(error));
	};
	const stop = () => {
		request("session.abort", { sessionId: summary.id }).catch((error: unknown) => console.error(error));
	};

	return (
		<div className="session">
			<header className="titlebar">
				<div className="titlebar-text">
					<h2 className="h2 ell">{summary.title ?? t("session.untitled")}</h2>
					{workspace && (
						<span className="xs muted ell" title={workspace.folder}>
							{workspace.name}
						</span>
					)}
				</div>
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
				model={snapshot?.model ?? null}
				run={snapshot?.running ? { onQueue: send("session.followUp"), onStop: stop } : null}
				onSend={send("session.prompt")}
			/>
		</div>
	);
}
