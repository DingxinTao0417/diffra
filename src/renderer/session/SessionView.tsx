// One session: its title bar (the session menu, New window, and Panel, which shows or hides the right panel), the
// transcript (kept scrolled to the end while the user is there) and the composer, with the decision area:
// approvals dock above the composer, questions and plans take its place, and the goal bar sits over the box. A
// subagent's view or the session's tree (Ctrl Shift T, or Esc twice on an empty box as the CLI's setting says)
// takes the transcript's place. The right panel sits next to them unless it was popped out into its own window.
// Diffra Desktop's own `/` commands run here; every other message goes to the session. File links in the transcript
// and the panel open the session's Files pane, and the Files pane's Mention writes into the composer.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { FileReference } from "../../shared/files.ts";
import type { SessionSummary, Workspace } from "../../shared/ipc.ts";
import type { TranscriptItem } from "../../shared/session.ts";
import { useActions } from "../actions.tsx";
import { DecisionArea } from "../decision/DecisionArea.tsx";
import { GoalDialog } from "../dialogs/GoalDialog.tsx";
import { useT } from "../i18n.tsx";
import { modelControlText } from "../models/model-text.ts";
import { Panel, type PanelHost, usePaneShortcuts } from "../panel/Panel.tsx";
import { request } from "../request.ts";
import { useDesktopSettings, useSession } from "../streams.ts";
import type { PopoverAnchor } from "../ui/Popover.tsx";
import type { ApprovalControls } from "./ApprovalControl.tsx";
import type { Outgoing } from "./attachments.ts";
import type { CompletionSource } from "./Completion.tsx";
import { Composer, type McpServersSource } from "./Composer.tsx";
import { DESKTOP_COMMANDS, desktopCommand } from "./commands.ts";
import { takeDraft } from "./drafts.ts";
import { FileLinks } from "./file-links.ts";
import { GoalBar } from "./GoalBar.tsx";
import { mention, useMentions } from "./mentions.ts";
import { SessionStatus } from "./SessionStatus.tsx";
import { SubagentTitle, SubagentView } from "./SubagentView.tsx";
import { Transcript } from "./Transcript.tsx";
import { TreeTitle, TreeView } from "./Tree.tsx";

// How close to the end counts as "at the end": new output then keeps the view there.
const FOLLOW_DISTANCE = 80;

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
	const scroller = useRef<HTMLDivElement>(null);
	const following = useRef(true);
	// What the box holds, so it comes back after a subagent's view took the transcript's place.
	const typed = useRef<string | null>(null);
	typed.current ??= takeDraft(summary.id);
	const keepTyped = useCallback((text: string) => {
		typed.current = text;
	}, []);
	// What the Files pane mentioned last, for the composer to add; the number tells two mentions of one file apart.
	const [inserted, setInserted] = useState<{ text: string; id: number } | null>(null);
	const [goalDialog, setGoalDialog] = useState<"set" | "edit" | null>(null);
	const movedTo = snapshot?.movedTo ?? null;
	const sessionId = summary.id;
	const detail = settings?.transcriptDetail ?? "normal";
	usePaneShortcuts(sessionId, actions.report);
	useMentions(sessionId, (text) => setInserted((old) => ({ text, id: (old?.id ?? 0) + 1 })));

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
			manage: (server) => actions.navigate({ kind: "settings", page: "mcp", field: server ?? undefined }),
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
		following.current = true;
		if (runCommand(message)) return;
		request(name, { sessionId, ...message }).catch((error: unknown) => console.error(error));
	};
	const stop = () => {
		request("session.abort", { sessionId }).catch((error: unknown) => console.error(error));
	};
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
		if (text !== null && (typed.current ?? "").trim() === "") typed.current = text;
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
	const title = summary.title ?? t("session.untitled");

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
								className="btn ghost sm"
								onClick={() => request("session.openWindow", { sessionId }).catch(actions.report)}
							>
								{t("session.newWindow")}
							</button>
							<button
								type="button"
								className={panel?.shown ? "btn sm" : "btn ghost sm"}
								aria-pressed={panel?.shown ?? false}
								disabled={!panel}
								onClick={() => request("panel.toggle", { sessionId }).catch(actions.report)}
							>
								{t("session.panel")}
							</button>
						</>
					)}
				</header>
				<div className="session-body">
					<div className="session-main">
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
								<div
									className="session-scroll"
									ref={scroller}
									onScroll={(event) => {
										const element = event.currentTarget;
										following.current =
											element.scrollHeight - element.scrollTop - element.clientHeight < FOLLOW_DISTANCE;
									}}
								>
									{snapshot && <Transcript sessionId={sessionId} snapshot={snapshot} detail={detail} />}
								</div>
								<Composer
									disabled={snapshot === null}
									starting={snapshot === null}
									queue={snapshot?.queue ?? null}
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
									draft={typed.current}
									inserted={inserted}
									onTyped={keepTyped}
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
					{snapshot && panel?.shown && !panel.poppedOut && (
						<Panel
							placement="docked"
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
