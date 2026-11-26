// Read-only command output, without opening a shell or taking over the side panel.
import { plainOutput } from "../../shared/plain-text.ts";
import type { BackgroundCommandSummary, TranscriptItem } from "../../shared/session.ts";
import { useT } from "../i18n.tsx";
import { request } from "../request.ts";
import { useCommandOutput } from "../streams.ts";
import { Dialog } from "../ui/Dialog.tsx";

export type CommandRow =
	| { kind: "background"; command: BackgroundCommandSummary }
	| { kind: "step"; item: Extract<TranscriptItem, { kind: "tool" }>; text: string };

export function CommandOutput({
	sessionId,
	row,
	onClose,
	report,
}: {
	sessionId: string;
	row: CommandRow;
	onClose: () => void;
	report: (error: unknown) => void;
}) {
	const t = useT();
	const command = row.kind === "background" ? row.command.command : row.text;
	return (
		<Dialog
			title={t("step.commandOutput")}
			subtitle={<p className="ov-command-line mono sm">{command}</p>}
			wide
			onClose={onClose}
			footer={
				<>
					{row.kind === "background" ? (
						<button
							type="button"
							className="btn ghost"
							onClick={() => {
								request("terminal.showCommand", { sessionId, commandId: row.command.id })
									.then(onClose)
									.catch(report);
							}}
						>
							{t("overview.openInTerminal")}
						</button>
					) : row.item.cut?.full ? (
						<button
							type="button"
							className="btn ghost"
							onClick={() => request("session.openStepOutput", { sessionId, stepId: row.item.id }).catch(report)}
						>
							{t("step.openFull")}
						</button>
					) : null}
					<button type="button" className="btn ghost" data-autofocus onClick={onClose}>
						{t("common.close")}
					</button>
				</>
			}
		>
			{row.kind === "background" ? (
				<BackgroundOutput sessionId={sessionId} command={row.command} />
			) : (
				<OutputText output={row.item.output} running={row.item.status === "running"} />
			)}
		</Dialog>
	);
}

function BackgroundOutput({ sessionId, command }: { sessionId: string; command: BackgroundCommandSummary }) {
	const output = useCommandOutput(sessionId, command.id);
	return (
		<OutputText output={[output, command.error].filter(Boolean).join("\n")} running={command.status === "running"} />
	);
}

function OutputText({ output, running }: { output: string; running: boolean }) {
	const t = useT();
	return output === "" ? (
		<p className="muted sm">{t(running ? "overview.waitingOutput" : "overview.noCommandOutput")}</p>
	) : (
		// biome-ignore lint/a11y/noNoninteractiveTabindex: keyboard users need to scroll the bounded output.
		<pre className="pre" tabIndex={0}>
			{plainOutput(output)}
		</pre>
	);
}
