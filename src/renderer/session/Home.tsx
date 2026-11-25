// The new-session page: describe a task to start a session. The box's bar picks the approval mode, the workspace
// (a project here or on a server, or no folder: the default workspace; or a folder opened on a server now), the
// branch or where else the session runs (a new or existing worktree, a pull request's branch), and the model.
import { Check, ChevronDown, FolderGit2, GitBranch, GitPullRequest, Plus, Server } from "lucide-react";
import { type MouseEvent, useEffect, useMemo, useRef, useState } from "react";
import type { ApprovalMode, StartApproval } from "../../shared/decisions.ts";
import type { RunLocation, Workspace, WorkspaceGit } from "../../shared/ipc.ts";
import { type ModelSummary, modelKey } from "../../shared/models.ts";
import { useActions } from "../actions.tsx";
import { useT } from "../i18n.tsx";
import { same } from "../models/ModelTable.tsx";
import { modelControlText } from "../models/model-text.ts";
import { request } from "../request.ts";
import { remoteMachine, workspaceFolder } from "../servers/remote.ts";
import { WorkspaceIcon } from "../sidebar/WorkspaceIcon.tsx";
import { useModels, useServers } from "../streams.ts";
import { Popover, type PopoverAnchor } from "../ui/Popover.tsx";
import type { ApprovalControls } from "./ApprovalControl.tsx";
import type { Outgoing } from "./attachments.ts";
import type { CompletionSource } from "./Completion.tsx";
import { Composer } from "./Composer.tsx";
import type { CommandOption } from "./commands.ts";
import { leaveDraft } from "./drafts.ts";

type Picker = { kind: "workspace"; anchor: PopoverAnchor } | { kind: "location"; anchor: PopoverAnchor } | null;

export function Home({
	workspaces,
	workspaceId,
	onWorkspace,
}: {
	workspaces: Workspace[];
	/** The workspace to start in; when null the project added last, or without projects the default workspace. */
	workspaceId: string | null;
	/** Hears the workspace the page starts in, as it changes: the Extensions view opened from here is about its folder. */
	onWorkspace: (workspaceId: string) => void;
}) {
	const t = useT();
	const actions = useActions();
	const [chosenId, setChosenId] = useState(workspaceId);
	const [location, setLocation] = useState<RunLocation>({ kind: "local" });
	const [git, setGit] = useState<WorkspaceGit | null>(null);
	const [picker, setPicker] = useState<Picker>(null);
	const [starting, setStarting] = useState(false);
	const [error, setError] = useState<string | null>(null);
	// The model picked for this session; until then it starts with the default model.
	const [model, setModel] = useState<ModelSummary | null>(null);
	// The approval picked for this session; until a tier is picked it starts in the default mode.
	const [approval, setApproval] = useState<StartApproval>({ tier: null, plan: false });
	// The mode sessions start in here and whether the folder is trusted; null until read.
	const [standing, setStanding] = useState<{ mode: ApprovalMode; trusted: boolean } | null>(null);
	const catalog = useModels();
	// What is typed while the session starts goes with it into the session's box.
	const typed = useRef("");
	const workspace =
		workspaces.find(({ id }) => id === chosenId) ??
		workspaces.find(({ isDefault }) => !isDefault) ??
		workspaces.find(({ isDefault }) => isDefault);
	const shownId = workspace?.id;
	useEffect(() => {
		if (shownId) onWorkspace(shownId);
	}, [shownId, onWorkspace]);
	// The workspace list is re-sent on every session change; git is read again only for another workspace.
	const gitWorkspaceId = workspace && !workspace.missing ? workspace.id : null;
	const gitFolder = workspace?.folder ?? null;
	// Before the session exists, `/` lists what a session in the workspace will have that can be read without one
	// (recommended built-in commands, templates, skills), and `@` completes from the workspace folder.
	const completion = useMemo<CompletionSource | null>(
		() =>
			gitWorkspaceId === null
				? null
				: {
						commands: async () =>
							(await request("workspace.commands", { workspaceId: gitWorkspaceId })).map(
								(command): CommandOption => ({ kind: "session", command }),
							),
						files: (query) =>
							request("files.complete", { scope: { kind: "workspace", workspaceId: gitWorkspaceId }, query }),
					},
		[gitWorkspaceId],
	);

	useEffect(() => {
		setGit(null);
		setLocation({ kind: "local" });
		setStanding(null);
		setApproval({ tier: null, plan: false });
		if (!gitWorkspaceId) return;
		let current = true;
		request("settings.permissions", { folder: gitFolder })
			.then(({ approvalMode, project }) => {
				if (!current) return;
				// A trusted project's own mode goes first, as the session's settings load it; elsewhere Full access
				// starts as Ask, as main starts it.
				const trusted = project?.trusted ?? false;
				const mode = (trusted ? project?.approvalMode : null) ?? approvalMode;
				setStanding({ mode: mode === "yolo" && !trusted ? "default" : mode, trusted });
			})
			.catch((error: unknown) => console.error("Reading the approval mode failed", error));
		request("workspace.git", { workspaceId: gitWorkspaceId })
			.then((found) => {
				if (current) setGit(found);
			})
			.catch(() => {
				if (current) setGit({ branch: null, branches: [], worktrees: [] });
			});
		return () => {
			current = false;
		};
	}, [gitWorkspaceId, gitFolder]);

	// Until main has sent the workspaces; the default one is always among them.
	if (!workspace) return null;

	const start = async (message: Outgoing) => {
		setStarting(true);
		setError(null);
		try {
			const sessionId = await actions.startSession(
				workspace,
				location,
				model && { provider: model.provider, id: model.id },
				approval,
				message,
			);
			leaveDraft(sessionId, typed.current);
			actions.navigate({ kind: "session", sessionId });
		} catch (failure) {
			setError(failure instanceof Error ? failure.message : String(failure));
			setStarting(false);
		}
	};
	const open = (kind: "workspace" | "location") => (event: MouseEvent<HTMLButtonElement>) =>
		setPicker({ kind, anchor: { kind: "below", rect: event.currentTarget.getBoundingClientRect() } });

	// The model the session starts with, when known: the picked one, else the default model if it is available.
	const defaults = catalog?.defaults;
	const shown = model ?? catalog?.models.find((entry) => same(entry, defaults?.model ?? null)) ?? null;
	const modelText = shown ? shown.id : t(catalog?.models.length === 0 ? "home.noModel" : "home.defaultModel");
	const thinking = shown && defaults ? (defaults.modelThinking[modelKey(shown)] ?? defaults.thinking) : null;
	const openModels = (anchor: PopoverAnchor) =>
		actions.modelMenu(anchor, { kind: "new", current: model, pick: setModel });

	// The control as a session has it: a tier replaces the default mode, and plan mode goes on top of either.
	const tier = approval.tier ?? standing?.mode ?? null;
	const controls: ApprovalControls | null = tier &&
		standing && {
			state: {
				mode: approval.plan ? "plan" : tier,
				prePlanMode: approval.plan ? tier : null,
				trusted: standing.trusted,
			},
			setMode: (mode) => setApproval(mode === "plan" ? { ...approval, plan: true } : { tier: mode, plan: false }),
			leavePlan: () => setApproval({ ...approval, plan: false }),
		};
	const LocationIcon = LOCATION_ICONS[location.kind];
	return (
		<div className="home home-start">
			<h1 className="home-title">{t("home.title")}</h1>
			{workspace.missing && (
				<p className="note warn">{t("home.folderMissing", { folder: workspaceFolder(workspace) })}</p>
			)}
			<div className="start">
				<Composer
					disabled={workspace.missing}
					starting={starting}
					queue={null}
					model={{
						text: shown ? modelControlText(shown, thinking, t) : modelText,
						open: openModels,
						id: shown?.id ?? null,
						image: shown?.image ?? true,
					}}
					approval={controls}
					where={
						<>
							<button
								type="button"
								className="tray-btn"
								aria-haspopup="dialog"
								aria-label={t("home.workspaceButton", { name: workspace.name })}
								onClick={open("workspace")}
							>
								<WorkspaceIcon workspace={workspace} />
								{workspace.name}
								<ChevronDown size={14} strokeWidth={1.8} aria-hidden="true" />
							</button>
							{git?.branch && (
								<button
									type="button"
									className="tray-btn"
									aria-haspopup="dialog"
									aria-label={t("home.locationButton", { location: locationLabel(location, git.branch, t) })}
									onClick={open("location")}
								>
									<LocationIcon size={15} strokeWidth={1.7} aria-hidden="true" />
									{locationLabel(location, git.branch, t)}
									<ChevronDown size={14} strokeWidth={1.8} aria-hidden="true" />
								</button>
							)}
						</>
					}
					dock={null}
					status={null}
					replaced={false}
					run={null}
					completion={completion}
					placeholder={t("composer.placeholderNew")}
					draft=""
					onTyped={(text) => {
						typed.current = text;
					}}
					onSend={(message) => void start(message)}
				/>
			</div>
			{error && <p className="home-error">{error}</p>}
			{picker?.kind === "workspace" && (
				<WorkspacePicker
					anchor={picker.anchor}
					workspaces={workspaces}
					current={workspace.id}
					onPick={(id) => {
						setChosenId(id);
						setPicker(null);
					}}
					onNew={() => {
						setPicker(null);
						actions.newWorkspace();
					}}
					onRemote={() => {
						setPicker(null);
						actions.openRemoteFolder(null);
					}}
					onClose={() => setPicker(null)}
				/>
			)}
			{picker?.kind === "location" && git && (
				<LocationPicker
					anchor={picker.anchor}
					git={git}
					location={location}
					onPick={(picked) => {
						setLocation(picked);
						setPicker(null);
					}}
					onBranch={(change) => {
						setPicker(null);
						setError(null);
						const changed =
							change.kind === "switch"
								? request("workspace.switchBranch", { workspaceId: workspace.id, branch: change.branch })
								: request("workspace.createBranch", { workspaceId: workspace.id, name: change.name });
						// The session runs in the folder itself, now on that branch; git's refusal shows under the box.
						changed
							.then((found) => {
								setGit(found);
								setLocation({ kind: "local" });
							})
							.catch((failure: unknown) =>
								setError(failure instanceof Error ? failure.message : String(failure)),
							);
					}}
					onClose={() => setPicker(null)}
				/>
			)}
		</div>
	);
}

function WorkspacePicker({
	anchor,
	workspaces,
	current,
	onPick,
	onNew,
	onRemote,
	onClose,
}: {
	anchor: PopoverAnchor;
	workspaces: Workspace[];
	current: string;
	onPick: (id: string) => void;
	onNew: () => void;
	onRemote: () => void;
	onClose: () => void;
}) {
	const t = useT();
	const servers = useServers();
	const [filter, setFilter] = useState("");
	// Read when the picker opens: trust can change in the CLI or in Settings between two openings.
	const [untrusted, setUntrusted] = useState<ReadonlySet<string>>(new Set());
	useEffect(() => {
		request("workspace.untrusted", {})
			.then((ids) => setUntrusted(new Set(ids)))
			.catch((error: unknown) => console.error("Reading the workspaces' trust failed", error));
	}, []);
	const label = (workspace: Workspace) => (workspace.isDefault ? t("home.noFolder") : workspace.name);
	// No folder first, then the projects.
	const shown = [
		...workspaces.filter(({ isDefault }) => isDefault),
		...workspaces.filter(({ isDefault }) => !isDefault),
	].filter((workspace) =>
		`${label(workspace)} ${workspaceFolder(workspace)}`.toLowerCase().includes(filter.trim().toLowerCase()),
	);
	return (
		<Popover anchor={anchor} label={t("home.pickWorkspace")} minWidth={340} onClose={onClose}>
			<div className="pop-head">
				<input
					className="input"
					// biome-ignore lint/a11y/noAutofocus: the picker opens to type into its filter
					autoFocus
					aria-label={t("home.searchWorkspaces")}
					placeholder={t("home.searchWorkspaces")}
					value={filter}
					onChange={(event) => setFilter(event.target.value)}
				/>
			</div>
			{shown.map((workspace) => (
				<button
					type="button"
					key={workspace.id}
					className={workspace.id === current ? "pop-i on" : "pop-i"}
					onClick={() => onPick(workspace.id)}
				>
					<WorkspaceIcon workspace={workspace} />
					<span className="grow ell">
						<span className="b">{label(workspace)}</span>{" "}
						<span className="mono xs muted">{workspaceFolder(workspace)}</span>
					</span>
					{workspace.remote && (
						<span className="badge">
							<Server size={11} strokeWidth={2} aria-hidden="true" />{" "}
							{remoteMachine(servers, workspace.remote)?.name ?? t("sidebar.serverGone")}
						</span>
					)}
					{workspace.missing && <span className="badge b-warn">{t("sidebar.folderMissing")}</span>}
					{untrusted.has(workspace.id) && <span className="badge b-warn">{t("home.untrusted")}</span>}
					{workspace.id === current && <span className="accent">✓</span>}
				</button>
			))}
			<div className="pop-sep" />
			<button type="button" className="pop-i" onClick={onNew}>
				{t("home.newWorkspace")}
			</button>
			<button type="button" className="pop-i" onClick={onRemote}>
				{t("home.openRemote")}
			</button>
		</Popover>
	);
}

type LocationStep =
	| { kind: "list" }
	| { kind: "branch-name" }
	| { kind: "worktree-name" }
	| { kind: "pull-request" }
	| { kind: "existing" };

/** What the branch menu does to the folder itself: check a local branch out, or make one and check it out. */
type BranchChange = { kind: "switch"; branch: string } | { kind: "create"; name: string };

const NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const BRANCH_NAME = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,199}$/;

// The branch menu: the folder's local branches (picking one checks it out), New branch, and where else the session
// can run: a new or existing worktree, or a pull request's branch.
function LocationPicker({
	anchor,
	git,
	location,
	onPick,
	onBranch,
	onClose,
}: {
	anchor: PopoverAnchor;
	git: WorkspaceGit;
	location: RunLocation;
	onPick: (location: RunLocation) => void;
	onBranch: (change: BranchChange) => void;
	onClose: () => void;
}) {
	const t = useT();
	const [step, setStep] = useState<LocationStep>({ kind: "list" });
	const [value, setValue] = useState("");

	if (step.kind === "branch-name" || step.kind === "worktree-name" || step.kind === "pull-request") {
		const text = {
			"branch-name": { label: "home.branchName", hint: "home.branchHint", placeholder: "feature-x" },
			"worktree-name": { label: "home.worktreeName", hint: "home.worktreeHint", placeholder: "feature-x" },
			"pull-request": { label: "home.pullRequest", hint: "home.pullRequestHint", placeholder: "#123" },
		} as const;
		const { label, hint, placeholder } = text[step.kind];
		const valid =
			step.kind === "branch-name"
				? BRANCH_NAME.test(value)
				: step.kind === "worktree-name"
					? NAME.test(value)
					: value.trim() !== "";
		const submit = () => {
			if (!valid) return;
			if (step.kind === "branch-name") onBranch({ kind: "create", name: value });
			else if (step.kind === "worktree-name") onPick({ kind: "new-worktree", name: value });
			else onPick({ kind: "pull-request", ref: value.trim() });
		};
		return (
			<Popover anchor={anchor} label={t("home.location")} minWidth={320} onClose={onClose}>
				<div className="pop-head col">
					<label className="field">
						<span className="label">{t(label)}</span>
						<input
							className="input"
							// biome-ignore lint/a11y/noAutofocus: the step exists to type the name
							autoFocus
							placeholder={placeholder}
							value={value}
							onChange={(event) => setValue(event.target.value)}
							onKeyDown={(event) => {
								if (event.key === "Enter" && !event.nativeEvent.isComposing) submit();
							}}
						/>
					</label>
					<p className="help">{t(hint)}</p>
					<div className="row">
						<span className="sp" />
						<button type="button" className="btn ghost sm" onClick={() => setStep({ kind: "list" })}>
							{t("common.back")}
						</button>
						<button type="button" className="btn primary sm" disabled={!valid} onClick={submit}>
							{t("common.ok")}
						</button>
					</div>
				</div>
			</Popover>
		);
	}

	if (step.kind === "existing") {
		return (
			<Popover anchor={anchor} label={t("home.existingWorktree")} minWidth={320} onClose={onClose}>
				{git.worktrees.length === 0 && <p className="xs faint pop-head">{t("home.noWorktrees")}</p>}
				{git.worktrees.map((worktree) => (
					<button
						type="button"
						key={worktree.path}
						className="pop-i"
						onClick={() => onPick({ kind: "worktree", path: worktree.path })}
					>
						<span className="grow ell mono xs">{worktree.path}</span>
						{worktree.branch && <span className="faint xs">⎇ {worktree.branch}</span>}
					</button>
				))}
			</Popover>
		);
	}

	// A branch checked out in a worktree cannot be checked out here as well: git would refuse.
	const elsewhere = new Set(git.worktrees.map((worktree) => worktree.branch));
	return (
		<Popover anchor={anchor} label={t("home.location")} minWidth={320} onClose={onClose}>
			<div className="branch-list">
				{git.branches.map((branch) => {
					const current = branch === git.branch;
					return (
						<button
							type="button"
							key={branch}
							className="pop-i"
							disabled={!current && elsewhere.has(branch)}
							onClick={() => (current ? onPick({ kind: "local" }) : onBranch({ kind: "switch", branch }))}
						>
							<GitBranch size={15} strokeWidth={1.7} aria-hidden="true" />
							<span className="grow ell">{branch}</span>
							{!current && elsewhere.has(branch) && <span className="faint xs">{t("home.inWorktree")}</span>}
							{current && location.kind === "local" && (
								<Check className="ok" size={15} strokeWidth={2} aria-hidden="true" />
							)}
						</button>
					);
				})}
			</div>
			<hr className="pop-sep" />
			<button type="button" className="pop-i" onClick={() => setStep({ kind: "branch-name" })}>
				<Plus size={15} strokeWidth={1.7} aria-hidden="true" />
				<span className="grow">{t("home.newBranch")}</span>
			</button>
			<button type="button" className="pop-i" onClick={() => setStep({ kind: "worktree-name" })}>
				<FolderGit2 size={15} strokeWidth={1.7} aria-hidden="true" />
				<span className="grow">{t("home.newWorktree")}</span>
				<span className="faint xs mono">.diffra/worktrees/&lt;name&gt;</span>
			</button>
			<button type="button" className="pop-i" onClick={() => setStep({ kind: "existing" })}>
				<FolderGit2 size={15} strokeWidth={1.7} aria-hidden="true" />
				<span className="grow">{t("home.existingWorktree")}</span>
			</button>
			<button type="button" className="pop-i" onClick={() => setStep({ kind: "pull-request" })}>
				<GitPullRequest size={15} strokeWidth={1.7} aria-hidden="true" />
				<span className="grow">{t("home.pullRequestItem")}</span>
				<span className="faint xs">{t("home.pullRequestShort")}</span>
			</button>
		</Popover>
	);
}

const LOCATION_ICONS = {
	local: GitBranch,
	"new-worktree": FolderGit2,
	worktree: FolderGit2,
	"pull-request": GitPullRequest,
} satisfies Record<RunLocation["kind"], typeof GitBranch>;

// What the branch control reads: the folder's branch when the session runs in the folder itself.
function locationLabel(location: RunLocation, branch: string, t: ReturnType<typeof useT>): string {
	switch (location.kind) {
		case "local":
			return branch;
		case "new-worktree":
			return t("home.newWorktreeNamed", { name: location.name });
		case "worktree":
			return t("home.worktreeAt", { name: location.path.split(/[\\/]/).at(-1) ?? location.path });
		case "pull-request":
			return t("home.pullRequestRef", { ref: location.ref });
	}
}
