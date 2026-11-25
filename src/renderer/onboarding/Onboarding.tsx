// The first-run setup in the settings frame's place: the seven steps on the left (done ones checked), the step on
// screen in the card, and Back, Skip and Continue under it. Steps the CLI or the app set up already count as done and
// Continue skips them. The sign-in, model, workspace and trust steps reuse the sign-in dialog, the model table, the
// new-workspace dialog's look and the trust dialog's options; it never asks for the approval mode (design
// decision 2). Finishing or skipping the last step ends the setup for good.
import { type ReactNode, useCallback, useEffect, useState } from "react";
import type { TrustChoice, TrustPrompt } from "../../shared/ipc.ts";
import { modelKey } from "../../shared/models.ts";
import {
	doneSteps,
	type FolderChoice,
	nextStep,
	ONBOARDING_STEPS,
	type OnboardingStep,
	previousStep,
} from "../../shared/onboarding.ts";
import type { StringKey } from "../../shared/strings.ts";
import { WORKSPACE_COLORS } from "../../shared/workspace-look.ts";
import { useActions } from "../actions.tsx";
import { TrustOptions } from "../dialogs/TrustDialog.tsx";
import { useT } from "../i18n.tsx";
import { ModelTable } from "../models/ModelTable.tsx";
import { request } from "../request.ts";
import { Choice, Toggle } from "../settings/controls.tsx";
import { type ProviderPick, ProviderPicker } from "../sign-in/ProviderPicker.tsx";
import { useDesktopSettings, useModels, useWorkspaces } from "../streams.ts";
import { LogoSymbol } from "../ui/Logo.tsx";
import { ToolRows } from "./ToolRows.tsx";

const STEP_NAMES: Record<OnboardingStep, StringKey> = {
	language: "onboarding.language",
	"sign-in": "onboarding.signIn",
	model: "onboarding.model",
	workspace: "onboarding.workspace",
	trust: "onboarding.trust",
	look: "onboarding.look",
	tools: "onboarding.tools",
};

/** The setup; `onFinish` gets the workspace it set up, for the new-session page. */
export function Onboarding({ onFinish }: { onFinish: (workspaceId: string | null) => void }) {
	const t = useT();
	const actions = useActions();
	const models = useModels();
	const workspaces = useWorkspaces();
	const [step, setStep] = useState<OnboardingStep>("language");
	const [passed, setPassed] = useState<OnboardingStep[]>([]);
	const [chosen, setChosen] = useState<string | null>(null);
	const [trust, setTrust] = useState<{ folder: string; prompt: TrustPrompt | null } | null>(null);
	const [busy, setBusy] = useState(false);
	// The workspace the setup works in: the one it created or picked, else the latest project.
	const workspace =
		workspaces?.workspaces.find(({ id }) => id === chosen) ??
		(chosen === null
			? (workspaces?.workspaces.find(({ isDefault, archivedAt }) => !isDefault && archivedAt === null) ?? null)
			: null);
	const folder = workspace?.folder ?? null;

	useEffect(() => {
		if (folder === null) return;
		request("trust.check", { folder })
			.then((prompt) => setTrust({ folder, prompt }))
			.catch(actions.report);
	}, [folder, actions]);

	const signedIn = (models?.models.length ?? 0) > 0;
	const defaultModel = models?.defaults.model ?? null;
	const done = doneSteps({
		signedIn,
		defaultModel:
			defaultModel !== null && (models?.models ?? []).some((model) => modelKey(model) === modelKey(defaultModel)),
		workspace: workspace?.id ?? null,
		trustSettled: trust !== null && trust.folder === folder && trust.prompt === null,
		passed,
	});

	const finish = () => {
		request("onboarding.finish", {})
			.then(() => onFinish(workspace?.id ?? null))
			.catch(actions.report);
	};
	// Leaves the step: marks it passed when the user went through it, and goes to the next one not done yet.
	const leave = (through: boolean) => {
		const after = nextStep(step, through ? new Set([...done, step]) : done);
		if (through) setPassed((list) => [...list, step]);
		if (after === null) finish();
		else setStep(after);
	};
	// The step's own work on Continue, then on to the next one.
	const go = (work?: () => Promise<void>) => {
		setBusy(true);
		(work ? work() : Promise.resolve())
			.then(() => leave(true))
			.catch(actions.report)
			.finally(() => setBusy(false));
	};
	const number = ONBOARDING_STEPS.indexOf(step) + 1;
	const back = previousStep(step);
	const frame = (title: string, body: string, content: ReactNode, primary: ReactNode) => (
		<div className="page onboarding">
			<div className="col g4">
				<span className="eyebrow">{t("onboarding.step", { number: String(number) })}</span>
				<h1 className="h1">{title}</h1>
				<p className="muted">{body}</p>
			</div>
			{content}
			<div className="row">
				<button type="button" className="btn ghost" disabled={back === null} onClick={() => back && setStep(back)}>
					{t("common.back")}
				</button>
				<span className="sp" />
				<button type="button" className="btn ghost" disabled={busy} onClick={() => leave(false)}>
					{t("onboarding.skip")}
				</button>
				{primary}
			</div>
		</div>
	);
	const proceed = (work?: () => Promise<void>, enabled = true) => (
		<button type="button" className="btn primary" disabled={busy || !enabled} onClick={() => go(work)}>
			{t(step === "tools" ? "onboarding.finish" : "common.continue")}
		</button>
	);

	let page: ReactNode;
	switch (step) {
		case "language":
			page = frame(t("onboarding.languageTitle"), t("onboarding.languageBody"), <LanguageChoice />, proceed());
			break;
		case "sign-in":
			page = <SignInStep frame={frame} signedIn={signedIn} proceed={proceed} />;
			break;
		case "model":
			page = frame(
				t("onboarding.modelTitle"),
				t("onboarding.modelBody"),
				models && models.models.length > 0 ? (
					<ModelTable
						models={models.models}
						label={t("onboarding.models")}
						highlighted={defaultModel}
						current={null}
						defaultModel={defaultModel}
						customProviders={
							new Set(models.custom.kind === "ok" ? models.custom.providers.map(({ id }) => id) : [])
						}
						onUse={(model) =>
							request("models.setDefault", { model: { provider: model.provider, id: model.id } }).catch(
								actions.report,
							)
						}
					/>
				) : (
					<p className="note">{t("onboarding.noModels")}</p>
				),
				proceed(undefined, done.has("model")),
			);
			break;
		case "workspace":
			page = (
				<WorkspaceStep
					frame={frame}
					proceed={proceed}
					onChosen={(id) => setChosen(id)}
					current={workspace?.id ?? null}
				/>
			);
			break;
		case "trust":
			page = (
				<TrustStep frame={frame} proceed={proceed} folder={folder} name={workspace?.name ?? ""} trust={trust} />
			);
			break;
		case "look":
			page = <LookStep frame={frame} proceed={proceed} />;
			break;
		case "tools":
			page = frame(
				t("onboarding.toolsTitle"),
				t("onboarding.toolsBody"),
				<ToolRows />,
				proceed(async () => {}),
			);
			break;
	}

	return (
		<>
			<nav className="snav onboarding-nav" aria-label={t("onboarding.nav")}>
				<div className="row onboarding-brand">
					<LogoSymbol size={22} />
					<span className="b">{t("onboarding.welcome")}</span>
				</div>
				{ONBOARDING_STEPS.map((each, index) => (
					<button
						type="button"
						key={each}
						className={each === step ? "snav-i on" : "snav-i"}
						aria-current={each === step ? "step" : undefined}
						onClick={() => setStep(each)}
					>
						{done.has(each) && each !== step ? (
							<span className="ok" role="img" aria-label={t("onboarding.done")}>
								✓
							</span>
						) : (
							<span className={each === step ? "accent" : "faint"}>{index + 1}</span>
						)}
						{t(STEP_NAMES[each])}
					</button>
				))}
				<span className="sp" />
				<p className="xs faint onboarding-note">{t("onboarding.cliNote")}</p>
			</nav>
			<main className="card">
				<div className="page-scroll">{page}</div>
			</main>
		</>
	);
}

type Frame = (title: string, body: string, content: ReactNode, primary: ReactNode) => ReactNode;
type Proceed = (work?: () => Promise<void>, enabled?: boolean) => ReactNode;

function LanguageChoice() {
	const t = useT();
	const actions = useActions();
	const desktop = useDesktopSettings();
	return (
		<Choice
			label={t("general.language")}
			value={desktop?.languageSetting ?? null}
			options={[
				{ value: "system", label: t("general.languageSystem") },
				{ value: "zh-CN", label: t("general.languageZh") },
				{ value: "en", label: t("general.languageEn") },
			]}
			onChange={(value) =>
				request("settings.setDesktop", { change: { kind: "language", value } }).catch(actions.report)
			}
		/>
	);
}

// Picks a provider here and signs in through the sign-in dialog; Continue once one is signed in.
function SignInStep({ frame, signedIn, proceed }: { frame: Frame; signedIn: boolean; proceed: Proceed }) {
	const t = useT();
	const actions = useActions();
	const models = useModels();
	const [picked, setPicked] = useState<ProviderPick | null>(null);
	const signedInNames = (models?.providers ?? [])
		.filter((provider) => provider.status.kind !== "none")
		.map((provider) => provider.name);
	// The dialog takes the sign-in from here; once it is done, Continue goes on.
	const signIn = (pick: ProviderPick) => {
		actions.signIn({ providerId: pick.providerId, method: pick.method });
		setPicked(null);
	};
	return frame(
		t("onboarding.signInTitle"),
		t("onboarding.signInBody"),
		<div className="col g8 onboarding-picker">
			{signedIn && (
				<p className="note">
					<span className="ok">✓</span> {t("onboarding.signedIn", { providers: signedInNames.join(", ") })}
				</p>
			)}
			<ProviderPicker providers={models?.providers ?? []} picked={picked} onPick={setPicked} onSubmit={signIn} />
		</div>,
		picked ? (
			<button type="button" className="btn primary" onClick={() => signIn(picked)}>
				{t("onboarding.signInButton")}
			</button>
		) : (
			proceed(undefined, signedIn)
		),
	);
}

// The folders to work in: the workspaces, the folders of the CLI's latest sessions, and one the user picks; a new one
// is named here and gets its icon and color from its name.
function WorkspaceStep({
	frame,
	proceed,
	onChosen,
	current,
}: {
	frame: Frame;
	proceed: Proceed;
	onChosen: (workspaceId: string) => void;
	current: string | null;
}) {
	const t = useT();
	const actions = useActions();
	const [choices, setChoices] = useState<FolderChoice[] | null>(null);
	const [selected, setSelected] = useState<string | null>(null);
	const [name, setName] = useState("");
	useEffect(() => {
		request("onboarding.folders", {})
			.then((found) => {
				setChoices(found);
				const first = found.find((choice) => choice.workspaceId === current) ?? found[0];
				if (first) {
					setSelected(first.folder);
					setName(first.name);
				}
			})
			.catch(actions.report);
	}, [actions, current]);
	const choice = choices?.find(({ folder }) => folder === selected) ?? null;
	const pick = () => {
		request("workspace.pickFolder", {})
			.then((folder) => {
				if (!folder) return;
				const named = folder.split(/[\\/]/).filter(Boolean).at(-1) ?? folder;
				setChoices((list) => [
					...(list ?? []).filter((each) => each.folder !== folder),
					{ folder, name: named, workspaceId: null, branch: null },
				]);
				setSelected(folder);
				setName(named);
			})
			.catch(actions.report);
	};
	const create = async () => {
		if (!choice) return;
		if (choice.workspaceId !== null) {
			onChosen(choice.workspaceId);
			return;
		}
		const look = workspaceLook(name.trim());
		const created = await request("workspace.create", { folder: choice.folder, name: name.trim(), ...look });
		onChosen(created.id);
	};
	const look = workspaceLook(name.trim() || "?");
	return frame(
		t("onboarding.workspaceTitle"),
		t("onboarding.workspaceBody"),
		<div className="col g8">
			<fieldset className="opts" aria-label={t("onboarding.folders")}>
				{(choices ?? []).map((each) => (
					<label key={each.folder} className="opt">
						<input
							type="radio"
							className="radio"
							name="onboarding-folder"
							checked={selected === each.folder}
							onChange={() => {
								setSelected(each.folder);
								setName(each.name);
							}}
						/>
						<span className="grow ell">
							<span className="b">{each.name}</span> <span className="mono xs muted">{each.folder}</span>
						</span>
						{each.workspaceId !== null && <span className="badge">{t("onboarding.isWorkspace")}</span>}
						{each.branch !== null && <span className="badge">git · {each.branch}</span>}
					</label>
				))}
			</fieldset>
			<button type="button" className="btn onboarding-choose" onClick={pick}>
				{t("onboarding.chooseFolder")}
			</button>
			{choice && choice.workspaceId === null && (
				<div className="row">
					<span className="ws" style={{ background: look.color }} aria-hidden="true">
						{look.icon}
					</span>
					<input
						className="input onboarding-name"
						aria-label={t("onboarding.workspaceName")}
						value={name}
						maxLength={80}
						onChange={(event) => setName(event.target.value)}
					/>
					<span className="xs faint">{t("onboarding.looks")}</span>
				</div>
			)}
		</div>,
		proceed(create, choice !== null && (choice.workspaceId !== null || name.trim() !== "")),
	);
}

// The workspace folder's trust question, as the trust dialog asks it; nothing to ask when nothing needs trust.
function TrustStep({
	frame,
	proceed,
	folder,
	name,
	trust,
}: {
	frame: Frame;
	proceed: Proceed;
	folder: string | null;
	name: string;
	trust: { folder: string; prompt: TrustPrompt | null } | null;
}) {
	const t = useT();
	const [choice, setChoice] = useState<TrustChoice>("trust");
	const prompt = trust !== null && trust.folder === folder ? trust.prompt : null;
	let content: ReactNode;
	if (folder === null) content = <p className="note">{t("onboarding.noWorkspace")}</p>;
	else if (prompt === null) content = <p className="note">{t("onboarding.trustSettled", { folder })}</p>;
	else {
		content = (
			<div className="col g8">
				<p className="mono xs">{prompt.folder}</p>
				<p className="sm muted">{t("trust.body", { resources: prompt.resources.join(", ") })}</p>
				<TrustOptions prompt={prompt} choice={choice} onChange={setChoice} />
			</div>
		);
	}
	return frame(
		t("onboarding.trustTitle", { name }),
		t("onboarding.trustBody"),
		content,
		proceed(
			prompt === null ? undefined : () => request("trust.decide", { folder: prompt.folder, choice }).then(() => {}),
			folder !== null,
		),
	);
}

// Light or dark, and the CLI's usage data switch; Continue writes the switch, so settings.json exists afterwards and
// the CLI's own first-run setup does not ask again.
function LookStep({ frame, proceed }: { frame: Frame; proceed: Proceed }) {
	const t = useT();
	const actions = useActions();
	const desktop = useDesktopSettings();
	const [analytics, setAnalytics] = useState<boolean | null>(null);
	const load = useCallback(() => request("settings.shared", { folder: null }), []);
	useEffect(() => {
		load()
			.then((view) => setAnalytics((value) => value ?? view.settings.analytics.value ?? false))
			.catch(actions.report);
	}, [load, actions]);
	return frame(
		t("onboarding.lookTitle"),
		t("onboarding.lookBody"),
		<div className="col g12 onboarding-look">
			<Choice
				label={t("appearance.mode")}
				value={desktop?.appearance ?? null}
				options={[
					{ value: "system", label: t("appearance.system") },
					{ value: "light", label: t("appearance.light") },
					{ value: "dark", label: t("appearance.dark") },
				]}
				onChange={(value) =>
					request("settings.setDesktop", { change: { kind: "appearance", value } }).catch(actions.report)
				}
			/>
			<div className="row">
				<span className="grow">{t("onboarding.analytics")}</span>
				<Toggle label={t("onboarding.analytics")} checked={analytics ?? false} onChange={setAnalytics} />
			</div>
			<p className="xs faint">{t("onboarding.analyticsHelp")}</p>
		</div>,
		proceed(
			() =>
				request("settings.setShared", { change: { key: "analytics", value: analytics ?? false } }).then(() => {}),
			analytics !== null,
		),
	);
}

// A new workspace's icon and color from its name: its first letter, and a color picked by the name.
function workspaceLook(name: string): { icon: string; color: string } {
	let sum = 0;
	for (const character of name) sum += character.codePointAt(0) ?? 0;
	return {
		icon: (name.trim()[0] ?? "?").toUpperCase(),
		color: WORKSPACE_COLORS[sum % WORKSPACE_COLORS.length] ?? WORKSPACE_COLORS[0],
	};
}
