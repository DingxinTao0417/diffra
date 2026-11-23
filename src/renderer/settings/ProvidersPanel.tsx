// The providers table: how each provider signs in, where its credentials come from, and what can be done
// about them (sign in, sign out, remove a stored key, save a key instead of an environment variable), with
// the order in which the SDK looks for credentials.
import { useState } from "react";
import type { ProviderSummary } from "../../shared/models.ts";
import { useActions } from "../actions.tsx";
import { useT } from "../i18n.tsx";
import { request } from "../request.ts";

type Filter = "all" | "set" | "unset";

export function ProvidersPanel({ providers }: { providers: ProviderSummary[] }) {
	const t = useT();
	const [query, setQuery] = useState("");
	const [filter, setFilter] = useState<Filter>("all");
	const needle = query.trim().toLowerCase();
	const shown = providers.filter(
		(provider) =>
			(filter === "all" || (filter === "set") === (provider.status.kind !== "none")) &&
			`${provider.name} ${provider.id}`.toLowerCase().includes(needle),
	);
	return (
		<>
			<div className="row wrap g12">
				<input
					className="input grow"
					aria-label={t("providers.search")}
					placeholder={t("providers.searchCount", { count: String(providers.length) })}
					value={query}
					onChange={(event) => setQuery(event.target.value)}
				/>
				<fieldset className="seg" aria-label={t("providers.show")}>
					{(["all", "set", "unset"] as const).map((value) => (
						<button type="button" key={value} aria-pressed={filter === value} onClick={() => setFilter(value)}>
							{t(value === "all" ? "providers.all" : value === "set" ? "providers.set" : "providers.unset")}
						</button>
					))}
				</fieldset>
			</div>
			<div className="box scrollx">
				<table className="tbl">
					<thead>
						<tr>
							<th>{t("providers.provider")}</th>
							<th>{t("providers.signInKinds")}</th>
							<th>{t("providers.status")}</th>
							<th>
								<span className="sr-only">{t("providers.actions")}</span>
							</th>
						</tr>
					</thead>
					<tbody>
						{shown.map((provider) => (
							<tr key={provider.id}>
								<td className="b">{provider.name}</td>
								<td className="muted">
									{[
										provider.account &&
											t(provider.account.subscription ? "providers.subscription" : "providers.account"),
										provider.apiKey &&
											(provider.apiKey.kind === "login" ? t("providers.apiKey") : provider.apiKey.name),
									]
										.filter(Boolean)
										.join(" · ")}
								</td>
								<td>
									<Status provider={provider} />
								</td>
								<td>
									<Action provider={provider} />
								</td>
							</tr>
						))}
					</tbody>
				</table>
				{shown.length === 0 && <p className="faint list-empty">{t("providers.none")}</p>}
			</div>
			<p className="xs muted">{t("providers.precedence")}</p>
		</>
	);
}

function Status({ provider }: { provider: ProviderSummary }) {
	const t = useT();
	const { status } = provider;
	switch (status.kind) {
		case "none":
			return <span className="muted">{t("providers.notSetUp")}</span>;
		case "signed-in":
			return (
				<span className="row wrap g4">
					<span className="ok">
						● {t(status.subscription ? "providers.subscriptionActive" : "providers.signedIn")}
					</span>
					{provider.extraUsage && <span className="badge b-warn">{t("providers.extraUsage")}</span>}
				</span>
			);
		case "stored-key":
			return <span className="ok">● {t("providers.storedKey")}</span>;
		case "environment":
			return (
				<span className="ok">
					●{" "}
					{status.label === null
						? t("providers.configured")
						: // Variable names read "env: OPENAI_API_KEY"; other sources (a file, a profile) as they are.
							/^[A-Z][A-Z0-9_]*(, [A-Z][A-Z0-9_]*)*$/.test(status.label)
							? t("providers.env", { name: status.label })
							: status.label}
				</span>
			);
		case "models-json":
			return <span className="ok">● {t("providers.modelsJson")}</span>;
	}
}

function Action({ provider }: { provider: ProviderSummary }) {
	const t = useT();
	const actions = useActions();
	const [busy, setBusy] = useState(false);
	const signOut = () => {
		setBusy(true);
		request("auth.signOut", { providerId: provider.id })
			.catch(actions.report)
			.finally(() => setBusy(false));
	};
	const canSignIn = provider.account !== null || provider.apiKey?.kind === "login";
	switch (provider.status.kind) {
		case "signed-in":
			return (
				<button type="button" className="btn ghost sm" disabled={busy} onClick={signOut}>
					{t("providers.signOut")}
				</button>
			);
		case "stored-key":
			return (
				<button type="button" className="btn ghost sm" disabled={busy} onClick={signOut}>
					{t("providers.removeKey")}
				</button>
			);
		case "environment":
		case "models-json":
			return provider.apiKey?.kind === "login" ? (
				<button
					type="button"
					className="btn ghost sm"
					onClick={() => actions.signIn({ providerId: provider.id, method: "api_key" })}
				>
					{t("providers.saveKey")}
				</button>
			) : (
				<span className="xs faint">{t("providers.outside")}</span>
			);
		case "none":
			return canSignIn ? (
				<button
					type="button"
					className="btn sm"
					onClick={() => actions.signIn({ providerId: provider.id, method: null })}
				>
					{t("providers.signInOne")}
				</button>
			) : (
				<span className="xs faint">{t("providers.setUpOutside")}</span>
			);
	}
}
