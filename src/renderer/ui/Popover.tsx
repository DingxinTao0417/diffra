// A floating panel next to what opened it, such as a menu or a picker: it stays inside the window, and a
// click outside it, Escape, or the window losing focus closes it.
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useOverlay } from "./overlay.ts";

/** Where a popover opens: under an element, or at a point (a right click). */
export type PopoverAnchor =
	| { kind: "below"; rect: DOMRect }
	| { kind: "above"; rect: DOMRect }
	| { kind: "point"; x: number; y: number };

const MARGIN = 8;

export function Popover({
	anchor,
	label,
	minWidth,
	className,
	onClose,
	children,
}: {
	anchor: PopoverAnchor;
	label: string;
	minWidth?: number;
	/** Added to the popover's own class, for a popover with its own size or layout. */
	className?: string;
	onClose: () => void;
	children: ReactNode;
}) {
	const box = useRef<HTMLDivElement>(null);
	const [position, setPosition] = useState<{ left: number; top: number } | null>(null);
	useOverlay();

	// Placed again when its content grows or shrinks, such as a list that arrives after it opened.
	useLayoutEffect(() => {
		const element = box.current;
		if (!element) return;
		const place = () => {
			const { width, height } = element.getBoundingClientRect();
			const wanted =
				anchor.kind === "point"
					? { left: anchor.x, top: anchor.y }
					: anchor.kind === "below"
						? { left: anchor.rect.left, top: anchor.rect.bottom + 4 }
						: { left: anchor.rect.left, top: anchor.rect.top - height - 4 };
			setPosition({
				left: Math.max(MARGIN, Math.min(wanted.left, window.innerWidth - width - MARGIN)),
				top: Math.max(MARGIN, Math.min(wanted.top, window.innerHeight - height - MARGIN)),
			});
		};
		place();
		const observer = new ResizeObserver(place);
		observer.observe(element);
		return () => observer.disconnect();
	}, [anchor]);

	useEffect(() => {
		const onPointer = (event: MouseEvent) => {
			if (event.target instanceof Node && !box.current?.contains(event.target)) onClose();
		};
		const onKey = (event: KeyboardEvent) => {
			if (event.key === "Escape") onClose();
		};
		document.addEventListener("mousedown", onPointer, true);
		document.addEventListener("keydown", onKey);
		window.addEventListener("blur", onClose);
		return () => {
			document.removeEventListener("mousedown", onPointer, true);
			document.removeEventListener("keydown", onKey);
			window.removeEventListener("blur", onClose);
		};
	}, [onClose]);

	return createPortal(
		<div
			ref={box}
			className={className ? `pop ${className}` : "pop"}
			role="dialog"
			aria-label={label}
			style={{
				left: position?.left ?? 0,
				top: position?.top ?? 0,
				minWidth,
				visibility: position ? "visible" : "hidden",
			}}
		>
			{children}
		</div>,
		document.body,
	);
}
