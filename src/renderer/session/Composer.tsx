// The message box: Enter or the arrow button sends (or Ctrl Enter, as Settings › General says); while a run goes on it steers the run
// and Alt with it queues for after it (or the other way round, as the settings say), and Stop ends it. Messages waiting to steer or follow show above the box
// (a lone one can go back into the box to edit, be removed, or steer the run now; several go back into the box together, as the SDK
// takes its queue back only whole), and an approval or an extension's
// question docks above it while the box waits. ＋ attaches files (also Ctrl U, a paste or a drop anywhere on
// the window; while files are dragged over it the box shows a drop zone) and, in a session, switches plan mode (also Shift Tab), starts a goal, a skill or a prompt template,
// and lists the session's MCP servers with what the session shows of them; `/` and `@` complete commands and files. Attached images get a warning when the model can't read
// them. The approval control picks the tier; the model control opens the model menu, also with Ctrl L.

import { ArrowUp, ChevronDown, CornerDownLeft, FileUp, ListTodo, Pencil, Plus, Square, Trash2, X } from "lucide-react";
import {
	type ClipboardEvent,
	type KeyboardEvent,
	type ReactElement,
	useCallback,
	useEffect,
	useLayoutEffect,
	useRef,
	useState,
} from "react";
import type { McpServerInfo, McpView } from "../../shared/extensions.ts";
import type { QueueAction } from "../../shared/ipc.ts";
import type { SessionQueue } from "../../shared/session.ts";
import { MODE_KEYS } from "../decision/approval-text.ts";
import { toolCount } from "../extensions/McpServers.tsx";
import { useT } from "../i18n.tsx";
import { useDesktopSettings } from "../streams.ts";
import { Menu, type MenuEntry } from "../ui/Menu.tsx";
import type { PopoverAnchor } from "../ui/Popover.tsx";
import { ApprovalControl, type ApprovalControls } from "./ApprovalControl.tsx";
import { type AttachFailure, type Attachment, foldPaste, type Outgoing, outgoing, readFiles } from "./attachments.ts";
import { CompletionList, type CompletionSource, type Edit, useCompletion } from "./Completion.tsx";
import type { CommandOption } from "./commands.ts";
import { clearDraft, draftOf, updateDraft, useDraft } from "./drafts.ts";
import { useMentions } from "./mentions.ts";

/** The model control: its text ("opus-5-5 · High"), what opens the model menu, and whether it reads images. */
export interface ModelControl {
	text: string;
	open: (anchor: PopoverAnchor) => void;
	/** The model's id, for the warning about images; null when no model is known yet. */
	id: string | null;
	image: boolean;
}

/** The session's MCP servers for ＋ › MCP servers, and the Extensions view's MCP tab at one of them (or at none). */
export interface McpServersSource {
	read: () => Promise<McpView>;
	manage: (server: string | null) => void;
}

type PlusMenu = { kind: "main" | "skills" | "prompts" | "mcp"; anchor: PopoverAnchor };

export function Composer({
	disabled,
	starting,
	queue,
	takeQueue = null,
	model,
	approval,
	where = null,
	dock,
	goal = null,
	onGoal,
	onDoubleEscape,
	status,
	replaced,
	run,
	completion,
	mcp = null,
	placeholder,
	sessionId,
	onSend,
}: {
	disabled: boolean;
	/** The session is being created or opened: typing works, sending waits. */
	starting: boolean;
	queue: SessionQueue | null;
	/** Takes messages off the queue; resolves to the texts that go back into the box. */
	takeQueue?: ((action: QueueAction) => Promise<string[]>) | null;
	model: ModelControl | null;
	/** The session's approval mode; null on the new-session page, where the default mode applies. */
	approval: ApprovalControls | null;
	/** The new-session page's controls for where the session runs, in the bar after the approval mode. */
	where?: ReactElement | null;
	/** What docks above the box (an approval, an extension's question); the box waits while it is there. */
	dock: ReactElement | null;
	/** The goal bar, over the box; null without a goal. */
	goal?: ReactElement | null;
	/** Opens the goal dialog, for ＋ › Goal; without it ＋ › Goal puts `/goal` in the box. */
	onGoal?: () => void;
	/** Esc twice on an empty box. */
	onDoubleEscape?: () => void;
	/** Notes over the box: a compaction or a retry with its Cancel, the files a run changes. */
	status: ReactElement | null;
	/** The dock takes the box's place (questions, a plan approval); what was typed stays for later. */
	replaced: boolean;
	/** Set while a run goes on. */
	run: { onQueue: (message: Outgoing) => void; onStop: () => void } | null;
	/** What `/` and `@` complete from; null where there is nothing to complete. */
	completion: CompletionSource | null;
	/** The session's MCP servers; null outside a session. */
	mcp?: McpServersSource | null;
	/** The empty box's hint where it differs: the new-session page has no commands to complete yet. */
	placeholder?: string;
	/** The draft's session, or null for the new-session page. */
	sessionId: string | null;
	onSend: (message: Outgoing) => void;
}) {
	const t = useT();
	const settings = useDesktopSettings();
	// Sending while a run goes on queues by default instead of steering; Alt does the other.
	const followUp = settings?.sendWhileRunning === "follow-up";
	const modEnter = settings?.enterKey === "mod-enter";
	const sendKey = modEnter ? `${window.diffra.platform === "darwin" ? "⌘" : "Ctrl"} Enter` : "Enter";
	const { text, attachments } = useDraft(sessionId);
	const [caret, setCaret] = useState(text.length);
	const [failures, setFailures] = useState<AttachFailure[]>([]);
	// Files are being dragged over the window: the box shows where they go.
	const [dragging, setDragging] = useState(false);
	const [plus, setPlus] = useState<PlusMenu | null>(null);
	const [commands, setCommands] = useState<CommandOption[]>([]);
	const [servers, setServers] = useState<McpServerInfo[]>([]);
	// Where the box's text is out of sight: it fades out under the edge with more text beyond it, top or bottom.
	const [fade, setFade] = useState({ top: false, bottom: false });
	const control = useRef<HTMLButtonElement>(null);
	const input = useRef<HTMLTextAreaElement>(null);
	const picker = useRef<HTMLInputElement>(null);
	// Where the caret goes after a completion rewrote the text.
	const pendingCaret = useRef<number | null>(null);
	// When Esc was last pressed on the empty box, for Esc twice.
	const lastEscape = useRef(0);
	const waiting = dock !== null;
	const message = outgoing(text, attachments);
	const ready = message !== null && !disabled && !waiting && !starting;
	const open = model?.open;
	const planning = approval?.state.mode === "plan";
	const blind =
		model !== null && model.id !== null && !model.image && attachments.some((item) => item.kind === "image");
	const complete = useCompletion(waiting ? null : completion, { text, caret });
	const togglePlan = () => {
		if (planning) approval?.leavePlan();
		else approval?.setMode("plan");
	};

	const setText = (text: string) => updateDraft(sessionId, (draft) => ({ ...draft, text }));
	const setAttachments = (change: (current: readonly Attachment[]) => Attachment[]) =>
		updateDraft(sessionId, (draft) => ({ ...draft, attachments: change(draft.attachments) }));

	// The box grows with what is typed up to ten lines and scrolls after that (the stylesheet's --cin-lines); where
	// more text is out of sight, the edge it lies past fades it out instead of cutting the line.
	const updateFade = useCallback(() => {
		const element = input.current;
		if (!element) return;
		const top = element.scrollTop > 0;
		// A box that scrolled to the caret stops a few pixels short of its end: half of one of its lines is not text
		// out of sight, and fading there would wash out the line being typed.
		const bottom = element.scrollHeight - element.scrollTop - element.clientHeight > element.clientHeight / 20;
		setFade((old) => (old.top === top && old.bottom === bottom ? old : { top, bottom }));
	}, []);
	// What is typed changes the text: the box's height changes with it, and with the room its width leaves (a wider
	// window wraps the same text into fewer lines).
	useLayoutEffect(() => {
		updateFade();
		const element = input.current;
		if (!element) return;
		const observer = new ResizeObserver(updateFade);
		observer.observe(element);
		return () => observer.disconnect();
	}, [updateFade]);
	// biome-ignore lint/correctness/useExhaustiveDependencies: `text` is the trigger: the text scrolls the box.
	useLayoutEffect(() => {
		updateFade();
		// Once laid out, the box has grown with the new text and scrolled to the caret, which this frame's layout does:
		// the next frame is where both are known.
		const frame = requestAnimationFrame(updateFade);
		return () => cancelAnimationFrame(frame);
	}, [text, updateFade]);

	// A mention updates the draft even if the composer is hidden. When visible, take focus at its end.
	useMentions(sessionId, () => {
		const end = draftOf(sessionId).text.length;
		input.current?.focus();
		pendingCaret.current = end;
		setCaret(end);
	});

	useLayoutEffect(() => {
		const element = input.current;
		if (element && pendingCaret.current !== null) {
			element.setSelectionRange(pendingCaret.current, pendingCaret.current);
			pendingCaret.current = null;
		}
	});

	const attach = (files: readonly File[]) => {
		readFiles(files)
			.then(({ attached, failed }) => {
				setAttachments((current) => [...current, ...attached]);
				setFailures(failed);
			})
			.catch((error: unknown) => console.error("Attaching failed", error));
	};

	// Ctrl L opens the model menu and Ctrl U attaches (Cmd on macOS).
	useEffect(() => {
		const onKey = (event: globalThis.KeyboardEvent) => {
			const mod = window.diffra.platform === "darwin" ? event.metaKey : event.ctrlKey;
			const key = event.key.toLowerCase();
			if (!mod || (key !== "l" && key !== "u")) return;
			if (key === "l" && open && control.current) {
				event.preventDefault();
				open({ kind: "below", rect: control.current.getBoundingClientRect(), align: "end" });
			}
			if (key === "u" && !waiting && !replaced) {
				event.preventDefault();
				picker.current?.click();
			}
		};
		document.addEventListener("keydown", onKey);
		return () => document.removeEventListener("keydown", onKey);
	}, [open, waiting, replaced]);

	// Files dropped anywhere on the window are attached; the window never opens them.
	const attachDropped = useRef(attach);
	attachDropped.current = attach;
	useEffect(() => {
		// Entering an element comes before leaving the one around it: above zero while files are over the window.
		let depth = 0;
		const carriesFiles = (event: DragEvent) => event.dataTransfer?.types.includes("Files") === true;
		const onDragEnter = (event: DragEvent) => {
			if (!carriesFiles(event)) return;
			depth += 1;
			setDragging(true);
		};
		const onDragLeave = (event: DragEvent) => {
			if (!carriesFiles(event)) return;
			depth = Math.max(0, depth - 1);
			if (depth === 0) setDragging(false);
		};
		const onDragOver = (event: DragEvent) => {
			if (carriesFiles(event)) event.preventDefault();
		};
		const onDrop = (event: DragEvent) => {
			depth = 0;
			setDragging(false);
			const files = [...(event.dataTransfer?.files ?? [])];
			if (files.length === 0) return;
			event.preventDefault();
			if (!waiting && !replaced) attachDropped.current(files);
		};
		window.addEventListener("dragenter", onDragEnter);
		window.addEventListener("dragleave", onDragLeave);
		window.addEventListener("dragover", onDragOver);
		window.addEventListener("drop", onDrop);
		return () => {
			window.removeEventListener("dragenter", onDragEnter);
			window.removeEventListener("dragleave", onDragLeave);
			window.removeEventListener("dragover", onDragOver);
			window.removeEventListener("drop", onDrop);
		};
	}, [waiting, replaced]);

	const edit = (next: Edit) => {
		setText(next.text);
		setCaret(next.caret);
		pendingCaret.current = next.caret;
		input.current?.focus();
	};

	// `typed` is the text a picked command just put in the box, which the state does not hold yet.
	const submit = (queueIt: boolean, typed = text) => {
		const sent = outgoing(typed, attachments);
		if (!sent || disabled || waiting || starting) return;
		clearDraft(sessionId);
		setCaret(0);
		setFailures([]);
		if (queueIt && run) run.onQueue(sent);
		else onSend(sent);
	};

	const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
		const completed = complete.keyDown(event);
		if (completed?.kind === "handled") return;
		if (completed?.kind === "picked") {
			if (completed.send) submit(event.altKey !== followUp, completed.edit.text);
			else edit(completed.edit);
			return;
		}
		// While a run goes on, Esc stops it (the session view listens); twice on an empty box counts only when idle.
		if (event.key === "Escape" && !run && onDoubleEscape && text === "" && attachments.length === 0) {
			// Within half a second, as the CLI's editor counts Esc twice.
			const now = Date.now();
			if (now - lastEscape.current < 500) {
				lastEscape.current = 0;
				onDoubleEscape();
			} else {
				lastEscape.current = now;
			}
			return;
		}
		if (event.key === "Tab" && event.shiftKey && approval) {
			event.preventDefault();
			togglePlan();
			return;
		}
		// Enter also confirms an IME composition (Chinese, Japanese input); that must not send.
		if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
		// With "Ctrl Enter sends", Enter alone writes a new line.
		if (modEnter && !(window.diffra.platform === "darwin" ? event.metaKey : event.ctrlKey)) return;
		event.preventDefault();
		submit(event.altKey !== followUp);
	};

	// Images in the clipboard are attached, and long text folds into a chip.
	const onPaste = (event: ClipboardEvent<HTMLTextAreaElement>) => {
		const files = [...event.clipboardData.files];
		if (files.length > 0) {
			event.preventDefault();
			attach(files);
			return;
		}
		const folded = foldPaste(event.clipboardData.getData("text/plain"));
		if (folded) {
			event.preventDefault();
			setAttachments((current) => [...current, folded]);
		}
	};

	const openPlus = (anchor: PopoverAnchor) => {
		setPlus({ kind: "main", anchor });
		completion
			?.commands()
			.then(setCommands)
			.catch((error: unknown) => console.error("Listing the commands failed", error));
		mcp?.read()
			.then((view) => setServers(view.servers))
			.catch((error: unknown) => console.error("Listing the MCP servers failed", error));
	};
	const insert = (command: string) => edit({ text: `/${command} ${text}`, caret: command.length + 2 });
	// Messages taken off the queue go back into the box before what is typed there.
	const take = (action: QueueAction) => {
		takeQueue?.(action)
			.then((texts) => {
				if (texts.length === 0) return;
				const next = [...texts, draftOf(sessionId).text].filter((part) => part.trim() !== "").join("\n\n");
				edit({ text: next, caret: next.length });
			})
			.catch((error: unknown) => console.error("Taking messages off the queue failed", error));
	};

	const queued = queue
		? [
				...queue.steering.map((text) => ({ text, steer: true })),
				...queue.followUp.map((text) => ({ text, steer: false })),
			]
		: [];
	return (
		<div className="composer">
			{status}
			{queued.length > 0 && (
				<ul className="queue" aria-label={t("composer.queueLabel")}>
					{queued.map((entry, index) => (
						// The queue holds plain strings, which may repeat; their place in it is their identity.
						// biome-ignore lint/suspicious/noArrayIndexKey: see above
						<li key={index} className="queue-row">
							<span className={entry.steer ? "badge b-acc" : "badge"}>
								{entry.steer ? t("composer.steering") : t("composer.queued")}
							</span>
							<span className="ell grow">{entry.text}</span>
							{takeQueue && queued.length === 1 && (
								<span className="queue-act">
									<button
										type="button"
										className="btn ghost sm icon"
										aria-label={t("composer.queueEdit")}
										title={t("composer.queueEdit")}
										onClick={() => take({ kind: "edit", steer: entry.steer, text: entry.text })}
									>
										<Pencil size={13} strokeWidth={1.8} aria-hidden="true" />
									</button>
									{!entry.steer && (
										<button
											type="button"
											className="btn ghost sm icon"
											aria-label={t("composer.queueSendNow")}
											title={t("composer.queueSendNow")}
											onClick={() => take({ kind: "send-now", steer: false, text: entry.text })}
										>
											<CornerDownLeft size={13} strokeWidth={1.8} aria-hidden="true" />
										</button>
									)}
									<button
										type="button"
										className="btn ghost sm icon"
										aria-label={t("composer.queueRemove")}
										title={t("composer.queueRemove")}
										onClick={() => take({ kind: "remove", steer: entry.steer, text: entry.text })}
									>
										<Trash2 size={13} strokeWidth={1.8} aria-hidden="true" />
									</button>
								</span>
							)}
						</li>
					))}
				</ul>
			)}
			{takeQueue && queued.length > 1 && (
				<div className="queue-foot">
					<span className="xs faint grow">{t("composer.queueTogether")}</span>
					<button type="button" className="btn ghost sm" onClick={() => take({ kind: "take-all" })}>
						<Pencil size={13} strokeWidth={1.8} aria-hidden="true" />
						{t("composer.queueTakeAll")}
					</button>
				</div>
			)}
			{dock}
			{!replaced && goal}
			{!replaced && (
				<div className="cbox-wrap">
					<CompletionList completion={complete} onPick={edit} />
					<div className="cbox">
						{attachments.length > 0 && (
							<ul className="attachments" aria-label={t("composer.attachments")}>
								{attachments.map((attachment) => (
									<AttachmentChip
										key={attachment.id}
										attachment={attachment}
										onRemove={() =>
											setAttachments((current) => current.filter(({ id }) => id !== attachment.id))
										}
									/>
								))}
							</ul>
						)}
						<textarea
							ref={input}
							className={
								fade.top || fade.bottom
									? `cin${fade.top ? " fade-top" : ""}${fade.bottom ? " fade-bottom" : ""}`
									: "cin"
							}
							rows={2}
							aria-label={t("composer.label")}
							placeholder={
								waiting
									? t("composer.placeholderWaiting")
									: run
										? t(followUp ? "composer.placeholderQueue" : "composer.placeholderRunning", {
												key: sendKey,
											})
										: (placeholder ?? t("composer.placeholder"))
							}
							value={text}
							disabled={waiting}
							onChange={(event) => {
								setText(event.target.value);
								setCaret(event.target.selectionStart);
							}}
							onSelect={(event) => setCaret(event.currentTarget.selectionStart)}
							onKeyDown={onKeyDown}
							onPaste={onPaste}
							onScroll={updateFade}
						/>
						<input
							ref={picker}
							type="file"
							multiple
							hidden
							aria-hidden="true"
							tabIndex={-1}
							onChange={(event) => {
								attach([...(event.target.files ?? [])]);
								event.target.value = "";
							}}
						/>
						{dragging && !waiting && (
							<div className="drop-zone">
								<FileUp size={18} strokeWidth={1.6} aria-hidden="true" />
								{t("composer.dropHere")}
							</div>
						)}
						<div className="cbar">
							<button
								type="button"
								className="cicon"
								aria-label={t("composer.add")}
								aria-haspopup="menu"
								disabled={waiting}
								onClick={(event) =>
									openPlus({ kind: "below", rect: event.currentTarget.getBoundingClientRect() })
								}
							>
								<Plus size={18} strokeWidth={1.8} aria-hidden="true" />
							</button>
							{planning && (
								<button
									type="button"
									className="plan-chip"
									aria-label={t("composer.leavePlan")}
									title={t("composer.leavePlan")}
									onClick={approval?.leavePlan}
								>
									{t(MODE_KEYS.plan)}
									<X size={12} strokeWidth={2} aria-hidden="true" />
								</button>
							)}
							{approval && <ApprovalControl controls={approval} />}
							{where}
							{starting ? (
								<output className="row g4 grow xs muted">
									<span className="spin" aria-hidden="true" />
									{t("composer.starting")}
								</output>
							) : blind && model?.id ? (
								<output className="xs warn grow">{t("composer.noImages", { model: model.id })}</output>
							) : (
								<span className="sp" />
							)}
							{model && (
								<button
									ref={control}
									type="button"
									className="ctl"
									aria-haspopup="dialog"
									aria-label={t("composer.model", { model: model.text })}
									onClick={(event) =>
										model.open({
											kind: "below",
											rect: event.currentTarget.getBoundingClientRect(),
											align: "end",
										})
									}
								>
									<span className="ell">{model.text}</span>
									<ChevronDown size={14} strokeWidth={1.8} aria-hidden="true" />
								</button>
							)}
							{run ? (
								<button
									type="button"
									className="csend stop"
									aria-label={t("composer.stop")}
									title={t("composer.stopTitle")}
									onClick={run.onStop}
								>
									<Square size={12} fill="currentColor" aria-hidden="true" />
								</button>
							) : (
								<button
									type="button"
									className="csend"
									aria-label={t("composer.send")}
									disabled={!ready}
									onClick={() => submit(false)}
								>
									<ArrowUp size={18} strokeWidth={2} aria-hidden="true" />
								</button>
							)}
						</div>
					</div>
					{failures.length > 0 && (
						<p className="note warn sm attach-failed" role="alert">
							{failures
								.map(({ name, reason }) =>
									t(reason === "too-large" ? "composer.tooLarge" : "composer.notText", { name }),
								)
								.join(" ")}
						</p>
					)}
				</div>
			)}
			{plus && (
				<Menu
					// Skills and prompt templates replace the menu's entries: a new menu focuses its first one.
					key={plus.kind}
					anchor={plus.anchor}
					label={t("composer.add")}
					onClose={() => setPlus(null)}
					entries={plusEntries(plus, commands, servers, t, {
						attach: () => picker.current?.click(),
						plan: approval ? { planning, toggle: togglePlan } : null,
						goal: onGoal ?? null,
						insert,
						open: (kind) => setPlus({ kind, anchor: plus.anchor }),
						manage: mcp?.manage ?? null,
					})}
				/>
			)}
		</div>
	);
}

function AttachmentChip({ attachment, onRemove }: { attachment: Attachment; onRemove: () => void }) {
	const t = useT();
	const name =
		attachment.kind === "paste" ? t("composer.pasted", { count: String(attachment.lines) }) : attachment.name;
	return (
		<li className="attach">
			{attachment.kind === "image" && (
				<img
					className="attach-thumb"
					src={`data:${attachment.image.mimeType};base64,${attachment.image.data}`}
					alt=""
				/>
			)}
			{attachment.kind === "todo" && <ListTodo size={13} strokeWidth={1.8} aria-hidden="true" />}
			<span className={attachment.kind === "file" ? "mono ell" : "ell"}>{name}</span>
			<button
				type="button"
				className="attach-x"
				aria-label={t("composer.removeAttachment", { name })}
				onClick={onRemove}
			>
				✕
			</button>
		</li>
	);
}

// The ＋ menu: attach, plan mode and a goal on top; skills, prompt templates and MCP servers open lists of their own
// in its place (picking closes a menu, and the list opens right after).
function plusEntries(
	menu: PlusMenu,
	commands: CommandOption[],
	servers: McpServerInfo[],
	t: ReturnType<typeof useT>,
	handlers: {
		attach: () => void;
		plan: { planning: boolean; toggle: () => void } | null;
		goal: (() => void) | null;
		insert: (command: string) => void;
		open: (kind: "skills" | "prompts" | "mcp") => void;
		manage: ((server: string | null) => void) | null;
	},
): MenuEntry[] {
	const session = commands.flatMap((option) => (option.kind === "session" ? [option.command] : []));
	const skills = session.filter((command) => command.source === "skill");
	const prompts = session.filter((command) => command.source === "prompt");
	const manage = handlers.manage;
	if (menu.kind === "mcp" && manage) return mcpEntries(servers, t, manage, handlers.insert);
	if (menu.kind !== "main") {
		return (menu.kind === "skills" ? skills : prompts).map((command) => ({
			kind: "item",
			label: command.source === "skill" ? command.name.replace(/^skill:/, "") : command.name,
			onSelect: () => handlers.insert(command.name),
		}));
	}
	const goal = session.find((command) => command.source === "extension" && command.name === "goal");
	const entries: MenuEntry[] = [
		{
			kind: "item",
			label: t("composer.attachMenu"),
			hint: t(window.diffra.platform === "darwin" ? "composer.attachKeyMac" : "composer.attachKey"),
			onSelect: handlers.attach,
		},
	];
	const plan = handlers.plan;
	if (plan) {
		entries.push({
			kind: "item",
			label: plan.planning ? t("composer.leavePlan") : t("composer.plan"),
			hint: t("composer.planKey"),
			onSelect: plan.toggle,
		});
	}
	if (goal) {
		const open = handlers.goal;
		entries.push({
			kind: "item",
			label: t("composer.goal"),
			onSelect: open ?? (() => handlers.insert(goal.name)),
		});
	}
	if (skills.length > 0) {
		entries.push({
			kind: "item",
			label: t("composer.skills"),
			detail: `${skills.length} ▸`,
			onSelect: () => handlers.open("skills"),
		});
	}
	if (prompts.length > 0) {
		entries.push({
			kind: "item",
			label: t("composer.prompts"),
			detail: `${prompts.length} ▸`,
			onSelect: () => handlers.open("prompts"),
		});
	}
	if (manage) {
		const waiting = servers.filter((server) => server.enabled && server.session?.kind === "none").length;
		entries.push({
			kind: "item",
			label: t("composer.mcp"),
			detail:
				waiting > 0
					? t("composer.mcpWaiting", { count: String(waiting) })
					: `${servers.length > 0 ? servers.length : ""} ▸`,
			onSelect: () => handlers.open("mcp"),
		});
	}
	return entries;
}

// ＋ › MCP servers: each server with what the session shows of it (its tools, or none yet), Sign in for a server that
// signs in with OAuth and has no tools (it puts `/mcp login <server>` in the box), and Manage MCP servers.
function mcpEntries(
	servers: McpServerInfo[],
	t: ReturnType<typeof useT>,
	manage: (server: string | null) => void,
	insert: (command: string) => void,
): MenuEntry[] {
	const entries: MenuEntry[] = servers.map((server) => ({
		kind: "item",
		label: server.name,
		detail: !server.enabled
			? t("mcp.disabled")
			: server.session?.kind === "tools"
				? toolCount(server.session.count, t)
				: t("mcp.noTools"),
		onSelect: () => manage(server.name),
	}));
	for (const server of servers) {
		if (server.oauth && server.enabled && server.session?.kind !== "tools") {
			entries.push({
				kind: "item",
				label: t("composer.mcpSignIn", { name: server.name }),
				onSelect: () => insert(`mcp login ${server.name}`),
			});
		}
	}
	if (entries.length > 0) entries.push({ kind: "separator" });
	entries.push({ kind: "item", label: t("composer.mcpManage"), onSelect: () => manage(null) });
	return entries;
}
