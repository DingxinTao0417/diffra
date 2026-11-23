// The message box: Enter sends; while a run goes on Enter steers it, Alt Enter queues for after it, and
// Stop ends it. Messages waiting to steer or follow show above the box.
import { type KeyboardEvent, useState } from "react";
import type { ModelInfo, SessionQueue } from "../../shared/session.ts";
import { useT } from "../i18n.tsx";

export function Composer({
	disabled,
	queue,
	model,
	run,
	onSend,
}: {
	disabled: boolean;
	queue: SessionQueue | null;
	model: ModelInfo | null;
	/** Set while a run goes on. */
	run: { onQueue: (text: string) => void; onStop: () => void } | null;
	onSend: (text: string) => void;
}) {
	const t = useT();
	const [text, setText] = useState("");
	const ready = text.trim() !== "" && !disabled;

	const submit = (queueIt: boolean) => {
		if (!ready) return;
		setText("");
		if (queueIt && run) run.onQueue(text.trim());
		else onSend(text.trim());
	};

	const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
		// Enter also confirms an IME composition (Chinese, Japanese input); that must not send.
		if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
		event.preventDefault();
		submit(event.altKey);
	};

	const waiting = queue
		? [
				...queue.steering.map((text) => ({ text, steer: true })),
				...queue.followUp.map((text) => ({ text, steer: false })),
			]
		: [];
	return (
		<div className="composer">
			{waiting.length > 0 && (
				<ul className="queue" aria-label={t("composer.queueLabel")}>
					{waiting.map((entry, index) => (
						// The queue holds plain strings, which may repeat; their place in it is their identity.
						// biome-ignore lint/suspicious/noArrayIndexKey: see above
						<li key={index} className="queue-row">
							<span className={entry.steer ? "badge b-acc" : "badge"}>
								{entry.steer ? t("composer.steering") : t("composer.queued")}
							</span>
							<span className="ell">{entry.text}</span>
						</li>
					))}
				</ul>
			)}
			<div className="cbox">
				<textarea
					className="cin"
					rows={2}
					aria-label={t("composer.label")}
					placeholder={run ? t("composer.placeholderRunning") : t("composer.placeholder")}
					value={text}
					onChange={(event) => setText(event.target.value)}
					onKeyDown={onKeyDown}
				/>
				<div className="cbar">
					<span className="sp" />
					{model && <span className="ctl">{model.name}</span>}
					{run ? (
						<button type="button" className="btn sm danger" aria-label={t("composer.stop")} onClick={run.onStop}>
							■ {t("composer.stop")}
						</button>
					) : (
						<button type="button" className="btn sm primary" disabled={!ready} onClick={() => submit(false)}>
							{t("composer.send")}
						</button>
					)}
				</div>
			</div>
		</div>
	);
}
