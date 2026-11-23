// The message box: Enter sends; while a run goes on Enter steers it, Alt Enter queues for after it, and
// Stop ends it. Messages waiting to steer or follow show above the box, and an approval or an extension's
// question docks above it while the box waits. In a session, ＋ and Shift Tab switch plan mode on and off
// (the plan chip also ends it), and the approval control picks the tier. The model control opens the model
// menu, also with Ctrl L (Cmd L on macOS).
import { type KeyboardEvent, type ReactElement, useEffect, useRef, useState } from "react";
import type { SessionQueue } from "../../shared/session.ts";
import { MODE_KEYS } from "../decision/approval-text.ts";
import { useT } from "../i18n.tsx";
import { Menu } from "../ui/Menu.tsx";
import type { PopoverAnchor } from "../ui/Popover.tsx";
import { ApprovalControl, type ApprovalControls } from "./ApprovalControl.tsx";

/** The model control: its text ("opus-5-5 · High") and what opens the model menu above it. */
export interface ModelControl {
	text: string;
	open: (anchor: PopoverAnchor) => void;
}

export function Composer({
	disabled,
	queue,
	model,
	approval,
	dock,
	replaced,
	run,
	onSend,
}: {
	disabled: boolean;
	queue: SessionQueue | null;
	model: ModelControl | null;
	/** The session's approval mode; null on the new-session page, where the default mode applies. */
	approval: ApprovalControls | null;
	/** What docks above the box (an approval, an extension's question); the box waits while it is there. */
	dock: ReactElement | null;
	/** The dock takes the box's place (questions, a plan approval); what was typed stays for later. */
	replaced: boolean;
	/** Set while a run goes on. */
	run: { onQueue: (text: string) => void; onStop: () => void } | null;
	onSend: (text: string) => void;
}) {
	const t = useT();
	const [text, setText] = useState("");
	const [plus, setPlus] = useState<PopoverAnchor | null>(null);
	const control = useRef<HTMLButtonElement>(null);
	const waiting = dock !== null;
	const ready = text.trim() !== "" && !disabled && !waiting;
	const open = model?.open;
	const planning = approval?.state.mode === "plan";
	const togglePlan = () => {
		if (planning) approval?.leavePlan();
		else approval?.setMode("plan");
	};

	useEffect(() => {
		if (!open) return;
		const onKey = (event: globalThis.KeyboardEvent) => {
			const mod = window.diffra.platform === "darwin" ? event.metaKey : event.ctrlKey;
			if (!mod || event.key.toLowerCase() !== "l" || !control.current) return;
			event.preventDefault();
			open({ kind: "above", rect: control.current.getBoundingClientRect() });
		};
		document.addEventListener("keydown", onKey);
		return () => document.removeEventListener("keydown", onKey);
	}, [open]);

	const submit = (queueIt: boolean) => {
		if (!ready) return;
		setText("");
		if (queueIt && run) run.onQueue(text.trim());
		else onSend(text.trim());
	};

	const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
		if (event.key === "Tab" && event.shiftKey && approval) {
			event.preventDefault();
			togglePlan();
			return;
		}
		// Enter also confirms an IME composition (Chinese, Japanese input); that must not send.
		if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
		event.preventDefault();
		submit(event.altKey);
	};

	const queued = queue
		? [
				...queue.steering.map((text) => ({ text, steer: true })),
				...queue.followUp.map((text) => ({ text, steer: false })),
			]
		: [];
	return (
		<div className="composer">
			{queued.length > 0 && (
				<ul className="queue" aria-label={t("composer.queueLabel")}>
					{queued.map((entry, index) => (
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
			{dock}
			{!replaced && (
				<div className="cbox">
					<textarea
						className="cin"
						rows={2}
						aria-label={t("composer.label")}
						placeholder={
							waiting
								? t("composer.placeholderWaiting")
								: run
									? t("composer.placeholderRunning")
									: t("composer.placeholder")
						}
						value={text}
						disabled={waiting}
						onChange={(event) => setText(event.target.value)}
						onKeyDown={onKeyDown}
					/>
					<div className="cbar">
						{approval && (
							<button
								type="button"
								className="btn ghost sm icon"
								aria-label={t("composer.add")}
								aria-haspopup="menu"
								onClick={(event) =>
									setPlus({ kind: "above", rect: event.currentTarget.getBoundingClientRect() })
								}
							>
								＋
							</button>
						)}
						{planning && (
							<button
								type="button"
								className="plan-chip"
								aria-label={t("composer.leavePlan")}
								title={t("composer.leavePlan")}
								onClick={approval?.leavePlan}
							>
								{t(MODE_KEYS.plan)} ✕
							</button>
						)}
						{approval && <ApprovalControl controls={approval} />}
						<span className="sp" />
						{model && (
							<button
								ref={control}
								type="button"
								className="ctl"
								aria-haspopup="dialog"
								aria-label={t("composer.model", { model: model.text })}
								onClick={(event) =>
									model.open({ kind: "above", rect: event.currentTarget.getBoundingClientRect() })
								}
							>
								{model.text} ▾
							</button>
						)}
						{run ? (
							<button
								type="button"
								className="btn sm danger"
								aria-label={t("composer.stop")}
								onClick={run.onStop}
							>
								■ {t("composer.stop")}
							</button>
						) : (
							<button type="button" className="btn sm primary" disabled={!ready} onClick={() => submit(false)}>
								{t("composer.send")}
							</button>
						)}
					</div>
				</div>
			)}
			{plus && (
				<Menu
					anchor={plus}
					label={t("composer.add")}
					onClose={() => setPlus(null)}
					entries={[
						{
							kind: "item",
							label: planning ? t("composer.leavePlan") : t("composer.plan"),
							hint: t("composer.planKey"),
							onSelect: togglePlan,
						},
					]}
				/>
			)}
		</div>
	);
}
