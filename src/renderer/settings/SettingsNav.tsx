// The settings navigation that takes the sidebar's place: Back to sessions, a filter, and the pages by group.
// Pages that are not built yet stay listed, dimmed and disabled, so the frame reads as the canvas shows it.
import { useState } from "react";
import type { StringKey } from "../../shared/strings.ts";
import { type SettingsPage, useActions } from "../actions.tsx";
import { useT } from "../i18n.tsx";

const GROUPS: ReadonlyArray<{
	label: StringKey;
	pages: ReadonlyArray<{ page: SettingsPage | null; label: StringKey }>;
}> = [
	{
		label: "settings.groupApp",
		pages: [
			{ page: null, label: "settings.general" },
			{ page: null, label: "settings.appearance" },
			{ page: null, label: "settings.archived" },
		],
	},
	{
		label: "settings.groupAgent",
		pages: [
			{ page: "models", label: "settings.models" },
			{ page: "permissions", label: "settings.permissions" },
			{ page: null, label: "settings.trust" },
			{ page: null, label: "settings.subagents" },
			{ page: null, label: "settings.memory" },
			{ page: null, label: "settings.worktrees" },
		],
	},
	{
		label: "settings.groupCustomize",
		pages: [
			{ page: null, label: "settings.instructions" },
			{ page: null, label: "settings.extensions" },
			{ page: null, label: "settings.hooks" },
		],
	},
	{
		label: "settings.groupDiffra",
		pages: [
			{ page: null, label: "settings.about" },
			{ page: null, label: "settings.report" },
		],
	},
];

export function SettingsNav({ page, onBack }: { page: SettingsPage; onBack: () => void }) {
	const t = useT();
	const actions = useActions();
	const [filter, setFilter] = useState("");
	const needle = filter.trim().toLowerCase();
	return (
		<nav className="snav" aria-label={t("settings.label")}>
			<button type="button" className="snav-i back" onClick={onBack}>
				{t("settings.back")}
			</button>
			<input
				className="input"
				aria-label={t("settings.search")}
				placeholder={t("settings.search")}
				value={filter}
				onChange={(event) => setFilter(event.target.value)}
			/>
			{GROUPS.map((group) => {
				const pages = group.pages.filter((entry) => t(entry.label).toLowerCase().includes(needle));
				if (pages.length === 0) return null;
				return (
					<section key={group.label} className="col g4 snav-group" aria-label={t(group.label)}>
						<div className="eyebrow">{t(group.label)}</div>
						{pages.map((entry) => (
							<button
								type="button"
								key={entry.label}
								className={entry.page === page ? "snav-i on" : "snav-i"}
								aria-current={entry.page === page ? "page" : undefined}
								disabled={entry.page === null}
								title={entry.page === null ? t("settings.notBuilt") : undefined}
								onClick={() => {
									if (entry.page) actions.navigate({ kind: "settings", page: entry.page });
								}}
							>
								{t(entry.label)}
							</button>
						))}
					</section>
				);
			})}
		</nav>
	);
}
