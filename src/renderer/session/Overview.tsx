// The session overview: a card that floats over the top right of the conversation, opened and closed from the title
// bar (or with Esc while it has the focus) and open until then. Seven sections say where the session stands: Progress
// (the agent's task list, or the latest plan's steps), Goal, Outputs (the files its turns changed; a row opens the
// file's diff), Sources (what the agent read), Background (commands, dev servers, subagents and browser tabs at work,
// and loops), Environment (the folder, the branch with Commit or push… and its pull request, the approval mode, and
// what extensions show) and Context & cost. Progress shows while there is a list or a plan and Goal where the
// session has goals; the others always show. A section lists four rows; See all opens the pane that has the rest,
// or the rest in place where no pane has it. Whether the card is open is the window's view state, in localStorage.
import {
	Bot,
	ChevronUp,
	Circle,
	CircleCheck,
	CircleDot,
	CircleX,
	Ellipsis,
	File,
	FileText,
	Folder,
	GitBranch,
	Globe,
	Goal,
	type LucideIcon,
	Plug,
	Plus,
	Repeat,
	Server,
	Sparkles,
	Square,
	SquareArrowOutUpRight,
	SquareTerminal,
} from "lucide-react";
import { type CSSProperties, type KeyboardEvent, type ReactNode, type Ref, useEffect, useState } from "react";
import { insideFolder } from "../../shared/files.ts";
import type { SessionSummary, Workspace } from "../../shared/ipc.ts";
import type { SessionSnapshot, Source, Task, TranscriptItem } from "../../shared/session.ts";
import type { StringKey } from "../../shared/strings.ts";
import { MODE_KEYS } from "../decision/approval-text.ts";
import { LoopDialog } from "../dialogs/LoopDialog.tsx";
import { useT } from "../i18n.tsx";
import { cacheWarmingText, contextText } from "../models/model-text.ts";
import { tabLabel } from "../panel/Browser.tsx";
import { openChanges } from "../panel/changes-view.ts";
import type { PanelHost } from "../panel/Panel.tsx";
import { PullRequestCard } from "../panel/PullRequestCard.tsx";
import { request } from "../request.ts";
import { remoteLabel, remoteMachine } from "../servers/remote.ts";
import { StateDot } from "../servers/ServerRows.tsx";
import { useServers } from "../streams.ts";
import { duration, useNow } from "../time.ts";
import { TIER_ICONS, tierOf } from "./ApprovalControl.tsx";
import { GOAL_LOOKS } from "./GoalBar.tsx";
import { outline } from "./PlanCard.tsx";
import { isOutput, openOutput } from "./TurnFilesCard.tsx";

type ToolItem = Extract<TranscriptItem, { kind: "tool" }>;
type CommandRow =
	| { kind: "background"; command: SessionSnapshot["commands"][number] }
	| { kind: "step"; item: ToolItem; text: string };

// A section lists this many rows; See all has the rest.
const SHOWN_ROWS = 4;

// The goal extension's status is the Goal section, the approval extension's mode is Environment's, and the agents
// extension's widget lists the background subagents Background lists: Environment's Extensions leaves them out.
const GOAL_STATUS = "goal";
const SHOWN_ELSEWHERE = new Set([GOAL_STATUS, "approval-mode", "agents"]);

const COMMAND_MARKS = {
	running: { icon: SquareTerminal, tone: "accent", name: "overview.commandRunning" },
	done: { icon: CircleCheck, tone: "ok", name: "overview.commandDone" },
	failed: { icon: CircleX, tone: "err", name: "overview.commandFailed" },
	stopped: { icon: Square, tone: "muted", name: "overview.commandStopped" },
} as const;

const TASK_MARKS: Record<Task["status"], { icon: LucideIcon; tone: string; name: StringKey }> = {
	done: { icon: CircleCheck, tone: "ok", name: "overview.taskDone" },
	"in-progress": { icon: CircleDot, tone: "accent", name: "overview.taskRunning" },
	pending: { icon: Circle, tone: "faint", name: "overview.taskPending" },
};

/** `onGoal` opens the goal dialog to set a goal or edit the one there is; `onClose` closes the card. */
export function Overview({
	ref,
	sessionId,
	snapshot,
	summary,
	workspace,
	host,
	onGoal,
	onClose,
}: {
	ref: Ref<HTMLElement>;
	sessionId: string;
	snapshot: SessionSnapshot;
	summary: SessionSummary;
	workspace: Workspace | undefined;
	host: PanelHost;
	onGoal: (mode: "set" | "edit") => void;
	onClose: () => void;
}) {
	const t = useT();
	const [loopOpen, setLoopOpen] = useState(false);
	const canGoal = useGoalCommand(sessionId, host.report);
	const loops = snapshot.loops;
	// Dialogs opened from the card are its children in React, not on the page: their Esc is theirs.
	const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
		if (event.key !== "Escape" || !event.currentTarget.contains(event.target as Node)) return;
		event.stopPropagation();
		onClose();
	};
	return (
		<>
			<aside ref={ref} className="ov" aria-label={t("overview.label")} tabIndex={-1} onKeyDown={onKeyDown}>
				<Progress items={snapshot.items} />
				<GoalSection snapshot={snapshot} canGoal={canGoal} onGoal={onGoal} />
				<Outputs
					sessionId={sessionId}
					items={snapshot.items}
					remote={workspace?.remote != null}
					report={host.report}
				/>
				<Sources sessionId={sessionId} sources={snapshot.sources} host={host} />
				<Background
					sessionId={sessionId}
					snapshot={snapshot}
					host={host}
					onNewLoop={loops.kind === "on" ? () => setLoopOpen(true) : null}
				/>
				<Environment
					sessionId={sessionId}
					snapshot={snapshot}
					summary={summary}
					workspace={workspace}
					host={host}
				/>
				<Context sessionId={sessionId} usage={snapshot.usage} report={host.report} />
			</aside>
			{loopOpen && loops.kind === "on" && (
				<LoopDialog sessionId={sessionId} loops={loops} onClose={() => setLoopOpen(false)} report={host.report} />
			)}
		</>
	);
}

const STORAGE_KEY = "diffra.overview";

/** Whether the card is open, and a way to change it; a change is saved for the windows opened later. */
export function useOverviewOpen(): [boolean, (open: boolean) => void] {
	const [open, setOpen] = useState(() => {
		try {
			return localStorage.getItem(STORAGE_KEY) === "open";
		} catch {
			return false;
		}
	});
	const change = (next: boolean) => {
		setOpen(next);
		try {
			localStorage.setItem(STORAGE_KEY, next ? "open" : "closed");
		} catch {
			// Storage is full or off: the window keeps the change until it closes.
		}
	};
	return [open, change];
}

function Section({
	title,
	side,
	add,
	children,
}: {
	title: string;
	/** What the title's row says at its end, such as how full the context is. */
	side?: ReactNode;
	/** The section's ＋: what it does, as its name. */
	add?: { label: string; onClick: () => void } | null;
	children: ReactNode;
}) {
	return (
		<section className="ov-s" aria-label={title}>
			<div className="ov-h">
				<h3 className="ov-t grow">{title}</h3>
				{side}
				{add && (
					<button type="button" className="ov-btn" aria-label={add.label} title={add.label} onClick={add.onClick}>
						<Plus size={16} strokeWidth={1.7} aria-hidden="true" />
					</button>
				)}
			</div>
			{children}
		</section>
	);
}

/**
 * A row: an icon, a label, and faint detail at its end. With `onClick` it is a button that opens what it names;
 * `children` are its own buttons after it, such as Stop.
 */
function Row({
	icon: Icon,
	tone = "muted",
	mark,
	label,
	title,
	name,
	detail,
	mono = false,
	onClick,
	children,
}: {
	icon: LucideIcon;
	tone?: string;
	/** What the icon says, where it says something the label does not, such as a task's state. */
	mark?: string;
	label: string;
	title?: string;
	/** The button's accessible name, where the label alone does not say what it opens. */
	name?: string;
	detail?: ReactNode;
	mono?: boolean;
	onClick?: () => void;
	children?: ReactNode;
}) {
	const content = (
		<>
			<Icon
				className={`ov-i ${tone}`}
				size={16}
				strokeWidth={1.7}
				role={mark ? "img" : undefined}
				aria-label={mark}
				aria-hidden={mark ? undefined : "true"}
			/>
			<span className={mono ? "grow ell mono sm" : "grow ell"} title={title ?? label}>
				{label}
			</span>
			{detail && <span className="ov-d">{detail}</span>}
		</>
	);
	return (
		<div className="ov-row">
			{onClick ? (
				<button type="button" className="ov-main" aria-label={name} onClick={onClick}>
					{content}
				</button>
			) : (
				<div className="ov-main">{content}</div>
			)}
			{children}
		</div>
	);
}

function Empty({ text }: { text: string }) {
	return <p className="ov-empty">{text}</p>;
}

function SeeAll({ onClick }: { onClick: () => void }) {
	const t = useT();
	return (
		<div className="ov-row">
			<button type="button" className="ov-main ov-more" onClick={onClick}>
				<Ellipsis className="ov-i" size={16} strokeWidth={1.7} aria-hidden="true" />
				<span className="grow">{t("overview.seeAll")}</span>
			</button>
		</div>
	);
}

// The row that folds a list See all opened back to its first rows.
function ShowLess({ onClick }: { onClick: () => void }) {
	const t = useT();
	return (
		<div className="ov-row">
			<button type="button" className="ov-main ov-more" onClick={onClick}>
				<ChevronUp className="ov-i" size={16} strokeWidth={1.7} aria-hidden="true" />
				<span className="grow">{t("overview.showLess")}</span>
			</button>
		</div>
	);
}

// The first rows of a list, and the rest once See all showed them in place (for lists no pane holds); once shown,
// Show less folds them again.
function useShown<Item>(all: Item[]): {
	shown: Item[];
	more: boolean;
	less: boolean;
	showAll: () => void;
	showLess: () => void;
} {
	const [whole, setWhole] = useState(false);
	return {
		shown: whole ? all : all.slice(0, SHOWN_ROWS),
		more: !whole && all.length > SHOWN_ROWS,
		less: whole && all.length > SHOWN_ROWS,
		showAll: () => setWhole(true),
		showLess: () => setWhole(false),
	};
}

// The agent's task list when it wrote one since the latest plan, else that plan's steps, all still to do: a plan
// says nothing about which of its steps are done.
function Progress({ items }: { items: TranscriptItem[] }) {
	const t = useT();
	const plan = items.findLast((item) => item.kind === "plan");
	const listed = items.findLast((item): item is ToolItem => item.kind === "tool" && item.step.kind === "tasks");
	const fromList = listed !== undefined && (plan === undefined || items.indexOf(listed) > items.indexOf(plan));
	const tasks: Task[] =
		fromList && listed.step.kind === "tasks"
			? listed.step.tasks
			: plan
				? outline(plan.plan).steps.map((text) => ({ text, status: "pending" }))
				: [];
	const { shown, more, less, showAll, showLess } = useShown(tasks);
	if (tasks.length === 0) return null;
	return (
		<Section title={t("overview.progress")}>
			{shown.map((task, index) => {
				const look = TASK_MARKS[task.status];
				return (
					// Tasks are lines of a list; their place in it is their identity.
					// biome-ignore lint/suspicious/noArrayIndexKey: see above
					<Row key={index} icon={look.icon} tone={look.tone} mark={t(look.name)} label={task.text} />
				);
			})}
			{more && <SeeAll onClick={showAll} />}
			{less && <ShowLess onClick={showLess} />}
		</Section>
	);
}

// The goal as far as the app knows it: its objective when this app run set it, else the goals extension's status
// line. The row opens the goal; ＋ sets one, where the session has the goals extension.
function GoalSection({
	snapshot,
	canGoal,
	onGoal,
}: {
	snapshot: SessionSnapshot;
	canGoal: boolean;
	onGoal: (mode: "set" | "edit") => void;
}) {
	const t = useT();
	const known = snapshot.goal.kind === "goal" ? snapshot.goal : null;
	const line = snapshot.statuses.find((status) => status.key === GOAL_STATUS);
	if (!known && !line && !canGoal) return null;
	const look = known && GOAL_LOOKS[known.status];
	const state = known && look ? [t(look.name), known.meters].filter(Boolean).join(" · ") : null;
	return (
		<Section
			title={t("overview.goal")}
			add={canGoal ? { label: t("goal.setTitle"), onClick: () => onGoal("set") } : null}
		>
			{known || line ? (
				<Row
					icon={Goal}
					tone={look?.tone ?? "accent"}
					label={known?.objective ?? line?.text ?? state ?? ""}
					name={t("overview.openGoal")}
					onClick={() => onGoal(known?.status === "complete" ? "set" : "edit")}
				/>
			) : (
				<Empty text={t("overview.noGoal")} />
			)}
			{known?.objective && <p className="ov-note under">{state}</p>}
		</Section>
	);
}

interface ChangedFile {
	path: string;
	added: number;
	removed: number;
	/** The latest turn that changed it, which opens it when it is a document the session made. */
	turnId: string;
	document: boolean;
}

// The files the session's turns changed and did not undo, the latest first, with the lines all those turns added
// and removed. A remote session records no turns (its files are on its machine, where the SDK keeps no snapshots):
// its Outputs are the files its edit and write calls changed.
function changedFiles(items: TranscriptItem[], remote: boolean): ChangedFile[] {
	if (remote) return calledFiles(items);
	const files = new Map<string, ChangedFile>();
	for (let index = items.length - 1; index >= 0; index -= 1) {
		const item = items[index];
		if (item?.kind !== "turn_files" || item.undone) continue;
		for (const file of item.files) {
			const known = files.get(file.path);
			if (known) {
				known.added += file.additions;
				known.removed += file.deletions;
				known.document ||= isOutput(file);
			} else {
				files.set(file.path, {
					path: file.path,
					added: file.additions,
					removed: file.deletions,
					turnId: item.turnId,
					document: isOutput(file),
				});
			}
		}
	}
	return [...files.values()];
}

// The files a session's edit and write calls changed, the latest first, with what the edits added and removed.
function calledFiles(items: TranscriptItem[]): ChangedFile[] {
	const files = new Map<string, ChangedFile>();
	for (let index = items.length - 1; index >= 0; index -= 1) {
		const item = items[index];
		if (item?.kind !== "tool" || item.status !== "done") continue;
		const step = item.step;
		if (step.kind !== "edit" && step.kind !== "write") continue;
		const known = files.get(step.path) ?? {
			path: step.path,
			added: 0,
			removed: 0,
			turnId: "",
			document: false,
		};
		if (step.kind === "edit" && step.change) {
			known.added += step.change.added;
			known.removed += step.change.removed;
		}
		files.set(step.path, known);
	}
	return [...files.values()];
}

function Outputs({
	sessionId,
	items,
	remote,
	report,
}: {
	sessionId: string;
	items: TranscriptItem[];
	remote: boolean;
	report: (error: unknown) => void;
}) {
	const t = useT();
	const files = changedFiles(items, remote);
	const { shown, more, less, showAll, showLess } = useShown(files);
	return (
		<Section title={t("overview.outputs")}>
			{files.length === 0 && <Empty text={t("overview.noOutputs")} />}
			{shown.map((file) => (
				<Row
					key={file.path}
					icon={FileText}
					label={file.path}
					name={t("overview.openDiff", { path: file.path })}
					detail={
						<>
							<span className="ok">+{file.added}</span> <span className="err">−{file.removed}</span>
						</>
					}
					onClick={() =>
						request("files.openComparison", {
							sessionId,
							path: file.path,
							source: file.turnId
								? { kind: "turn", turnId: file.turnId }
								: { kind: "git", scope: { kind: "uncommitted" } },
							fromFolder: !file.turnId,
						}).catch(report)
					}
				>
					{file.document && (
						<button
							type="button"
							className="ov-btn"
							aria-label={t("overview.openFile", { path: file.path })}
							title={t("common.open")}
							onClick={() => openOutput(sessionId, file.turnId, file.path).catch(report)}
						>
							<SquareArrowOutUpRight size={14} strokeWidth={1.7} aria-hidden="true" />
						</button>
					)}
				</Row>
			))}
			{more && <SeeAll onClick={showAll} />}
			{less && <ShowLess onClick={showLess} />}
		</Section>
	);
}

function sourceKey(source: Source): string {
	switch (source.kind) {
		case "file":
			return `file:${source.path}`;
		case "page":
			return `page:${source.address}`;
		case "mcp":
			return `mcp:${source.server}`;
		case "skill":
			return `skill:${source.name}`;
	}
}

// What the agent read, newest first: a file in the session's folder opens in the Files pane, a page in a new tab of
// the Browser pane; ＋ starts an `@` mention in the message box. No pane lists them all, so See all does, in place.
function Sources({ sessionId, sources, host }: { sessionId: string; sources: Source[]; host: PanelHost }) {
	const t = useT();
	const { shown, more, less, showAll, showLess } = useShown(sources);
	const openPage = (address: string) => {
		request("browser.newTab", { sessionId })
			.then(({ tabId }) => request("browser.navigate", { sessionId, tabId, address }))
			.then(() => request("panel.open", { sessionId, pane: "browser" }))
			.catch(host.report);
	};
	const row = (source: Source) => {
		switch (source.kind) {
			case "file":
				return (
					<Row
						icon={File}
						label={source.path}
						name={t("overview.openFile", { path: source.path })}
						onClick={
							insideFolder(source.path)
								? () => {
										request("files.open", { sessionId, path: source.path, lines: null }).catch(host.report);
									}
								: undefined
						}
					/>
				);
			case "page":
				return (
					<Row
						icon={Globe}
						label={source.address}
						name={t("overview.openPage", { address: source.address })}
						onClick={() => openPage(source.address)}
					/>
				);
			case "mcp":
				return <Row icon={Plug} label={t("overview.sourceMcp", { name: source.server })} />;
			case "skill":
				return <Row icon={Sparkles} label={t("overview.sourceSkill", { name: source.name })} />;
		}
	};
	return (
		<Section title={t("overview.sources")} add={{ label: t("overview.mention"), onClick: () => host.mention("@") }}>
			{sources.length === 0 && <Empty text={t("overview.noSources")} />}
			{shown.map((source) => (
				<div key={sourceKey(source)}>{row(source)}</div>
			))}
			{more && <SeeAll onClick={showAll} />}
			{less && <ShowLess onClick={showLess} />}
		</Section>
	);
}

function StopButton({ label, onClick }: { label: string; onClick: () => void }) {
	return (
		<button type="button" className="ov-btn" aria-label={label} title={label} onClick={onClick}>
			<Square size={12} strokeWidth={2} aria-hidden="true" />
		</button>
	);
}

function commandKey(row: CommandRow): string {
	return row.kind === "background" ? `command:${row.command.id}` : `step:${row.item.id}`;
}

function commandRunning(row: CommandRow): boolean {
	return (row.kind === "background" ? row.command.status : row.item.status) === "running";
}

function commandStarted(row: CommandRow): number {
	return row.kind === "background" ? row.command.startedAt : row.item.startedAt;
}

// Ordinary shell commands keep their results here; clicking opens a read-only Terminal tab on demand.
// Other activities show only while active. Loops schedule future prompts, not shell processes.
function Background({
	sessionId,
	snapshot,
	host,
	onNewLoop,
}: {
	sessionId: string;
	snapshot: SessionSnapshot;
	host: PanelHost;
	onNewLoop: (() => void) | null;
}) {
	const t = useT();
	const commands: CommandRow[] = snapshot.commands.map((command) => ({ kind: "background", command }));
	for (const item of snapshot.items) {
		if (item.kind !== "tool" || item.step.kind !== "command" || !item.step.command.trim()) continue;
		// A successful background launch already has its own lifecycle row; the call only starts it.
		if (item.step.background && item.status !== "failed") continue;
		commands.push({ kind: "step", item, text: item.step.command });
	}
	commands.sort(
		(a, b) => Number(commandRunning(b)) - Number(commandRunning(a)) || commandStarted(b) - commandStarted(a),
	);
	const servers = snapshot.browser.servers.filter(
		(server) => server.status.kind === "running" || server.status.kind === "starting",
	);
	const agents = snapshot.items.filter(
		(item): item is Extract<TranscriptItem, { kind: "agent" }> =>
			item.kind === "agent" && (item.status === "running" || item.status === "background"),
	);
	const tabs = snapshot.browser.tabs.filter((tab) => tab.url !== null && tab.control.kind !== "user");
	const now = useNow(commands.some(commandRunning) || agents.length > 0);
	const loops = snapshot.loops;
	const openAgent = host.openAgent;
	const commandRows = commands.map((row) => {
		const bg = row.kind === "background" ? row.command : null;
		const command = row.kind === "background" ? row.command.command : row.text;
		const line = command.trim().split("\n")[0] ?? "";
		const running = commandRunning(row);
		const status = running
			? "running"
			: row.kind === "step"
				? row.item.status === "done"
					? "done"
					: "failed"
				: row.command.status === "stopped"
					? "stopped"
					: row.command.status === "exited" && row.command.exitCode === 0
						? "done"
						: "failed";
		const look = COMMAND_MARKS[status];
		const key = commandKey(row);
		return {
			running,
			element: (
				<Row
					key={key}
					icon={look.icon}
					tone={look.tone}
					label={`$ ${line}`}
					title={command}
					name={t("overview.outputOf", { command: line })}
					detail={
						<span className={look.tone}>
							{t(look.name)}
							{running ? ` · ${duration(now - commandStarted(row), t)}` : ""}
						</span>
					}
					mono
					onClick={() => {
						const source =
							row.kind === "background"
								? { kind: "background" as const, id: row.command.id }
								: { kind: "step" as const, id: row.item.id };
						request("terminal.showCommand", { sessionId, source }).catch(host.report);
					}}
				>
					{bg && running && (
						<StopButton
							label={t("overview.stopCommand", { command: line })}
							onClick={() => {
								request("session.stopCommand", { sessionId, commandId: bg.id }).catch(host.report);
							}}
						/>
					)}
				</Row>
			),
		};
	});
	const rows = [
		...commandRows.filter(({ running }) => running).map(({ element }) => element),
		...servers.map((server) => (
			<Row
				key={`server:${server.name}`}
				icon={Server}
				label={server.name}
				title={server.command}
				name={t("overview.outputOf", { command: server.name })}
				detail={`:${server.port}`}
				onClick={() => {
					request("browser.serverOutput", { sessionId, name: server.name }).catch(host.report);
				}}
			>
				<StopButton
					label={t("overview.stopCommand", { command: server.name })}
					onClick={() => {
						request("browser.stopServer", { sessionId, name: server.name }).catch(host.report);
					}}
				/>
			</Row>
		)),
		...agents.map((agent) => {
			const name = `${agent.agentType} · ${agent.description}`;
			return (
				<Row
					key={`agent:${agent.id}`}
					icon={Bot}
					label={name}
					name={t("overview.openAgent", { name })}
					detail={duration(now - agent.startedAt, t)}
					onClick={openAgent ? () => openAgent(agent.id) : undefined}
				>
					{agent.status === "background" && (
						<StopButton
							label={t("overview.stopAgent", { name })}
							onClick={() => {
								request("session.stopAgent", { sessionId, agentId: agent.id }).catch(host.report);
							}}
						/>
					)}
				</Row>
			);
		}),
		...tabs.map((tab) => (
			<Row
				key={`tab:${tab.id}`}
				icon={Globe}
				label={tabLabel(tab, t)}
				detail={t(tab.control.kind === "diffra" ? "overview.browserDiffra" : "overview.browserTakenOver")}
				onClick={() => {
					request("browser.select", { sessionId, tabId: tab.id })
						.then(() => request("panel.open", { sessionId, pane: "browser" }))
						.catch(host.report);
				}}
			/>
		)),
		...commandRows.filter(({ running }) => !running).map(({ element }) => element),
	];
	const { shown, more, less, showAll, showLess } = useShown(rows);
	const loopCommand = (command: "list" | "clear") => {
		request("session.loopCommand", { sessionId, command }).catch(host.report);
	};
	return (
		<Section title={t("overview.background")} add={onNewLoop && { label: t("overview.newLoop"), onClick: onNewLoop }}>
			{shown}
			{more && <SeeAll onClick={showAll} />}
			{less && <ShowLess onClick={showLess} />}
			{loops.kind === "off" ? (
				<p className="ov-note">{t(loops.reason === "setting" ? "loop.offSetting" : "loop.offExtension")}</p>
			) : (
				<>
					{loops.scheduled && (
						<>
							<Row icon={Repeat} tone="accent" label={t("overview.loopsScheduled")} />
							<p className="ov-note">{t("loop.notice")}</p>
						</>
					)}
					<div className="ov-acts">
						<span className="grow" title={t("overview.loopsHelp")}>
							{t("overview.loops")}
							{!loops.scheduled && ` · ${t("overview.noLoops")}`}
						</span>
						<button type="button" className="link" onClick={() => loopCommand("list")}>
							{t("overview.listLoops")}
						</button>
						<button type="button" className="link" onClick={() => loopCommand("clear")}>
							{t("overview.clearLoops")}
						</button>
					</div>
				</>
			)}
		</Section>
	);
}

// Where the session runs: its folder (the workspace's own, or a worktree of it), the branch with Commit or push… and
// the branch's pull request, the approval mode, and the statuses and widgets extensions show, as plain text.
function Environment({
	sessionId,
	snapshot,
	summary,
	workspace,
	host,
}: {
	sessionId: string;
	snapshot: SessionSnapshot;
	summary: SessionSummary;
	workspace: Workspace | undefined;
	host: PanelHost;
}) {
	const t = useT();
	const branch = useBranch(sessionId, snapshot.running);
	const local = !workspace || summary.cwd === workspace.folder;
	const servers = useServers();
	const remote = workspace?.remote ?? null;
	const machine = remote && remoteMachine(servers, remote);
	const { mode, prePlanMode } = snapshot.approval;
	const tier = mode === "plan" ? (prePlanMode ?? "default") : mode;
	const statuses = snapshot.statuses.filter((status) => !SHOWN_ELSEWHERE.has(status.key));
	const widgets = snapshot.widgets.filter((widget) => !SHOWN_ELSEWHERE.has(widget.key));
	return (
		<Section title={t("overview.environment")}>
			<Row
				icon={Folder}
				label={summary.cwd.split(/[\\/]/).at(-1) ?? summary.cwd}
				title={remote ? remote.path : summary.cwd}
				detail={t(remote ? "overview.remote" : local ? "overview.local" : "overview.worktree")}
			/>
			{remote && (
				<Row
					icon={Server}
					label={machine?.name ?? t("sidebar.serverGone")}
					title={remoteLabel(remote, machine)}
					detail={machine && <StateDot state={machine.state} />}
				/>
			)}
			{branch && <Row icon={GitBranch} label={branch} />}
			<Row
				icon={TIER_ICONS[tierOf(tier)]}
				tone={tier === "yolo" ? "warn" : "muted"}
				label={t(MODE_KEYS[tier]) + (tier === "auto-edit" ? ` · ${t("mode.editsAllowed")}` : "")}
				detail={mode === "plan" ? t("mode.plan") : null}
			/>
			{branch && (
				<>
					<button
						type="button"
						className="btn sm ov-cta"
						onClick={() => openChanges(sessionId, { commit: true }).catch(host.report)}
					>
						{t("overview.commitOrPush")}
					</button>
					{/* Pull requests go through gh on this machine; a remote session's branch has none here (v2). */}
					{!remote && <PullRequestCard sessionId={sessionId} running={snapshot.running} host={host} />}
				</>
			)}
			{(statuses.length > 0 || widgets.length > 0) && (
				// biome-ignore lint/a11y/useSemanticElements: a group inside a section, not a form's fieldset
				<div className="ov-group" role="group" aria-label={t("overview.extensions")}>
					<span className="ov-sub">{t("overview.extensions")}</span>
					{statuses.map((status) => (
						<Row key={status.key} icon={Plug} label={status.text} title={status.key} />
					))}
					{widgets.map((widget) => (
						<div key={widget.key} className="mon-widget" title={widget.key}>
							{widget.lines.join("\n")}
						</div>
					))}
				</div>
			)}
		</Section>
	);
}

function Context({
	sessionId,
	usage,
	report,
}: {
	sessionId: string;
	usage: SessionSnapshot["usage"];
	report: (error: unknown) => void;
}) {
	const t = useT();
	const now = useNow(usage?.cacheWarming.state.kind === "scheduled");
	if (!usage) {
		return (
			<Section title={t("overview.context")}>
				<Empty text={t("overview.noUsage")} />
			</Section>
		);
	}
	const percent =
		usage.contextTokens !== null && usage.contextWindow > 0
			? Math.min(100, Math.round((usage.contextTokens / usage.contextWindow) * 100))
			: null;
	const cost = `$${usage.cost.toFixed(2)}`;
	return (
		<Section
			title={t("overview.context")}
			side={
				usage.contextWindow > 0 && (
					<span className="ov-line">
						{/* React types custom properties only through an assertion. */}
						<span className="ring" style={{ "--p": percent ?? 0 } as CSSProperties} aria-hidden="true" />
						{t(percent === null ? "overview.contextUnknown" : "overview.contextUse", {
							percent: String(percent),
							window: contextText(usage.contextWindow),
						})}
					</span>
				)
			}
		>
			<div className="ov-line muted">
				<span className="grow">{t(usage.cacheHits === null ? "overview.cost" : "overview.costHits")}</span>
				<span>{usage.cacheHits === null ? cost : `${cost} · ${Math.round(usage.cacheHits)}%`}</span>
			</div>
			<div className="ov-line muted">{cacheWarmingText(usage.cacheWarming, now, t)}</div>
			<div className="ov-line muted">
				<span className="grow">
					{usage.compactAt === null
						? t("overview.autoCompactOff")
						: t("overview.autoCompactAt", { tokens: contextText(usage.compactAt) })}
				</span>
				<button
					type="button"
					className="btn ghost sm"
					onClick={() => request("session.compact", { sessionId, instructions: null }).catch(report)}
				>
					{t("overview.compactNow")}
				</button>
			</div>
		</Section>
	);
}

// Whether the session has the goals extension's `/goal`, which the goal dialog runs.
function useGoalCommand(sessionId: string, report: (error: unknown) => void): boolean {
	const [found, setFound] = useState(false);
	useEffect(() => {
		let current = true;
		request("session.commands", { sessionId })
			.then((commands) => {
				if (current)
					setFound(commands.some((command) => command.source === "extension" && command.name === "goal"));
			})
			// A card that left, as for a session the runtime replaced, has nothing to report.
			.catch((error: unknown) => {
				if (current) report(error);
			});
		return () => {
			current = false;
		};
	}, [sessionId, report]);
	return found;
}

// The session folder's branch, read again when a run ends.
function useBranch(sessionId: string, running: boolean): string | null {
	const [branch, setBranch] = useState<string | null>(null);
	useEffect(() => {
		if (running) return;
		let current = true;
		request("session.branch", { sessionId })
			.then((found) => {
				if (current) setBranch(found);
			})
			.catch((error: unknown) => console.error("Reading the branch failed", error));
		return () => {
			current = false;
		};
	}, [sessionId, running]);
	return branch;
}
