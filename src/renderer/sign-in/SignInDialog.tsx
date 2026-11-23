// Sign in to a provider: one dialog for every provider. It starts at the provider list (or at one provider,
// from the providers table), asks how when a provider offers an account and an API key, explains providers
// set up outside Diffra, and then follows the sign-in main runs.
import { useCallback, useEffect, useRef, useState } from "react";
import type { ProviderSummary, SignInMethod } from "../../shared/models.ts";
import { type SignInStart, useActions } from "../actions.tsx";
import { useT } from "../i18n.tsx";
import { request } from "../request.ts";
import { useModels } from "../streams.ts";
import { Dialog } from "../ui/Dialog.tsx";
import { type ProviderPick, ProviderPicker } from "./ProviderPicker.tsx";
import { SignInFlow } from "./SignInFlow.tsx";

type Stage =
	| { kind: "pick" }
	| { kind: "method"; provider: ProviderSummary }
	| { kind: "ambient"; provider: ProviderSummary }
	| { kind: "flow"; signInId: string };

export function SignInDialog({ start, onClose }: { start: SignInStart | null; onClose: () => void }) {
	const t = useT();
	const actions = useActions();
	const snapshot = useModels();
	const [stage, setStage] = useState<Stage>({ kind: "pick" });
	const [picked, setPicked] = useState<ProviderPick | null>(start);
	const [busy, setBusy] = useState(false);

	const begin = (providerId: string, method: SignInMethod) => {
		setBusy(true);
		request("auth.signIn", { providerId, method })
			.then(({ signInId }) => setStage({ kind: "flow", signInId }))
			.catch(actions.report)
			.finally(() => setBusy(false));
	};

	const proceed = (pick: ProviderPick) => {
		const provider = snapshot?.providers.find(({ id }) => id === pick.providerId);
		if (!provider) return;
		const login = provider.apiKey?.kind === "login";
		if (pick.method === "oauth" && provider.account) begin(provider.id, "oauth");
		else if (pick.method === "api_key" && login) begin(provider.id, "api_key");
		else if (pick.method === null && provider.account && login) setStage({ kind: "method", provider });
		else if (pick.method === null && provider.account) begin(provider.id, "oauth");
		else if (pick.method === null && login) begin(provider.id, "api_key");
		else setStage({ kind: "ambient", provider });
	};

	// Started for one provider: go on as soon as the providers are known.
	const started = useRef(false);
	useEffect(() => {
		if (started.current || !start || !snapshot) return;
		started.current = true;
		proceed(start);
	});

	const flowId = stage.kind === "flow" ? stage.signInId : null;
	const back = useCallback(() => {
		if (flowId) request("auth.end", { signInId: flowId }).catch(actions.report);
		setStage({ kind: "pick" });
	}, [flowId, actions]);
	const done = () => {
		if (flowId) request("auth.end", { signInId: flowId }).catch(actions.report);
		onClose();
	};

	switch (stage.kind) {
		case "flow":
			return <SignInFlow signInId={stage.signInId} onBack={back} onDone={done} />;
		case "method":
			return (
				<MethodStep provider={stage.provider} onBack={back} onPick={(method) => begin(stage.provider.id, method)} />
			);
		case "ambient":
			return (
				<Dialog
					title={stage.provider.name}
					onClose={back}
					footer={
						<button type="button" className="btn primary" onClick={back}>
							{t("common.back")}
						</button>
					}
				>
					<p className="note">
						{t("signIn.outside", { method: stage.provider.apiKey?.name ?? stage.provider.name })}
					</p>
				</Dialog>
			);
		case "pick":
			return (
				<Dialog
					title={t("signIn.title")}
					onClose={onClose}
					footer={
						<>
							<button type="button" className="btn ghost" onClick={onClose}>
								{t("common.cancel")}
							</button>
							<button
								type="button"
								className="btn primary"
								disabled={!picked || busy}
								onClick={() => picked && proceed(picked)}
							>
								{t("common.continue")}
							</button>
						</>
					}
				>
					<ProviderPicker
						providers={snapshot?.providers ?? []}
						picked={picked}
						onPick={setPicked}
						onSubmit={(pick) => {
							setPicked(pick);
							proceed(pick);
						}}
					/>
				</Dialog>
			);
	}
}

function MethodStep({
	provider,
	onBack,
	onPick,
}: {
	provider: ProviderSummary;
	onBack: () => void;
	onPick: (method: SignInMethod) => void;
}) {
	const t = useT();
	const [method, setMethod] = useState<SignInMethod>("oauth");
	const options: Array<{ method: SignInMethod; label: string; badge: string }> = [
		{
			method: "oauth",
			label: provider.account?.name ?? "",
			badge: t(provider.account?.subscription ? "signIn.subscription" : "signIn.account"),
		},
		{ method: "api_key", label: provider.apiKey?.name ?? "", badge: t("signIn.apiKey") },
	];
	return (
		<Dialog
			title={t("signIn.howTitle", { name: provider.name })}
			onClose={onBack}
			footer={
				<>
					<button type="button" className="btn ghost" onClick={onBack}>
						{t("common.back")}
					</button>
					<button type="button" className="btn primary" onClick={() => onPick(method)}>
						{t("common.continue")}
					</button>
				</>
			}
		>
			<fieldset className="opts" aria-label={t("signIn.howTitle", { name: provider.name })}>
				{options.map((option) => (
					<label key={option.method} className="opt">
						<input
							type="radio"
							className="radio"
							name="sign-in-method"
							checked={method === option.method}
							onChange={() => setMethod(option.method)}
						/>
						<span className="grow">{option.label}</span>
						<span className="badge">{option.badge}</span>
					</label>
				))}
			</fieldset>
		</Dialog>
	);
}
