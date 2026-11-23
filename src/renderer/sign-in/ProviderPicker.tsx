// The provider list of the sign-in dialog: All, With an account or With an API key, a search, and for each
// provider how it signs in and what is set up already. Onboarding's sign-in step can show it too.
import { type KeyboardEvent, useState } from "react";
import type { ProviderSummary, SignInMethod } from "../../shared/models.ts";
import { useT } from "../i18n.tsx";

type Filter = "all" | "account" | "api_key";

/** A picked provider; a null method means "ask how", under All for a provider that offers both. */
export interface ProviderPick {
	providerId: string;
	method: SignInMethod | null;
}

export function ProviderPicker({
	providers,
	picked,
	onPick,
	onSubmit,
}: {
	providers: ProviderSummary[];
	picked: ProviderPick | null;
	onPick: (pick: ProviderPick) => void;
	/** Enter or a double click: continue with the picked provider. */
	onSubmit: (pick: ProviderPick) => void;
}) {
	const t = useT();
	const [filter, setFilter] = useState<Filter>("all");
	const [query, setQuery] = useState("");
	const needle = query.trim().toLowerCase();
	const shown = providers.filter(
		(provider) =>
			(filter === "all" || (filter === "account" ? provider.account : provider.apiKey)) &&
			`${provider.name} ${provider.id}`.toLowerCase().includes(needle),
	);
	const pickOf = (provider: ProviderSummary): ProviderPick => ({
		providerId: provider.id,
		method: filter === "all" ? null : filter === "account" ? "oauth" : "api_key",
	});

	const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
		if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
		const provider = shown.find(({ id }) => id === picked?.providerId) ?? shown[0];
		if (provider) onSubmit(pickOf(provider));
	};

	return (
		<>
			<fieldset className="seg" aria-label={t("signIn.filter")}>
				{(["all", "account", "api_key"] as const).map((value) => (
					<button type="button" key={value} aria-pressed={filter === value} onClick={() => setFilter(value)}>
						{t(value === "all" ? "signIn.all" : value === "account" ? "signIn.withAccount" : "signIn.withKey")}
					</button>
				))}
			</fieldset>
			<input
				className="input"
				data-autofocus
				aria-label={t("signIn.search")}
				placeholder={t("signIn.search")}
				value={query}
				onChange={(event) => setQuery(event.target.value)}
				onKeyDown={onKeyDown}
			/>
			<div className="pick-list" role="listbox" aria-label={t("signIn.providers")}>
				{shown.length === 0 && <p className="xs faint">{t("signIn.noProviders")}</p>}
				{shown.map((provider) => (
					<button
						type="button"
						key={provider.id}
						role="option"
						aria-selected={picked?.providerId === provider.id}
						className="opt"
						onClick={() => onPick(pickOf(provider))}
						onDoubleClick={() => onSubmit(pickOf(provider))}
					>
						<span className="grow b ell">{provider.name}</span>
						{provider.account && filter !== "api_key" && (
							<span className="badge">
								{t(provider.account.subscription ? "signIn.subscription" : "signIn.account")}
							</span>
						)}
						{provider.apiKey && filter !== "account" && (
							<span className="badge">
								{provider.apiKey.kind === "login" ? t("signIn.apiKey") : provider.apiKey.name}
							</span>
						)}
						<ProviderStatusText provider={provider} />
					</button>
				))}
			</div>
		</>
	);
}

function ProviderStatusText({ provider }: { provider: ProviderSummary }) {
	const t = useT();
	switch (provider.status.kind) {
		case "none":
			return null;
		case "signed-in":
			return <span className="xs ok">{t("signIn.statusSignedIn")}</span>;
		case "stored-key":
			return <span className="xs ok">{t("signIn.statusStored")}</span>;
		case "environment":
			return <span className="xs ok">{t("signIn.statusEnvironment")}</span>;
		case "models-json":
			return <span className="xs ok">{t("signIn.statusModelsJson")}</span>;
	}
}
