// Completion in the composer: `/` at the start of a message lists commands in groups (Recommended, Built-in,
// Skills, Prompt templates, Extension commands) that scroll, `@` before a path lists the files and folders of the
// session's folder. The arrow keys move, Tab picks and Esc closes; picking puts the command
// or the path into the message. As in the CLI's editor, Enter on a command picks it and sends the message, and
// Enter on a path picks it.
import {
	ClipboardCopy,
	CopyPlus,
	Download,
	FoldVertical,
	GitFork,
	Info,
	ListTodo,
	type LucideIcon,
	PencilLine,
	SquarePen,
	Target,
} from "lucide-react";
import { type KeyboardEvent, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { FileHit } from "../../shared/ipc.ts";
import type { StringKey } from "../../shared/strings.ts";
import { useT } from "../i18n.tsx";
import { type CommandOption, optionName } from "./commands.ts";

/** Where the composer's completions come from; keep one object per session, not one per render. */
export interface CompletionSource {
	commands: () => Promise<CommandOption[]>;
	files: (query: string) => Promise<FileHit[]>;
}

/** A text and the caret in it. */
export interface Edit {
	text: string;
	caret: number;
}

/** What a key did to an open list: moved or closed it, or picked an option, which may send the message. */
export type CompletionKey = { kind: "handled" } | { kind: "picked"; edit: Edit; send: boolean };

type Trigger = { kind: "command"; query: string } | { kind: "file"; query: string; start: number };
type CommandGroup = "recommended" | "builtin" | "skill" | "prompt" | "extension";
type Option = { kind: "command"; option: CommandOption; group: CommandGroup } | { kind: "file"; hit: FileHit };

// The groups in the list's order, with their titles; files are listed without groups, limited by main.
const GROUPS: Array<{ group: CommandGroup; title: StringKey }> = [
	{ group: "recommended", title: "composer.groupRecommended" },
	{ group: "builtin", title: "composer.groupBuiltin" },
	{ group: "skill", title: "composer.groupSkills" },
	{ group: "prompt", title: "composer.groupPrompts" },
	{ group: "extension", title: "composer.groupExtensions" },
];
// Listed first while nothing is typed after `/`, in this order, where the session has them (a decided set).
const RECOMMENDED = ["plan", "goal", "compact"];
// The built-in commands' icons: the desktop's own, and the built-in extensions' that the list recommends.
const COMMAND_ICONS: Record<string, LucideIcon> = {
	compact: FoldVertical,
	fork: GitFork,
	clone: CopyPlus,
	copy: ClipboardCopy,
	name: PencilLine,
	export: Download,
	session: Info,
	new: SquarePen,
	plan: ListTodo,
	goal: Target,
};
// Typing waits this long before asking main for files.
const FILES_DELAY_MS = 80;

/** The completion state for the composer's text and caret; `keyDown` returns the edit a picked option makes. */
export function useCompletion(source: CompletionSource | null, edit: Edit) {
	const trigger = source ? findTrigger(edit) : null;
	const key = trigger ? `${trigger.kind}:${trigger.query}` : null;
	const [options, setOptions] = useState<Option[]>([]);
	const [active, setActive] = useState(0);
	const [dismissed, setDismissed] = useState<string | null>(null);
	// The commands are asked for each time the `/` list opens and kept while it stays open, so a session that reloaded
	// its resources lists its new skills and templates without one request per key.
	const commands = useRef<{ source: CompletionSource; list: Promise<CommandOption[]> } | null>(null);

	const kind = trigger?.kind ?? null;
	const query = trigger?.query ?? "";

	useEffect(() => {
		setActive(0);
		if (kind !== "command") commands.current = null;
		if (!source || !kind) {
			setOptions([]);
			return;
		}
		let current = true;
		const show = (found: Option[]) => {
			if (current) setOptions(found);
		};
		const report = (error: unknown) => console.error("Completion failed", error);
		if (kind === "command") {
			if (commands.current?.source !== source) commands.current = { source, list: source.commands() };
			commands.current.list.then((all) => show(matchCommands(all, query))).catch(report);
			return () => {
				current = false;
			};
		}
		const timer = setTimeout(() => {
			source
				.files(query)
				.then((hits) => show(hits.map((hit) => ({ kind: "file", hit }))))
				.catch(report);
		}, FILES_DELAY_MS);
		return () => {
			current = false;
			clearTimeout(timer);
		};
	}, [source, kind, query]);

	const open = trigger !== null && options.length > 0 && dismissed !== key;
	const pick = (option: Option): Edit => (trigger ? apply(edit, trigger, option) : edit);
	return {
		open,
		options: open ? options : [],
		active,
		pick,
		/** Handles the keys of an open list; null leaves the key to the message box. */
		keyDown(event: KeyboardEvent<HTMLTextAreaElement>): CompletionKey | null {
			if (!open) return null;
			if (event.key === "ArrowDown" || event.key === "ArrowUp") {
				event.preventDefault();
				const step = event.key === "ArrowDown" ? 1 : -1;
				setActive((index) => (index + step + options.length) % options.length);
				return { kind: "handled" };
			}
			if (event.key === "Escape") {
				event.preventDefault();
				setDismissed(key);
				return { kind: "handled" };
			}
			const option = options[active];
			if ((event.key === "Enter" || event.key === "Tab") && !event.nativeEvent.isComposing && option) {
				event.preventDefault();
				const send = event.key === "Enter" && option.kind === "command" && !event.shiftKey;
				return { kind: "picked", edit: pick(option), send };
			}
			return null;
		},
	};
}

/** The list above the message box. */
export function CompletionList({
	completion,
	onPick,
}: {
	completion: ReturnType<typeof useCompletion>;
	onPick: (edit: Edit) => void;
}) {
	const t = useT();
	const list = useRef<HTMLDivElement>(null);
	// The arrow keys move through every group; the active option scrolls into view under its group's title.
	// biome-ignore lint/correctness/useExhaustiveDependencies: the active option or the options changed, so the list scrolls
	useLayoutEffect(() => {
		list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
	}, [completion.active, completion.options]);
	if (!completion.open) return null;
	const row = (option: Option, index: number) => (
		<button
			type="button"
			key={option.kind === "command" ? `${option.group}/${optionName(option.option)}` : option.hit.path}
			role="option"
			aria-selected={index === completion.active}
			className={index === completion.active ? "pop-i on" : "pop-i"}
			// Keeps the focus in the message box.
			onMouseDown={(event) => event.preventDefault()}
			onClick={() => onPick(completion.pick(option))}
		>
			{option.kind === "command" ? <CommandRow option={option.option} /> : <FileRow hit={option.hit} />}
		</button>
	);
	const indexed = completion.options.map((option, index) => ({ option, index }));
	return (
		<div ref={list} className="pop complete" role="listbox" aria-label={t("composer.completion")}>
			{completion.options[0]?.kind === "file"
				? indexed.map(({ option, index }) => row(option, index))
				: GROUPS.map(({ group, title }) => {
						const members = indexed.filter(({ option }) => option.kind === "command" && option.group === group);
						return (
							members.length > 0 && (
								<fieldset key={group} className="complete-g" aria-label={t(title)}>
									<div className="complete-h" aria-hidden="true">
										{t(title)}
									</div>
									{members.map(({ option, index }) => row(option, index))}
								</fieldset>
							)
						);
					})}
		</div>
	);
}

function CommandRow({ option }: { option: CommandOption }) {
	const t = useT();
	const description = option.kind === "desktop" ? t(option.description) : option.command.description;
	const hint = option.kind === "desktop" ? option.hint : option.command.hint;
	const Icon =
		option.kind === "session" && option.command.source !== "extension" ? null : COMMAND_ICONS[optionName(option)];
	return (
		<>
			{Icon && <Icon className="complete-ic" size={15} strokeWidth={1.8} aria-hidden="true" />}
			<span className="mono b">/{optionName(option)}</span>
			<span className="muted grow ell">{description}</span>
			{hint && <span className="faint xs mono">{hint}</span>}
			{option.kind === "session" && option.command.source !== "extension" && (
				<span className="badge">
					{t(option.command.source === "skill" ? "composer.sourceSkill" : "composer.sourcePrompt")}
				</span>
			)}
		</>
	);
}

function FileRow({ hit }: { hit: FileHit }) {
	const t = useT();
	return (
		<>
			<span className="mono grow ell">{hit.path}</span>
			{hit.folder && <span className="faint xs">{t("composer.folder")}</span>}
		</>
	);
}

function findTrigger({ text, caret }: Edit): Trigger | null {
	const before = text.slice(0, caret);
	const command = /^\/(\S*)$/.exec(before);
	if (command) return { kind: "command", query: command[1] ?? "" };
	const file = /(?:^|\s)@(\S*)$/.exec(before);
	if (file) return { kind: "file", query: file[1] ?? "", start: before.length - (file[1] ?? "").length - 1 };
	return null;
}

// Names that start with the query first, then those that contain it.
function matchCommands(all: CommandOption[], query: string): Option[] {
	const lower = query.toLowerCase();
	const starts = all.filter((option) => optionName(option).toLowerCase().startsWith(lower));
	const contains = all.filter(
		(option) =>
			!optionName(option).toLowerCase().startsWith(lower) && optionName(option).toLowerCase().includes(lower),
	);
	const ranked = [...starts, ...contains];
	// The recommended ones lead an empty query and are not listed again in their own group; a typed query finds them
	// where they belong.
	const recommended =
		query === "" ? RECOMMENDED.flatMap((name) => ranked.filter((option) => optionName(option) === name)) : [];
	const options: Option[] = [
		...recommended.map((option): Option => ({ kind: "command", option, group: "recommended" })),
		...ranked
			.filter((option) => !recommended.includes(option))
			.map((option): Option => ({ kind: "command", option, group: groupOf(option) })),
	];
	const order = (option: Option) =>
		GROUPS.findIndex(({ group }) => option.kind === "command" && option.group === group);
	return options.sort((a, b) => order(a) - order(b));
}

function groupOf(option: CommandOption): CommandGroup {
	return option.kind === "desktop" ? "builtin" : option.command.source;
}

// The picked option replaces the word at the caret: a command and a space, a file and a space, or a folder
// with nothing after it, so typing goes on inside it.
function apply({ text, caret }: Edit, trigger: Trigger, option: Option): Edit {
	const after = text.slice(caret);
	const rest = after.slice(/^\S*/.exec(after)?.[0].length ?? 0);
	if (option.kind === "command") {
		const name = optionName(option.option);
		return { text: `/${name} ${rest.trimStart()}`, caret: name.length + 2 };
	}
	const start = trigger.kind === "file" ? trigger.start : caret;
	const path = /\s/.test(option.hit.path) ? `"${option.hit.path}"` : option.hit.path;
	const inserted = `@${path}${option.hit.folder ? "" : " "}`;
	return { text: `${text.slice(0, start)}${inserted}${rest.trimStart()}`, caret: start + inserted.length };
}
