// Settings › Models & providers: the providers and their sign-ins, the model defaults, and custom providers.
// Opening it reads models.json and the credentials again, so changes made by hand or in the CLI show.
import { useEffect, useState } from "react";
import { useT } from "../i18n.tsx";
import { request } from "../request.ts";
import { useModels } from "../streams.ts";
import { CustomProvidersPanel } from "./CustomProvidersPanel.tsx";
import { Page, PageHeader, useFieldFocus } from "./controls.tsx";
import { DefaultsPanel } from "./DefaultsPanel.tsx";
import { ProvidersPanel } from "./ProvidersPanel.tsx";

type Tab = "providers" | "defaults" | "custom";

const TABS = [
	{ tab: "providers", label: "providers.tab" },
	{ tab: "defaults", label: "defaults.tab" },
	{ tab: "custom", label: "custom.tab" },
] as const;

/** `field` names a default to scroll to (from the settings search), which opens the Defaults tab. */
export function ModelsPage({ field }: { field: string | undefined }) {
	const t = useT();
	const snapshot = useModels();
	const [tab, setTab] = useState<Tab>(field ? "defaults" : "providers");
	useFieldFocus(field, snapshot !== null && (!field || tab === "defaults"));
	const [error, setError] = useState<string | null>(null);

	useEffect(() => {
		if (field) setTab("defaults");
	}, [field]);

	useEffect(() => {
		request("models.reload", {}).catch((failure: unknown) =>
			setError(failure instanceof Error ? failure.message : String(failure)),
		);
	}, []);

	return (
		<Page wide error={error}>
			<PageHeader
				title={t("settings.models")}
				description={t("settings.modelsDescription")}
				actions={
					<button type="button" className="btn sm primary" onClick={() => setTab("custom")}>
						{t("providers.addCustom")}
					</button>
				}
			/>
			<div className="tabs" role="tablist" aria-label={t("settings.models")}>
				{TABS.map((entry) => (
					<button
						type="button"
						key={entry.tab}
						role="tab"
						aria-selected={tab === entry.tab}
						className={tab === entry.tab ? "tab on" : "tab"}
						onClick={() => setTab(entry.tab)}
					>
						{t(entry.label)}
					</button>
				))}
			</div>
			{snapshot && (
				<div
					className="col g16"
					role="tabpanel"
					aria-label={t(TABS.find((entry) => entry.tab === tab)?.label ?? "providers.tab")}
				>
					{tab === "providers" && <ProvidersPanel providers={snapshot.providers} />}
					{tab === "defaults" && <DefaultsPanel defaults={snapshot.defaults} />}
					{tab === "custom" && <CustomProvidersPanel custom={snapshot.custom} error={snapshot.error} />}
				</div>
			)}
		</Page>
	);
}
