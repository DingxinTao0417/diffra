// A background command in Monitor: how it stands (running for how long, exited with its code, stopped, failed),
// its output, which follows the command while it is open, and Stop while it runs. The output shows here until
// the Terminal pane gives background commands read-only tabs of their own.
import { useLayoutEffect, useRef, useState } from "react";
import { plainOutput } from "../../shared/plain-text.ts";
import type { BackgroundCommandSummary } from "../../shared/session.ts";
import { useT } from "../i18n.tsx";
import { request } from "../request.ts";
import { useCommandOutput } from "../streams.ts";
import { duration } from "../time.ts";
import type { PanelHost } from "./Panel.tsx";

export function CommandRow({
	sessionId,
	command,
	now,
	host,
}: {
	sessionId: string;
	command: BackgroundCommandSummary;
	now: number;
	host: PanelHost;
}) {
	const t = useT();
	const [open, setOpen] = useState(false);
	const line = command.command.trim().split("\n")[0] ?? "";
	return (
		<div className="col g4">
			<div className="mon-i">
				<CommandMark command={command} />
				<span className="grow ell mono xs" title={command.command}>
					$ {line}
				</span>
				<span className={command.status === "failed" ? "err xs" : "faint xs"}>
					{command.status === "running"
						? duration(now - command.startedAt, t)
						: command.status === "exited"
							? t("monitor.exit", { code: String(command.exitCode) })
							: command.status === "stopped"
								? t("monitor.stopped")
								: t("monitor.failed")}
				</span>
				<button
					type="button"
					className="btn ghost sm"
					aria-expanded={open}
					aria-label={t("monitor.outputOf", { command: line })}
					onClick={() => setOpen(!open)}
				>
					{t("monitor.output")}
				</button>
				{command.status === "running" && (
					<button
						type="button"
						className="btn ghost sm"
						aria-label={t("monitor.stopCommand", { command: line })}
						onClick={() =>
							request("session.stopCommand", { sessionId, commandId: command.id }).catch(host.report)
						}
					>
						{t("monitor.stop")}
					</button>
				)}
			</div>
			{command.error && <span className="err xs">{command.error}</span>}
			{open && <CommandOutput sessionId={sessionId} commandId={command.id} label={line} />}
		</div>
	);
}

function CommandMark({ command }: { command: BackgroundCommandSummary }) {
	if (command.status === "running") return <span className="spin" aria-hidden="true" />;
	const ok = command.status === "exited" && command.exitCode === 0;
	return (
		<span className={ok ? "ok" : command.status === "stopped" ? "faint" : "err"} aria-hidden="true">
			{ok ? "✓" : command.status === "stopped" ? "■" : "✕"}
		</span>
	);
}

// The output follows its end while the user is there.
function CommandOutput({ sessionId, commandId, label }: { sessionId: string; commandId: string; label: string }) {
	const t = useT();
	const output = useCommandOutput(sessionId, commandId);
	const box = useRef<HTMLPreElement>(null);
	const following = useRef(true);
	const text = output === null ? "" : plainOutput(output);
	useLayoutEffect(() => {
		const element = box.current;
		if (element && following.current && text !== "") element.scrollTop = element.scrollHeight;
	}, [text]);
	return (
		<pre
			ref={box}
			className="mon-output"
			role="log"
			aria-label={t("monitor.outputOf", { command: label })}
			onScroll={(event) => {
				const element = event.currentTarget;
				following.current = element.scrollHeight - element.scrollTop - element.clientHeight < 24;
			}}
		>
			{output === null ? "" : text || t("monitor.noOutput")}
		</pre>
	);
}
