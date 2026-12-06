// One session: its title bar (the session menu, and icon buttons: Terminal and Browser open a new tab of theirs in
// the right panel, Files, Changes and Side task show their tab, then the overview card and Panel, which shows or
// hides the right panel with its tabs as they are), the conversation (Conversation.tsx: the transcript in its
// scroll box) with the overview card floating over it, and the composer, with the decision area:
// approvals dock above the composer, questions and plans take its place, and the goal bar sits over the box. A
// subagent's view or the session's tree (Ctrl Shift T, or Esc twice on an empty box as the CLI's setting says)
// takes the transcript's place. The right panel sits next to them, or over them while its Maximize is on, unless it
// was popped out into its own window.
// Diffra Desktop's own `/` commands run here; every other message goes to the session. File links in the transcript
// and the panel open the session's Files pane, a step's Open full output asks main for the file the SDK kept, and
// the Files pane's Mention writes into the composer. A session on a server names its machine and the
// connection's state under its title.
import {
	Folder,
	GitCompare,
	Globe,
	ListTodo,
	type LucideIcon,
	MessageCircleQuestion,
	PanelRight,
	Server,
	SquareTerminal,
} from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { FileReference } from "../../shared/files.ts";
import type { QueueAction, SessionSummary, Workspace } from "../../shared/ipc.ts";
import type { WorkspaceRemote } from "../../shared/servers.ts";
import type { TranscriptItem } from "../../shared/session.ts";
import { useActions } from "../actions.tsx";
import { DecisionArea } from "../decision/DecisionArea.tsx";
import { GoalDialog } from "../dialogs/GoalDialog.tsx";
import { useT } from "../i18n.tsx";
import { modelControlText } from "../models/model-text.ts";
import { Panel, type PanelCover, type PanelHost, usePaneShortcuts } from "../panel/Panel.tsx";
import { USER_SHELL } from "../panel/panes.ts";
import { focusNextTerminal } from "../panel/Terminal.tsx";
import { request } from "../request.ts";
import { remoteLabel, remoteMachine } from "../servers/remote.ts";
import { StateDot } from "../servers/ServerRows.tsx";
import { useDesktopSettings, useServers, useSession } from "../streams.ts";
import type { PopoverAnchor } from "../ui/Popover.tsx";
import type { ApprovalControls } from "./ApprovalControl.tsx";
import type { Outgoing } from "./attachments.ts";
import type { CompletionSource } from "./Completion.tsx";
import { Composer, type McpServersSource } from "./Composer.tsx";
import { Conversation, type ConversationHandle } from "./Conversation.tsx";
import { DESKTOP_COMMANDS, desktopCommand } from "./commands.ts";
import { updateDraft } from "./drafts.ts";
import { FileLinks } from "./file-links.ts";
import { GoalBar } from "./GoalBar.tsx";
import { mention } from "./mentions.ts";
import { Overview, useOverviewOpen } from "./Overview.tsx";
import { SessionStatus } from "./SessionStatus.tsx";
import { SubagentTitle, SubagentView } from "./SubagentView.tsx";
import { StepOutputs } from "./step-outputs.ts";
import { TreeTitle, TreeView } from "./Tree.tsx";

/** The session column's width from which the overview card shows (the container query in session.css). */
const OVERVIEW_MIN_WIDTH = 1180;

/** `agentId` shows one of the session's subagents in the transcript's place, `tree` the session's tree. */
export function SessionView({
	summary,
	workspace,
	agentId,
	tree,
}: {
	summary: SessionSummary;
	workspace: Workspace | undefined;
	agentId: string | null;
	tree: boolean;
}) {
	const t = useT();
	const actions = useActions();
	const snapshot = useSession(summary.id);
	const settings = useDesktopSettings();
	const conversation = useRef<ConversationHandle>(null);
	const [goalDialog, setGoalDialog] = useState<"set" | "edit" | null>(null);
	const [overview, setOverview] = useOverviewOpen();
	// The card hides in a column narrower than OVERVIEW_MIN_WIDTH (session.css); the button says what is on screen.
	const mainRef = useRef<HTMLDivElement>(null);
	const [roomForOverview, setRoomForOverview] = useState(true);
	useLayoutEffect(() => {
		const main = mainRef.current;
		if (!main) return;
		const measure = () => setRoomForOverview(main.clientWidth >= OVERVIEW_MIN_WIDTH);
		measure();
		const observer = new ResizeObserver(measure);
		observer.observe(main);
		return () => observer.disconnect();
	}, []);
	const overviewCard = useRef<HTMLElement>(null);
	// The card takes the focus when the user opens it, so Esc closes it again: as it appears, before anything else can
	// be typed, never a frame later, when the focus may already be in the message box.
	const opening = useRef(false);
	useLayoutEffect(() => {
		if (overview && opening.current) overviewCard.current?.focus();
		opening.current = false;
	}, [overview]);
	const overviewButton = useRef<HTMLButtonElement>(null);
	// Whether the docked panel covers the conversation (Maximize), or all of it but a column for the conversation (the
	// Design tab's Expand): this window's choice, until the panel hides.
	const [covered, setCovered] = useState<"full" | "side" | null>(null);
	const movedTo = snapshot?.movedTo ?? null;
	const sessionId = summary.id;
	const detail = settings?.transcriptDetail ?? "normal";
	usePaneShortcuts(sessionId, actions.report);

	// Ctrl Shift T (Cmd Shift T on macOS) opens the session's tree, as the session menu's Tree does.
	useEffect(() => {
		const onKey = (event: KeyboardEvent) => {
			const mod = window.diffra.platform === "darwin" ? event.metaKey : event.ctrlKey;
			if (!mod || !event.shiftKey || event.key.toLowerCase() !== "t") return;
			event.preventDefault();
			actions.navigate({ kind: "tree", sessionId });
		};
		document.addEventListener("keydown", onKey);
		return () => document.removeEventListener("keydown", onKey);
	}, [actions, sessionId]);

	// Esc stops the run, as in the CLI, unless something on top takes it first: a menu, a dialog, a decision the run
	// waits on (whose Esc answers it), the completion list, the find bar, or the right panel (a terminal, a page).
	const running = snapshot?.running === true && !tree && agentId === null && (snapshot?.decisions.length ?? 0) === 0;
	useEffect(() => {
		if (!running) return;
		const onKey = (event: KeyboardEvent) => {
			if (event.key !== "Escape" || event.defaultPrevented || event.isComposing) return;
			if (document.querySelector(".pop, .scrim")) return;
			if (event.target instanceof Element && event.target.closest(".pane")) return;
			event.preventDefault();
			request("session.abort", { sessionId }).catch((error: unknown) => console.error(error));
		};
		document.addEventListener("keydown", onKey);
		return () => document.removeEventListener("keydown", onKey);
	}, [running, sessionId]);

	// The runtime now runs another session (a new one, or one it switched to): show that one instead.
	useEffect(() => {
		if (movedTo) actions.navigate({ kind: "session", sessionId: movedTo });
	}, [movedTo, actions]);

	const completion = useMemo<CompletionSource>(
		() => ({
			commands: async () => [
				...DESKTOP_COMMANDS,
				...(await request("session.commands", { sessionId })).map((command) => ({
					kind: "session" as const,
					command,
				})),
			],
			files: (query) => request("files.complete", { scope: { kind: "session", sessionId }, query }),
		}),
		[sessionId],
	);
	const mcp = useMemo<McpServersSource>(
		() => ({
			read: () => request("mcp.read", { folder: summary.cwd, sessionId }),
			manage: (server) => actions.navigate({ kind: "extensions", tab: "mcp", field: server ?? undefined }),
		}),
		[summary.cwd, sessionId, actions],
	);
	const host = useMemo<PanelHost>(
		() => ({
			report: actions.report,
			openAgent: (id) => actions.navigate({ kind: "subagent", sessionId, agentId: id }),
			mention: (text) => mention(sessionId, text),
		}),
		[actions, sessionId],
	);
	const openFile = useCallback(
		(reference: FileReference) => {
			request("files.open", { sessionId, path: reference.path, lines: reference.lines }).catch(actions.report);
		},
		[sessionId, actions],
	);
	const openOutput = useCallback(
		(stepId: string) => {
			request("session.openStepOutput", { sessionId, stepId }).catch(actions.report);
		},
		[sessionId, actions],
	);

	const items = snapshot?.items ?? [];
	// Diffra Desktop's own commands do what the session menu does; the rest goes to the session.
	const runCommand = (message: Outgoing): boolean => {
		const command = message.images.length === 0 ? desktopCommand(message.text) : null;
		if (!command) return false;
		const reply = lastReply(items);
		switch (command.name) {
			case "compact":
				request("session.compact", { sessionId, instructions: command.args || null }).catch(actions.report);
				break;
			case "fork":
				actions.forkFrom(summary);
				break;
			case "clone":
				request("session.clone", { sessionId })
					.then(({ sessionId: clone }) => actions.openSession(clone))
					.catch(actions.report);
				break;
			case "copy":
				if (reply) request("app.copy", { text: reply }).catch(actions.report);
				break;
			case "name":
				if (command.args) request("session.rename", { sessionId, name: command.args }).catch(actions.report);
				else actions.rename(summary);
				break;
			case "export":
				actions.exportSession(summary);
				break;
			case "session":
				actions.sessionInfo(sessionId);
				break;
			case "new":
				actions.navigate({ kind: "home", workspaceId: summary.workspaceId });
				break;
		}
		return true;
	};
	const send = (name: "session.prompt" | "session.followUp") => (message: Outgoing) => {
		conversation.current?.follow();
		if (runCommand(message)) return;
		request(name, { sessionId, ...message }).catch((error: unknown) => console.error(error));
	};
	const stop = () => {
		request("session.abort", { sessionId }).catch((error: unknown) => console.error(error));
	};
	// A refusal (the queue changed meanwhile) shows in the window; nothing goes back into the box then.
	const takeQueue = (action: QueueAction) =>
		request("session.queue", { sessionId, action }).catch((error: unknown) => {
			actions.report(error);
			return [];
		});
	// Esc twice on an empty box does what the CLI's `doubleEscapeAction` setting says: the tree, a fork, or nothing.
	const doubleEscape = () => {
		request("session.doubleEscape", { sessionId })
			.then((action) => {
				if (action === "tree") actions.navigate({ kind: "tree", sessionId });
				if (action === "fork") actions.forkFrom(summary);
			})
			.catch(actions.report);
	};
	const backFromTree = (text: string | null) => {
		// A user message's text goes back into the box unless something is typed there, as in the CLI.
		if (text !== null) updateDraft(sessionId, (draft) => (draft.text.trim() === "" ? { ...draft, text } : draft));
		actions.navigate({ kind: "session", sessionId });
	};
	const goal = snapshot?.goal;
	const model = snapshot?.model ?? null;
	const modelControl = model && {
		text: modelControlText(model, snapshot?.thinking ?? null, t),
		open: (anchor: PopoverAnchor) => actions.modelMenu(anchor, { kind: "session", sessionId }),
		id: model.id,
		image: model.image,
	};
	const approval: ApprovalControls | null = snapshot && {
		state: snapshot.approval,
		setMode: (mode) => request("session.setApprovalMode", { sessionId, mode }).catch(actions.report),
		leavePlan: () => request("session.leavePlanMode", { sessionId }).catch(actions.report),
	};
	const decisions = snapshot?.decisions ?? [];
	const first = decisions[0];
	const area = first && <DecisionArea sessionId={sessionId} decisions={decisions} model={modelControl} />;
	const agent = agentId === null ? undefined : items.find((item) => item.kind === "agent" && item.id === agentId);
	const panel = snapshot?.panel;
	const docked = panel?.shown === true && !panel.poppedOut;
	const cover: PanelCover = {
		on: covered === "full" && docked,
		set: (on) => setCovered(on ? "full" : null),
		side: covered === "side" && docked,
		setSide: (on) => setCovered(on ? "side" : null),
	};
	// A panel that hid or popped out comes back next to the conversation.
	useEffect(() => {
		if (!docked) setCovered(null);
	}, [docked]);
	const title = summary.title ?? t("session.untitled");
	const open = (work: Promise<unknown>) => {
		work.catch(actions.report);
	};
	// The title bar's buttons for the panel, in their order: what each is called and what it opens.
	const panelButtons: Array<{ label: string; icon: LucideIcon; open: () => void }> = [
		{
			label: t("pane.terminal"),
			icon: SquareTerminal,
			open: () => {
				focusNextTerminal();
				open(request("terminal.open", { sessionId, shell: USER_SHELL }));
			},
		},
		{ label: t("pane.browser"), icon: Globe, open: () => open(request("browser.newTab", { sessionId })) },
		{ label: t("pane.files"), icon: Folder, open: () => open(request("panel.open", { sessionId, pane: "files" })) },
		{
			label: t("pane.changes"),
			icon: GitCompare,
			open: () => open(request("panel.open", { sessionId, pane: "changes" })),
		},
		{
			label: t("pane.sideTask"),
			icon: MessageCircleQuestion,
			open: () => open(request("panel.open", { sessionId, pane: "side-task" })),
		},
	];

	return (
		<FileLinks.Provider value={openFile}>
			<div className="session">
				<header className="titlebar">
					{tree ? (
						<TreeTitle sessionTitle={title} onBack={() => backFromTree(null)} />
					) : agent?.kind === "agent" ? (
						<SubagentTitle sessionId={sessionId} sessionTitle={title} agent={agent} />
					) : (
						<>
							<div className="titlebar-text">
								<div className="row">
									<h2 className="h2 ell">{title}</h2>
									<button
										type="button"
										className="btn ghost sm icon"
										aria-label={t("menu.session")}
										onClick={(event) =>
											actions.sessionMenu(
												summary,
												{ kind: "below", rect: event.currentTarget.getBoundingClientRect() },
												lastReply(items),
											)
										}
									>
										⋯
									</button>
								</div>
								{workspace?.remote && <RemoteLine remote={workspace.remote} />}
							</div>
							<span className="sp" />
							{panelButtons.map(({ label, icon: Icon, open: onClick }) => (
								<button
									key={label}
									type="button"
									className="tb-btn"
									aria-label={label}
									title={label}
									disabled={!panel}
									onClick={onClick}
								>
									<Icon size={16} strokeWidth={1.7} aria-hidden="true" />
								</button>
							))}
							<button
								ref={overviewButton}
								type="button"
								className="tb-btn"
								aria-label={t("overview.label")}
								title={t("overview.label")}
								aria-pressed={overview && roomForOverview}
								disabled={!roomForOverview}
								onClick={() => {
									opening.current = !overview;
									setOverview(!overview);
								}}
							>
								<ListTodo size={16} strokeWidth={1.7} aria-hidden="true" />
							</button>
							<button
								type="button"
								className="tb-btn"
								aria-label={t("session.panel")}
								title={t("session.panel")}
								aria-pressed={panel?.shown ?? false}
								disabled={!panel}
								onClick={() => open(request("panel.toggle", { sessionId }))}
							>
								<PanelRight size={16} strokeWidth={1.7} aria-hidden="true" />
							</button>
						</>
					)}
				</header>
				<div className="session-body">
					<div
						ref={mainRef}
						className={["session-main", overview && "ov-open", cover.on && "covered", cover.side && "side"]
							.filter(Boolean)
							.join(" ")}
					>
						{tree ? (
							<TreeView sessionId={sessionId} onLeave={backFromTree} />
						) : agentId !== null ? (
							agent?.kind === "agent" ? (
								<SubagentView sessionId={sessionId} agent={agent} detail={detail} />
							) : (
								<div className="session-scroll">
									<p className="tx muted">{t("subagent.gone")}</p>
								</div>
							)
						) : (
							<>
								<div className="session-stage">
									<StepOutputs.Provider value={openOutput}>
										<Conversation
											ref={conversation}
											sessionId={sessionId}
											snapshot={snapshot}
											detail={detail}
										/>
									</StepOutputs.Provider>
									{/* A session the runtime replaced is no longer open: the view goes to the new one. */}
									{overview && snapshot && !snapshot.movedTo && (
										<Overview
											ref={overviewCard}
											sessionId={sessionId}
											snapshot={snapshot}
											summary={summary}
											workspace={workspace}
											host={host}
											onGoal={setGoalDialog}
											onClose={() => {
												setOverview(false);
												overviewButton.current?.focus();
											}}
										/>
									)}
								</div>
								<Composer
									disabled={snapshot === null}
									starting={snapshot === null}
									queue={snapshot?.queue ?? null}
									takeQueue={takeQueue}
									model={modelControl}
									approval={approval}
									dock={area ?? null}
									goal={
										goal?.kind === "goal" ? (
											<GoalBar
												sessionId={sessionId}
												goal={goal}
												onEdit={() => setGoalDialog("edit")}
												report={actions.report}
											/>
										) : null
									}
									onGoal={() => setGoalDialog("set")}
									onDoubleEscape={doubleEscape}
									status={snapshot && <SessionStatus sessionId={sessionId} snapshot={snapshot} />}
									replaced={first?.kind === "questions" || first?.kind === "plan"}
									run={snapshot?.running ? { onQueue: send("session.followUp"), onStop: stop } : null}
									completion={completion}
									mcp={mcp}
									sessionId={sessionId}
									onSend={send("session.prompt")}
								/>
							</>
						)}
					</div>
					{goalDialog && snapshot && (
						<GoalDialog
							sessionId={sessionId}
							mode={goalDialog}
							objective={goalDialog === "edit" && goal?.kind === "goal" ? goal.objective : null}
							trusted={snapshot.approval.trusted}
							onTrust={() => {
								setGoalDialog(null);
								actions.navigate({ kind: "settings", page: "trust" });
							}}
							onClose={() => setGoalDialog(null)}
							report={actions.report}
						/>
					)}
					{snapshot && docked && (
						<Panel
							placement="docked"
							cover={cover}
							sessionId={sessionId}
							snapshot={snapshot}
							summary={summary}
							workspace={workspace}
							host={host}
						/>
					)}
				</div>
			</div>
		</FileLinks.Provider>
	);
}

// The text of the latest assistant reply, for Copy last reply.
function lastReply(items: TranscriptItem[]): string | undefined {
	return items.findLast((item) => item.kind === "text")?.text;
}

// Under a remote session's title: the machine and where the connection stands (connected, connecting, lost, failed),
// with `user@host:/path` as its tooltip.
function RemoteLine({ remote }: { remote: WorkspaceRemote }) {
	const t = useT();
	const machine = remoteMachine(useServers(), remote);
	return (
		<span className="row g4 xs muted remote-line" title={remoteLabel(remote, machine)}>
			<Server size={12} strokeWidth={1.8} aria-hidden="true" />
			<span className="ell">{machine?.name ?? t("sidebar.serverGone")}</span>
			{machine && <StateDot state={machine.state} />}
		</span>
	);
}
