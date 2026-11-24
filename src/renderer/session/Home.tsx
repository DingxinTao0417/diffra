// The new-session page: describe a task to start a session. The model is picked in the box; the tray under the box
// picks where the session runs (the folder itself, a new or existing worktree, a pull request's branch) and the
// workspace (a project, or no folder: the default workspace), and shows the folder's branch.
import { ChevronDown, FolderGit2, GitBranch, GitPullRequest, Monitor } from "lucide-react";
import { type MouseEvent, useEffect, useMemo, useRef, useState } from "react";
import type { ApprovalMode, StartApproval } from "../../shared/decisions.ts";
import type { RunLocation, Workspace, WorkspaceGit } from "../../shared/ipc.ts";
import { type ModelSummary, modelKey } from "../../shared/models.ts";
import { useActions } from "../actions.tsx";
import { useT } from "../i18n.tsx";
import { same } from "../models/ModelTable.tsx";
import { modelControlText } from "../models/model-text.ts";
import { request } from "../request.ts";
import { WorkspaceIcon } from "../sidebar/WorkspaceIcon.tsx";
import { useModels } from "../streams.ts";
import { Popover, type PopoverAnchor } from "../ui/Popover.tsx";
import type { ApprovalControls } from "./ApprovalControl.tsx";
import type { Outgoing } from "./attachments.ts";
import type { CompletionSource } from "./Completion.tsx";
import { Composer } from "./Composer.tsx";
import { leaveDraft } from "./drafts.ts";

type Picker = { kind: "workspace"; anchor: PopoverAnchor } | { kind: "location"; anchor: PopoverAnchor } | null;

export function Home({
	workspaces,
	workspaceId,
}: {
	workspaces: Workspace[];
	/** The workspace to start in; when null the project added last, or without projects the default workspace. */
	workspaceId: string | null;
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
	// The workspace list is re-sent on every session change; git is read again only for another workspace.
	const gitWorkspaceId = workspace && !workspace.missing ? workspace.id : null;
	const gitFolder = workspace?.folder ?? null;
	// Before the session exists only `@` completes, from the workspace folder; commands belong to a session.
	const completion = useMemo<CompletionSource | null>(
		() =>
			gitWorkspaceId === null
				? null
				: {
						commands: async () => [],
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
				// A trusted project's own mode goes first, as the session's settings load it.
				const mode = (project?.trusted ? project.approvalMode : null) ?? approvalMode;
				setStanding({ mode, trusted: project?.trusted ?? false });
			})
			.catch((error: unknown) => console.error("Reading the approval mode failed", error));
		request("workspace.git", { workspaceId: gitWorkspaceId })
			.then((found) => {
				if (current) setGit(found);
			})
			.catch(() => {
				if (current) setGit({ branch: null, worktrees: [] });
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
			{workspace.missing && <p className="note warn">{t("home.folderMissing", { folder: workspace.folder })}</p>}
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
				<div className="tray">
					<button
						type="button"
						className="tray-btn"
						aria-haspopup="dialog"
						aria-label={t("home.locationButton", { location: locationLabel(location, t) })}
						disabled={!git?.branch}
						onClick={open("location")}
					>
						<LocationIcon size={15} strokeWidth={1.7} aria-hidden="true" />
						{locationLabel(location, t)}
						<ChevronDown size={14} strokeWidth={1.8} aria-hidden="true" />
					</button>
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
						<span className="tray-branch">
							<GitBranch size={14} strokeWidth={1.7} aria-hidden="true" />
							{git.branch}
						</span>
					)}
				</div>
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
	onClose,
}: {
	anchor: PopoverAnchor;
	workspaces: Workspace[];
	current: string;
	onPick: (id: string) => void;
	onNew: () => void;
	onClose: () => void;
}) {
	const t = useT();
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
		`${label(workspace)} ${workspace.folder}`.toLowerCase().includes(filter.trim().toLowerCase()),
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
						<span className="mono xs muted">{workspace.folder}</span>
					</span>
					{workspace.missing && <span className="badge b-warn">{t("sidebar.folderMissing")}</span>}
					{untrusted.has(workspace.id) && <span className="badge b-warn">{t("home.untrusted")}</span>}
					{workspace.id === current && <span className="accent">✓</span>}
				</button>
			))}
			<div className="pop-sep" />
			<button type="button" className="pop-i" onClick={onNew}>
				{t("home.newWorkspace")}
			</button>
		</Popover>
	);
}

type LocationStep = { kind: "list" } | { kind: "worktree-name" } | { kind: "pull-request" } | { kind: "existing" };

function LocationPicker({
	anchor,
	git,
	location,
	onPick,
	onClose,
}: {
	anchor: PopoverAnchor;
	git: WorkspaceGit;
	location: RunLocation;
	onPick: (location: RunLocation) => void;
	onClose: () => void;
}) {
	const t = useT();
	const [step, setStep] = useState<LocationStep>({ kind: "list" });
	const [value, setValue] = useState("");

	if (step.kind === "worktree-name" || step.kind === "pull-request") {
		const isName = step.kind === "worktree-name";
		const valid = isName ? /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(value) : value.trim() !== "";
		const submit = () => {
			if (!valid) return;
			onPick(isName ? { kind: "new-worktree", name: value } : { kind: "pull-request", ref: value.trim() });
		};
		return (
			<Popover anchor={anchor} label={t("home.location")} minWidth={320} onClose={onClose}>
				<div className="pop-head col">
					<label className="field">
						<span className="label">{t(isName ? "home.worktreeName" : "home.pullRequest")}</span>
						<input
							className="input"
							// biome-ignore lint/a11y/noAutofocus: the step exists to type the name
							autoFocus
							placeholder={isName ? "feature-x" : "#123"}
							value={value}
							onChange={(event) => setValue(event.target.value)}
							onKeyDown={(event) => {
								if (event.key === "Enter" && !event.nativeEvent.isComposing) submit();
							}}
						/>
					</label>
					<p className="help">{t(isName ? "home.worktreeHint" : "home.pullRequestHint")}</p>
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

	return (
		<Popover anchor={anchor} label={t("home.location")} minWidth={320} onClose={onClose}>
			<button
				type="button"
				className={location.kind === "local" ? "pop-i on" : "pop-i"}
				onClick={() => onPick({ kind: "local" })}
			>
				<span className="grow b">{t("home.local")}</span>
				<span className="faint xs">{t("home.localHint")}</span>
			</button>
			<button type="button" className="pop-i" onClick={() => setStep({ kind: "worktree-name" })}>
				<span className="grow">{t("home.newWorktree")}</span>
				<span className="faint xs mono">.diffra/worktrees/&lt;name&gt;</span>
			</button>
			<button type="button" className="pop-i" onClick={() => setStep({ kind: "existing" })}>
				<span className="grow">{t("home.existingWorktree")}</span>
			</button>
			<button type="button" className="pop-i" onClick={() => setStep({ kind: "pull-request" })}>
				<span className="grow">{t("home.pullRequestItem")}</span>
				<span className="faint xs">{t("home.pullRequestShort")}</span>
			</button>
		</Popover>
	);
}

const LOCATION_ICONS = {
	local: Monitor,
	"new-worktree": FolderGit2,
	worktree: FolderGit2,
	"pull-request": GitPullRequest,
} satisfies Record<RunLocation["kind"], typeof Monitor>;

function locationLabel(location: RunLocation, t: ReturnType<typeof useT>): string {
	switch (location.kind) {
		case "local":
			return t("home.local");
		case "new-worktree":
			return t("home.newWorktreeNamed", { name: location.name });
		case "worktree":
			return t("home.worktreeAt", { name: location.path.split(/[\\/]/).at(-1) ?? location.path });
		case "pull-request":
			return t("home.pullRequestRef", { ref: location.ref });
	}
}
