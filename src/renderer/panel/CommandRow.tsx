// A background command in Monitor: how it stands (running for how long, exited with its code, stopped, failed),
// Output, which opens the command's read-only tab in the Terminal pane, and Stop while it runs.
import type { BackgroundCommandSummary } from "../../shared/session.ts";
import { useT } from "../i18n.tsx";
import { request } from "../request.ts";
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
					aria-label={t("monitor.outputOf", { command: line })}
					onClick={() => request("terminal.showCommand", { sessionId, commandId: command.id }).catch(host.report)}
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
