// A menu of actions in a popover: arrow keys move between items, Enter picks one, and picking closes it.
import type { LucideIcon } from "lucide-react";
import { type KeyboardEvent, useEffect, useRef } from "react";
import { Popover, type PopoverAnchor } from "./Popover.tsx";

/**
 * `icon` goes before the label; `hint` is a shortcut, shown as a key; `detail` is faint text, such as how many
 * entries a submenu has.
 * `checked` makes the item a check item (marked when true), such as a pane that is open; `selected` makes it one
 * of a set of choices, the chosen one highlighted and marked on its right, such as the Changes pane's scope.
 */
export type MenuEntry =
	| {
			kind: "item";
			icon?: LucideIcon;
			label: string;
			hint?: string;
			detail?: string;
			danger?: boolean;
			disabled?: boolean;
			checked?: boolean;
			selected?: boolean;
			onSelect: () => void;
	  }
	| { kind: "separator" };

const ITEMS =
	"[role=menuitem]:not(:disabled), [role=menuitemcheckbox]:not(:disabled), [role=menuitemradio]:not(:disabled)";

export function Menu({
	anchor,
	label,
	entries,
	onClose,
}: {
	anchor: PopoverAnchor;
	label: string;
	entries: MenuEntry[];
	onClose: () => void;
}) {
	const list = useRef<HTMLDivElement>(null);

	useEffect(() => {
		list.current?.querySelector<HTMLElement>(ITEMS)?.focus();
	}, []);

	const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
		if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
		event.preventDefault();
		const items = [...(list.current?.querySelectorAll<HTMLElement>(ITEMS) ?? [])];
		const index = items.indexOf(document.activeElement as HTMLElement);
		const next = event.key === "ArrowDown" ? index + 1 : index - 1;
		items[(next + items.length) % items.length]?.focus();
	};

	return (
		<Popover anchor={anchor} label={label} minWidth={220} onClose={onClose}>
			<div ref={list} role="menu" aria-label={label} tabIndex={-1} onKeyDown={onKeyDown}>
				{entries.map((entry, index) =>
					entry.kind === "separator" ? (
						// Separators have no identity of their own; their place in the menu is fixed.
						// biome-ignore lint/suspicious/noArrayIndexKey: see above
						<hr key={index} className="pop-sep" />
					) : (
						// biome-ignore lint/a11y/useAriaPropsSupportedByRole: aria-checked is set only on check and choice items
						<button
							type="button"
							key={entry.label}
							role={
								entry.checked !== undefined
									? "menuitemcheckbox"
									: entry.selected !== undefined
										? "menuitemradio"
										: "menuitem"
							}
							aria-checked={entry.checked ?? entry.selected}
							className={["pop-i", entry.danger && "danger", entry.selected && "on"].filter(Boolean).join(" ")}
							disabled={entry.disabled}
							onClick={() => {
								onClose();
								entry.onSelect();
							}}
						>
							{entry.checked !== undefined && (
								<span className="pop-check" aria-hidden="true">
									{entry.checked ? "✓" : ""}
								</span>
							)}
							{entry.icon && <entry.icon size={15} strokeWidth={1.7} aria-hidden="true" />}
							<span className="grow">{entry.label}</span>
							{entry.selected ? (
								<span className="accent" aria-hidden="true">
									✓
								</span>
							) : (
								entry.detail && <span className="faint xs">{entry.detail}</span>
							)}
							{entry.hint && <span className="kbd">{entry.hint}</span>}
						</button>
					),
				)}
			</div>
		</Popover>
	);
}
