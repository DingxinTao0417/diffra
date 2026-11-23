// The settings navigation that takes the sidebar's place: Back to sessions, the search, and the pages by group.
// The search filters the pages by name and lists the fields of every page whose label or help holds the text; a
// field opens its page scrolled to it. A page that is not built stays listed, dimmed and disabled, so the frame
// reads as the canvas shows it.
import { useState } from "react";
import type { SettingsPage } from "../../shared/settings.ts";
import { searchFields } from "../../shared/settings-search.ts";
import type { StringKey } from "../../shared/strings.ts";
import { useActions } from "../actions.tsx";
import { useT } from "../i18n.tsx";

/** Each page's name in the navigation. */
export const PAGE_LABELS: Record<SettingsPage, StringKey> = {
	general: "settings.general",
	appearance: "settings.appearance",
	archived: "settings.archived",
	models: "settings.models",
	permissions: "settings.permissions",
	trust: "settings.trust",
	subagents: "settings.subagents",
	memory: "settings.memory",
	worktrees: "settings.worktrees",
	instructions: "settings.instructions",
	extensions: "settings.extensions",
	mcp: "extensions.mcp",
	hooks: "settings.hooks",
	about: "settings.about",
	report: "settings.report",
};

const GROUPS: ReadonlyArray<{
	label: StringKey;
	pages: ReadonlyArray<{ page: SettingsPage; label: StringKey } | { page: null; label: StringKey }>;
}> = [
	{
		label: "settings.groupApp",
		pages: [
			{ page: "general", label: "settings.general" },
			{ page: "appearance", label: "settings.appearance" },
			{ page: "archived", label: "settings.archived" },
		],
	},
	{
		label: "settings.groupAgent",
		pages: [
			{ page: "models", label: "settings.models" },
			{ page: "permissions", label: "settings.permissions" },
			{ page: "trust", label: "settings.trust" },
			{ page: "subagents", label: "settings.subagents" },
			{ page: "memory", label: "settings.memory" },
			{ page: "worktrees", label: "settings.worktrees" },
		],
	},
	{
		label: "settings.groupCustomize",
		pages: [
			{ page: "instructions", label: "settings.instructions" },
			{ page: "extensions", label: "settings.extensions" },
			{ page: "hooks", label: "settings.hooks" },
		],
	},
	{
		label: "settings.groupDiffra",
		pages: [
			{ page: "about", label: "settings.about" },
			{ page: "report", label: "settings.report" },
		],
	},
];

export function SettingsNav({ page, onBack }: { page: SettingsPage; onBack: () => void }) {
	const t = useT();
	const actions = useActions();
	const [filter, setFilter] = useState("");
	const needle = filter.trim().toLowerCase();
	const fields = searchFields(filter, t);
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
			{fields.length > 0 && (
				<section className="col g4 snav-group" aria-label={t("settings.searchResults")}>
					<div className="eyebrow">{t("settings.searchResults")}</div>
					{fields.map((field) => (
						<button
							type="button"
							key={`${field.page}/${field.id}`}
							className="snav-i snav-field"
							onClick={() => actions.navigate({ kind: "settings", page: field.page, field: field.id })}
						>
							<span className="ell">
								{t("settings.fieldIn", { field: t(field.label), page: t(PAGE_LABELS[field.page]) })}
							</span>
						</button>
					))}
				</section>
			)}
			{GROUPS.map((group) => {
				const pages = group.pages.filter((entry) => t(entry.label).toLowerCase().includes(needle));
				if (pages.length === 0) return null;
				return (
					<section key={group.label} className="col g4 snav-group" aria-label={t(group.label)}>
						<div className="eyebrow">{t(group.label)}</div>
						{pages.map((entry) => {
							// MCP servers is a tab of Extensions.
							const current = entry.page === page || (entry.page === "extensions" && page === "mcp");
							return (
								<button
									type="button"
									key={entry.label}
									className={current ? "snav-i on" : "snav-i"}
									aria-current={current ? "page" : undefined}
									disabled={entry.page === null}
									title={entry.page === null ? t("settings.notBuilt") : undefined}
									onClick={() => {
										if (entry.page) actions.navigate({ kind: "settings", page: entry.page });
									}}
								>
									{t(entry.label)}
								</button>
							);
						})}
					</section>
				);
			})}
			{needle !== "" &&
				fields.length === 0 &&
				!GROUPS.some((group) => group.pages.some((entry) => t(entry.label).toLowerCase().includes(needle))) && (
					<p className="xs faint snav-none">{t("settings.noMatch")}</p>
				)}
		</nav>
	);
}
