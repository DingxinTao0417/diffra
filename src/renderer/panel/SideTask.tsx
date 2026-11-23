// The Side task pane: quick questions next to the run without touching it. They go to a second session on the
// fast model that reads a copy of the conversation and the folder; nothing is saved, and closing the tab or
// Clear forgets it. Each answer can be copied or sent to the main chat.
import { type FormEvent, type KeyboardEvent, useLayoutEffect, useRef, useState } from "react";
import type { TranscriptItem } from "../../shared/session.ts";
import { useT } from "../i18n.tsx";
import { request } from "../request.ts";
import { Markdown } from "../session/Markdown.tsx";
import { StepRow } from "../session/steps/StepRow.tsx";
import { useSideTask } from "../streams.ts";
import type { PaneProps } from "./Panel.tsx";

export function SideTaskPane({ sessionId, host }: PaneProps) {
	const t = useT();
	const side = useSideTask(sessionId);
	const [text, setText] = useState("");
	const [sending, setSending] = useState(false);
	const scroller = useRef<HTMLDivElement>(null);
	const items = side?.items ?? [];
	const busy = sending || side?.running === true;

	useLayoutEffect(() => {
		const element = scroller.current;
		if (element && side) element.scrollTop = element.scrollHeight;
	}, [side]);

	const send = (event?: FormEvent) => {
		event?.preventDefault();
		const question = text.trim();
		if (question === "" || busy) return;
		setSending(true);
		request("side.send", { sessionId, text: question })
			.then(() => setText(""))
			.catch(host.report)
			.finally(() => setSending(false));
	};
	const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
		if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) send(event);
	};

	return (
		<div className="side-task">
			<div className="row xs side-task-h">
				<span className="muted grow">{t("side.intro")}</span>
				<button
					type="button"
					className="btn ghost sm"
					disabled={items.length === 0}
					onClick={() => request("side.clear", { sessionId }).catch(host.report)}
				>
					{t("side.clear")}
				</button>
			</div>
			<div className="side-task-scroll" ref={scroller} role="log" aria-label={t("side.label")}>
				{blocks(items).map((block) => (
					<SideBlock key={block.item.id} block={block} sessionId={sessionId} host={host} />
				))}
				{side?.running && <output className="spin" aria-label={t("side.answering")} />}
			</div>
			<form className="cbox" onSubmit={send}>
				<textarea
					className="cin"
					rows={1}
					aria-label={t("side.message")}
					placeholder={t("side.placeholder")}
					value={text}
					onChange={(event) => setText(event.target.value)}
					onKeyDown={onKeyDown}
				/>
				<div className="cbar">
					<span className="xs faint grow">{t("side.tools")}</span>
					{side?.model && <span className="ctl">{side.model}</span>}
					<button type="submit" className="btn sm primary" disabled={busy || text.trim() === ""}>
						{t("side.send")}
					</button>
				</div>
			</form>
		</div>
	);
}

type Block =
	| { kind: "item"; item: Exclude<TranscriptItem, { kind: "actions" }> }
	/** The end of an answer: its text goes with it, for Copy and Send to the main chat. */
	| { kind: "answer"; item: Extract<TranscriptItem, { kind: "actions" }>; question: string; answer: string };

// Each answer's actions carry the question it answers and its text.
function blocks(items: TranscriptItem[]): Block[] {
	const result: Block[] = [];
	let question = "";
	let answer: string[] = [];
	for (const item of items) {
		if (item.kind === "user") {
			question = item.text;
			answer = [];
		}
		if (item.kind === "text") answer.push(item.text);
		if (item.kind === "actions") result.push({ kind: "answer", item, question, answer: answer.join("\n\n") });
		else result.push({ kind: "item", item });
	}
	return result;
}

function SideBlock({ block, sessionId, host }: { block: Block; sessionId: string; host: PaneProps["host"] }) {
	const t = useT();
	if (block.kind === "answer") {
		return (
			<div className="row">
				<button
					type="button"
					className="btn ghost sm"
					onClick={() => request("app.copy", { text: block.answer }).catch(host.report)}
				>
					{t("side.copy")}
				</button>
				<button
					type="button"
					className="btn ghost sm"
					onClick={() =>
						request("session.followUp", {
							sessionId,
							text: t("side.forward", { question: block.question, answer: block.answer }),
							images: [],
						}).catch(host.report)
					}
				>
					{t("side.toMain")}
				</button>
			</div>
		);
	}
	const item = block.item;
	switch (item.kind) {
		case "user":
			return <div className="umsg">{item.text}</div>;
		case "text":
			return item.text.trim() === "" ? null : (
				<div className="narr">
					<Markdown text={item.text} />
				</div>
			);
		case "tool":
			return <StepRow tool={item} opened={false} />;
		case "notice":
			return <div className={item.level === "error" ? "sysline err" : "sysline"}>{item.text}</div>;
		default:
			return null;
	}
}
