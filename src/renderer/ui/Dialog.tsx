// A modal dialog over the window: focus moves into it and stays there, Escape and a click on the scrim
// cancel, and focus returns to where it was when the dialog closes.
import { type KeyboardEvent, type ReactNode, useEffect, useId, useRef } from "react";
import { createPortal } from "react-dom";
import { useOverlay } from "./overlay.ts";

const FOCUSABLE = "button:not(:disabled), input:not(:disabled), select, textarea, [tabindex]:not([tabindex='-1'])";

export function Dialog({
	title,
	eyebrow,
	subtitle,
	footer,
	wide,
	large,
	onClose,
	children,
}: {
	title: ReactNode;
	/** A small line above the title, such as the provider a sign-in step belongs to. */
	eyebrow?: string;
	subtitle?: ReactNode;
	footer?: ReactNode;
	wide?: boolean;
	/** As wide and tall as the window allows, for an image. */
	large?: boolean;
	onClose: () => void;
	children?: ReactNode;
}) {
	const titleId = useId();
	const box = useRef<HTMLDivElement>(null);
	const scrim = useRef<HTMLDivElement>(null);
	useOverlay();

	// A press on the scrim itself, outside the dialog, cancels it.
	useEffect(() => {
		const element = scrim.current;
		const onPress = (event: MouseEvent) => {
			if (event.target === element) onClose();
		};
		element?.addEventListener("mousedown", onPress);
		return () => element?.removeEventListener("mousedown", onPress);
	}, [onClose]);

	useEffect(() => {
		const before = document.activeElement;
		const first =
			box.current?.querySelector<HTMLElement>("[data-autofocus]") ??
			box.current?.querySelector<HTMLElement>(FOCUSABLE);
		first?.focus();
		return () => {
			if (before instanceof HTMLElement) before.focus();
		};
	}, []);

	const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
		if (event.key === "Escape") {
			event.stopPropagation();
			onClose();
			return;
		}
		if (event.key !== "Tab" || !box.current) return;
		const focusable = [...box.current.querySelectorAll<HTMLElement>(FOCUSABLE)];
		const first = focusable[0];
		const last = focusable.at(-1);
		if (event.shiftKey && document.activeElement === first) {
			event.preventDefault();
			last?.focus();
		} else if (!event.shiftKey && document.activeElement === last) {
			event.preventDefault();
			first?.focus();
		}
	};

	return createPortal(
		<div ref={scrim} className="scrim">
			<div
				ref={box}
				className={large ? "dialog large" : "dialog"}
				role="dialog"
				aria-modal="true"
				aria-labelledby={titleId}
				style={wide ? { maxWidth: 640 } : undefined}
				onKeyDown={onKeyDown}
			>
				<div className="dlg-h">
					{eyebrow && <span className="xs faint">{eyebrow}</span>}
					<h2 className="h2" id={titleId}>
						{title}
					</h2>
					{subtitle}
				</div>
				{children && <div className="dlg-b">{children}</div>}
				{footer && <div className="dlg-f">{footer}</div>}
			</div>
		</div>,
		document.body,
	);
}
