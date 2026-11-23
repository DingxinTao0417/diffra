// The steps of one sign-in that main runs: the browser with its link and the paste-back field, a device code
// with its expiry, fields for keys and ids, choices, progress, and the success or failure screen. Each step is
// its own dialog; Esc and Cancel stop the sign-in and return to the provider list. Secrets go to main as
// they are submitted and are not kept in the window.
import { type ReactNode, useEffect, useRef, useState } from "react";
import type { ModelRef, SignInField, SignInState, SignInStep } from "../../shared/models.ts";
import { useActions } from "../actions.tsx";
import { useT } from "../i18n.tsx";
import { ModelTable } from "../models/ModelTable.tsx";
import { request } from "../request.ts";
import { useModels, useSignIn } from "../streams.ts";
import { Dialog } from "../ui/Dialog.tsx";

export function SignInFlow({
	signInId,
	onBack,
	onDone,
}: {
	signInId: string;
	/** Stops the sign-in and returns to the provider list. */
	onBack: () => void;
	/** Closes the dialog. */
	onDone: () => void;
}) {
	const t = useT();
	const actions = useActions();
	const state = useSignIn(signInId);
	const step: SignInStep = state?.step ?? { kind: "working", progress: null };

	// The provider ended the sign-in itself (its page was closed, or it gave up): back to the list.
	useEffect(() => {
		if (step.kind === "cancelled") onBack();
	}, [step.kind, onBack]);

	if (!state) return null;
	const answer = (fieldId: string, value: string) => {
		request("auth.answer", { signInId, fieldId, value }).catch(actions.report);
	};
	const frame = (title: ReactNode, body: ReactNode, footer: ReactNode) => (
		<Dialog
			key={stepKey(step)}
			eyebrow={`${state.provider.name} · ${state.methodName}`}
			title={title}
			onClose={step.kind === "done" ? onDone : onBack}
			footer={footer}
		>
			<Notes state={state} />
			{body}
		</Dialog>
	);
	const cancel = (
		<button type="button" className="btn ghost" onClick={onBack}>
			{t("common.cancel")}
		</button>
	);

	switch (step.kind) {
		case "working":
		case "cancelled":
			return frame(
				t("signIn.toProvider", { name: state.provider.name }),
				<Waiting text={step.kind === "working" && step.progress ? step.progress : t("signIn.starting")} />,
				cancel,
			);
		case "finishing":
			return frame(
				t("signIn.toProvider", { name: state.provider.name }),
				<Waiting text={t("signIn.finishing")} />,
				null,
			);
		case "browser":
			return frame(
				t("signIn.browserTitle"),
				<BrowserStep step={step} onAnswer={answer} />,
				<>
					{cancel}
					{step.paste && (
						<button type="submit" form="sign-in-paste" className="btn primary">
							{t("common.continue")}
						</button>
					)}
				</>,
			);
		case "device":
			return frame(
				t("signIn.deviceTitle", { site: siteOf(step.url) }),
				<DeviceStep code={step.code} url={step.url} expiresAt={step.expiresAt} />,
				cancel,
			);
		case "field":
			return frame(
				t(state.method === "api_key" ? "signIn.keyTitle" : "signIn.toProvider", { name: state.provider.name }),
				<FieldForm
					id="sign-in-field"
					field={step.field}
					help={state.method === "api_key" && step.field.secret ? t("signIn.keyHelp") : null}
					onAnswer={answer}
				/>,
				<>
					<button type="button" className="btn ghost" onClick={onBack}>
						{t("common.back")}
					</button>
					<button type="submit" form="sign-in-field" className="btn primary">
						{t(state.method === "api_key" ? "common.save" : "common.continue")}
					</button>
				</>,
			);
		case "choice":
			return frame(
				step.message,
				<ChoiceStep step={step} onAnswer={answer} />,
				<>
					<button type="button" className="btn ghost" onClick={onBack}>
						{t("common.back")}
					</button>
					<button type="submit" form="sign-in-choice" className="btn primary">
						{t("common.continue")}
					</button>
				</>,
			);
		case "done":
			return frame(
				<>
					<span className="ok">✓</span>{" "}
					{t(state.method === "api_key" ? "signIn.savedKey" : "signIn.signedIn", { name: state.provider.name })}
				</>,
				<DoneStep state={state} step={step} />,
				<button type="button" className="btn primary" data-autofocus onClick={onDone}>
					{t("signIn.done")}
				</button>,
			);
		case "failed":
			return frame(
				t("signIn.failedTitle"),
				<p className="note err">
					{t(step.reason === "sync" ? "signIn.syncFailed" : "signIn.failed", {
						name: state.provider.name,
						message: step.message,
					})}
				</p>,
				<>
					<button type="button" className="btn ghost" onClick={onDone}>
						{t("common.close")}
					</button>
					<button type="button" className="btn primary" onClick={onBack}>
						{t("signIn.tryAnother")}
					</button>
				</>,
			);
	}
}

// A new step gets a new dialog, so focus moves to its field.
function stepKey(step: SignInStep): string {
	switch (step.kind) {
		case "browser":
			return `browser:${step.paste?.id ?? ""}`;
		case "field":
			return `field:${step.field.id}`;
		case "choice":
			return `choice:${step.id}`;
		default:
			return step.kind;
	}
}

function Notes({ state }: { state: SignInState }) {
	return state.notes.map((note, index) => (
		// Notes only grow; their place is their identity.
		// biome-ignore lint/suspicious/noArrayIndexKey: see above
		<div key={index} className="note sm">
			<p>{note.message}</p>
			{note.links.map((link) => (
				<a key={link.url} className="accent" href={link.url} target="_blank" rel="noreferrer">
					{link.label ?? link.url}
				</a>
			))}
		</div>
	));
}

function Waiting({ text }: { text: string }) {
	return (
		<output className="row sm muted">
			<span className="spin" />
			<span>{text}</span>
		</output>
	);
}

function BrowserStep({
	step,
	onAnswer,
}: {
	step: Extract<SignInStep, { kind: "browser" }>;
	onAnswer: (fieldId: string, value: string) => void;
}) {
	const t = useT();
	const actions = useActions();
	return (
		<>
			{step.instructions && <div className="sm muted">{step.instructions}</div>}
			<div className="row">
				<span className="mono xs grow ell muted" title={step.url}>
					{step.url}
				</span>
				<button
					type="button"
					className="btn sm"
					onClick={() => request("app.copy", { text: step.url }).catch(actions.report)}
				>
					{t("signIn.copyLink")}
				</button>
				<a className="btn sm" href={step.url} target="_blank" rel="noreferrer">
					{t("signIn.openAgain")}
				</a>
			</div>
			{step.paste && <FieldForm id="sign-in-paste" field={step.paste} help={null} onAnswer={onAnswer} />}
			<Waiting text={step.progress ?? t("signIn.waitingBrowser")} />
		</>
	);
}

function DeviceStep({ code, url, expiresAt }: { code: string; url: string; expiresAt: number | null }) {
	const t = useT();
	const actions = useActions();
	const [now, setNow] = useState(Date.now());
	useEffect(() => {
		if (expiresAt === null) return;
		const timer = setInterval(() => setNow(Date.now()), 1000);
		return () => clearInterval(timer);
	}, [expiresAt]);
	const left = expiresAt === null ? null : Math.max(0, Math.round((expiresAt - now) / 1000));
	const copy = () => request("app.copy", { text: code }).catch(actions.report);
	return (
		<div className="col g12 device">
			<div className="row">
				<span className="device-code">{code}</span>
				<button type="button" className="btn sm" onClick={copy}>
					{t("signIn.copy")}
				</button>
			</div>
			<a className="btn primary" data-autofocus href={url} target="_blank" rel="noreferrer" onClick={copy}>
				{t("signIn.copyAndOpen", { site: siteOf(url) })}
			</a>
			{left === 0 ? (
				<p className="note err xs">{t("signIn.deviceExpired")}</p>
			) : (
				<Waiting
					text={
						left === null
							? t("signIn.waitingApproval")
							: t("signIn.waitingExpires", {
									time: `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`,
								})
					}
				/>
			)}
		</div>
	);
}

/**
 * One field in a form: its value is read from the input when the form is submitted and cleared right away,
 * so a key never sits in the window's state.
 */
function FieldForm({
	id,
	field,
	help,
	onAnswer,
}: {
	id: string;
	field: SignInField;
	help: string | null;
	onAnswer: (fieldId: string, value: string) => void;
}) {
	const input = useRef<HTMLInputElement>(null);
	return (
		<form
			id={id}
			onSubmit={(event) => {
				event.preventDefault();
				const element = input.current;
				if (!element || element.value.trim() === "") return;
				const value = element.value.trim();
				element.value = "";
				onAnswer(field.id, value);
			}}
		>
			<label className="field">
				<span className="label">{field.message}</span>
				<input
					ref={input}
					className="input mono"
					data-autofocus
					type={field.secret ? "password" : "text"}
					autoComplete="off"
					spellCheck={false}
					placeholder={field.placeholder ?? undefined}
				/>
				{help && <span className="help">{help}</span>}
			</label>
		</form>
	);
}

function ChoiceStep({
	step,
	onAnswer,
}: {
	step: Extract<SignInStep, { kind: "choice" }>;
	onAnswer: (fieldId: string, value: string) => void;
}) {
	const [choice, setChoice] = useState(step.options[0]?.id ?? "");
	return (
		<form
			id="sign-in-choice"
			className="opts"
			onSubmit={(event) => {
				event.preventDefault();
				if (choice) onAnswer(step.id, choice);
			}}
		>
			{step.options.map((option) => (
				<label key={option.id} className="opt">
					<input
						type="radio"
						className="radio"
						name="sign-in-choice"
						checked={choice === option.id}
						onChange={() => setChoice(option.id)}
					/>
					<span>
						{option.label}
						{option.description && (
							<>
								<br />
								<span className="xs muted">{option.description}</span>
							</>
						)}
					</span>
				</label>
			))}
		</form>
	);
}

function DoneStep({ state, step }: { state: SignInState; step: Extract<SignInStep, { kind: "done" }> }) {
	const t = useT();
	const actions = useActions();
	const catalog = useModels();
	const [picked, setPicked] = useState<ModelRef | null>(null);
	const { outcome } = step;
	const models = catalog?.models.filter((model) => model.provider === state.provider.id) ?? [];
	return (
		<>
			{outcome.catalog.kind === "done" ? (
				<div className="sm muted">{t("signIn.catalogRefreshed")}</div>
			) : (
				<p className="note err sm">
					{t(outcome.catalog.kind === "timed-out" ? "signIn.catalogTimedOut" : "signIn.catalogFailed")}
				</p>
			)}
			{outcome.extraUsage && (
				<p className="note warn sm">
					{t("signIn.extraUsage")}{" "}
					<button
						type="button"
						className="link"
						onClick={() => request("settings.hideExtraUsageWarning", {}).catch(actions.report)}
					>
						{t("signIn.hideWarning")}
					</button>
				</p>
			)}
			{picked ? (
				<div className="sm muted">{t("signIn.defaultPicked", { model: `${picked.provider}/${picked.id}` })}</div>
			) : (
				outcome.needsDefault &&
				models.length > 0 && (
					<div className="col g4">
						<span className="b sm">{t("signIn.pickDefault")}</span>
						<ModelTable
							models={models}
							label={t("signIn.pickDefault")}
							highlighted={null}
							current={null}
							defaultModel={null}
							customProviders={new Set()}
							onUse={(model) => {
								const ref = { provider: model.provider, id: model.id };
								request("models.setDefault", { model: ref })
									.then(() => setPicked(ref))
									.catch(actions.report);
							}}
						/>
					</div>
				)
			)}
		</>
	);
}

// "https://github.com/login/device" reads "github.com/login/device".
function siteOf(url: string): string {
	try {
		const parsed = new URL(url);
		return `${parsed.host}${parsed.pathname === "/" ? "" : parsed.pathname}`;
	} catch {
		return url;
	}
}
