// The parts settings pages are built from: a page's frame and header, sections, rows with their label and help,
// segmented choices, switches and fields that save when left, the same for a CLI setting, and scrolling to the field
// a search result named.
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import type { ScopedSetting } from "../../shared/settings.ts";
import type { SettingsProject } from "../../shared/settings-project.ts";
import { useT } from "../i18n.tsx";

/** The CLI scope a shared setting is read from; Settings currently uses the user scope. */
export type Scope = "user" | "project";

/** What every settings page gets: the project context for project-specific pages, and a field to scroll to. */
export interface PageProps {
	project: SettingsProject | null;
	field: string | undefined;
}

/**
 * Loads a page's data, and again whenever `load` changes (callers make it with `useCallback` over what it reads);
 * `reload` reads it again, as after a change, and `fail` shows an error.
 */
export function usePageData<T>(load: () => Promise<T>): {
	data: T | null;
	error: string | null;
	reload: () => void;
	fail: (failure: unknown) => void;
} {
	const [data, setData] = useState<T | null>(null);
	const [error, setError] = useState<string | null>(null);
	const generation = useRef(0);
	const fail = useCallback(
		(failure: unknown) => setError(failure instanceof Error ? failure.message : String(failure)),
		[],
	);
	const reload = useCallback(() => {
		const current = ++generation.current;
		load()
			.then((value) => {
				if (current !== generation.current) return;
				setData(value);
				setError(null);
			})
			.catch((failure: unknown) => {
				if (current === generation.current) fail(failure);
			});
	}, [load, fail]);
	useEffect(() => reload(), [reload]);
	return { data, error, reload, fail };
}

/** Scrolls the field a search result named into view and marks it for a moment, once the page shows it. */
export function useFieldFocus(field: string | undefined, ready: boolean): void {
	useEffect(() => {
		if (!field || !ready) return;
		const row = document.getElementById(`setting-${field}`);
		if (!row) return;
		const disclosure = row.closest("details");
		if (disclosure instanceof HTMLDetailsElement) disclosure.open = true;
		row.scrollIntoView({ block: "center" });
		row.classList.add("found");
		const timer = setTimeout(() => row.classList.remove("found"), 2000);
		return () => {
			clearTimeout(timer);
			row.classList.remove("found");
		};
	}, [field, ready]);
}

/** A settings page: its scrolling frame, centered content column and error. */
export function Page({
	error,
	wide = false,
	children,
}: {
	error?: string | null;
	wide?: boolean;
	children: ReactNode;
}) {
	return (
		<div className="page-scroll">
			<div className={wide ? "page wide" : "page"}>
				{error && <p className="note err">{error}</p>}
				{children}
			</div>
		</div>
	);
}

/** The title, description and actions every settings page shares. */
export function PageHeader({
	title,
	description,
	actions,
}: {
	title: string;
	description?: string;
	actions?: ReactNode;
}) {
	return (
		<header className="page-head">
			<div className="grow">
				<h1 className="h1">{title}</h1>
				{description && <p className="muted sm page-description">{description}</p>}
			</div>
			{actions && <div className="page-actions">{actions}</div>}
		</header>
	);
}

/** A titled group of settings with one consistent gap to its content. */
export function SettingsSection({
	title,
	description,
	actions,
	id,
	children,
}: {
	title: string;
	description?: string;
	actions?: ReactNode;
	id?: string;
	children: ReactNode;
}) {
	return (
		<section className="settings-section" id={id} aria-label={title}>
			<div className="section-head">
				<div className="grow">
					<h2 className="h2">{title}</h2>
					{description && <p className="muted xs">{description}</p>}
				</div>
				{actions && <div className="row wrap g8">{actions}</div>}
			</div>
			{children}
		</section>
	);
}

/** Advanced settings stay available to search, but do not crowd the common settings. */
export function AdvancedSection({
	title,
	description,
	children,
}: {
	title: string;
	description?: string;
	children: ReactNode;
}) {
	return (
		<details className="advanced">
			<summary>
				<span className="caret" aria-hidden="true">
					›
				</span>
				<span className="b">{title}</span>
				{description && <span className="muted xs advanced-hint">{description}</span>}
			</summary>
			<div className="advanced-body">{children}</div>
		</details>
	);
}

/** A setting's row: label and help on the left, its controls on the right; dimmed when it can't be changed here. */
export function SettingRow({
	id,
	label,
	help,
	readOnly,
	top,
	children,
}: {
	id?: string;
	label: string;
	help?: string;
	readOnly?: boolean;
	top?: boolean;
	children: ReactNode;
}) {
	return (
		<div
			id={id ? `setting-${id}` : undefined}
			className={["set-row", top && "top", readOnly && "ro"].filter(Boolean).join(" ")}
		>
			<div className="grow">
				<div className="b">{label}</div>
				{help && <div className="help">{help}</div>}
			</div>
			{children}
		</div>
	);
}

/** Segmented choices; without `onChange` they only show the value. */
export function Choice<T extends string | number>({
	label,
	value,
	options,
	onChange,
}: {
	label: string;
	value: T | null;
	options: ReadonlyArray<{ value: T; label: string }>;
	onChange?: (value: T) => void;
}) {
	return (
		<fieldset className="seg" aria-label={label}>
			{options.map((option) => (
				<button
					type="button"
					key={String(option.value)}
					aria-pressed={value === option.value}
					disabled={!onChange}
					onClick={() => onChange?.(option.value)}
				>
					{option.label}
				</button>
			))}
		</fieldset>
	);
}

/** A switch; without `onChange` it only shows the value. */
export function Toggle({
	label,
	checked,
	onChange,
}: {
	label: string;
	checked: boolean;
	onChange?: (checked: boolean) => void;
}) {
	return (
		<button
			type="button"
			className="sw"
			role="switch"
			aria-checked={checked}
			aria-label={label}
			disabled={!onChange}
			onClick={() => onChange?.(!checked)}
		/>
	);
}

/** A text field that saves when it loses focus or on Enter; read-only without `onSave`. */
export function TextField({
	label,
	value,
	placeholder,
	onSave,
	className = "input mid",
}: {
	label: string;
	value: string;
	placeholder?: string;
	onSave?: (text: string) => void;
	className?: string;
}) {
	const [text, setText] = useState(value);
	useEffect(() => setText(value), [value]);
	const save = () => {
		if (text !== value) onSave?.(text);
	};
	return (
		<input
			className={className}
			aria-label={label}
			placeholder={placeholder}
			value={text}
			readOnly={!onSave}
			onChange={(event) => setText(event.target.value)}
			onBlur={save}
			onKeyDown={(event) => {
				if (event.key === "Enter") save();
			}}
		/>
	);
}

/** What a CLI setting shows in a scope: the project's own value there, else the user's (or the CLI's default). */
export function scopedValue<T>(setting: ScopedSetting<T>, scope: Scope): T | null {
	return scope === "project" ? setting.project : setting.value;
}

/** "Not set here · user: …" next to a project setting the project's file leaves out; `shown` is the user's value. */
export function Inherits({ shown }: { shown: string | null | undefined }) {
	const t = useT();
	if (shown === undefined) return null;
	return (
		<span className="xs faint">
			{shown === null ? t("settings.notSetHere") : t("settings.inherits", { value: shown })}
		</span>
	);
}

/**
 * Segmented choices for a CLI setting: changeable in the user's scope when it has a setter, else shown. `fallback` is
 * the CLI's documented default for a setting the SDK has no getter for.
 */
export function SharedChoice<T extends string | number>({
	setting,
	scope,
	label,
	options,
	onChange,
	fallback = null,
}: {
	setting: ScopedSetting<T>;
	scope: Scope;
	label: string;
	options: ReadonlyArray<{ value: T; label: string }>;
	onChange?: (value: T) => void;
	fallback?: T | null;
}) {
	const user = setting.value ?? fallback;
	const labelOf = (value: T) => options.find((option) => option.value === value)?.label ?? String(value);
	return (
		<>
			<Choice
				label={label}
				value={scope === "project" ? setting.project : user}
				options={options}
				onChange={scope === "user" ? onChange : undefined}
			/>
			<Inherits
				shown={scope === "project" && setting.project === null ? (user === null ? null : labelOf(user)) : undefined}
			/>
		</>
	);
}

/** A switch for a CLI setting, as `SharedChoice` does; `invert` shows a "skip" setting as its opposite. */
export function SharedToggle({
	setting,
	scope,
	label,
	onChange,
	invert = false,
	fallback = false,
}: {
	setting: ScopedSetting<boolean>;
	scope: Scope;
	label: string;
	onChange?: (checked: boolean) => void;
	invert?: boolean;
	fallback?: boolean;
}) {
	const t = useT();
	const shown = (value: boolean | null) => (value ?? fallback) !== invert;
	return (
		<>
			<Toggle
				label={label}
				checked={shown(scopedValue(setting, scope))}
				onChange={scope === "user" && onChange ? (checked) => onChange(checked !== invert) : undefined}
			/>
			<Inherits
				shown={
					scope === "project" && setting.project === null
						? t(shown(setting.value) ? "general.on" : "general.off")
						: undefined
				}
			/>
		</>
	);
}

/** A text or number field for a CLI setting, as `SharedChoice` does; empty when the scope leaves it unset. */
export function SharedText({
	setting,
	scope,
	label,
	placeholder,
	onSave,
	className,
}: {
	setting: ScopedSetting<string | number>;
	scope: Scope;
	label: string;
	placeholder?: string;
	onSave?: (text: string) => void;
	className?: string;
}) {
	const value = scopedValue(setting, scope);
	return (
		<>
			<TextField
				label={label}
				value={value === null ? "" : String(value)}
				placeholder={placeholder}
				onSave={scope === "user" ? onSave : undefined}
				className={className}
			/>
			<Inherits
				shown={
					scope === "project" && setting.project === null
						? setting.value === null
							? null
							: String(setting.value)
						: undefined
				}
			/>
		</>
	);
}
