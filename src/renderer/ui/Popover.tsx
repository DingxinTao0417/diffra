// A floating panel next to what opened it, such as a menu or a picker: it stays inside the window, and a
// click outside it, Escape, or the window losing focus closes it.
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useOverlay } from "./overlay.ts";

/**
 * Where a popover opens: under or over an element, its left edge on the element's, or its right edge with
 * `align: "end"`; or at a point (a right click). Under or over is the side to try first: a popover that does not
 * fit there opens on the other side when it fits that one.
 */
export type PopoverAnchor =
	| { kind: "below"; rect: DOMRect; align?: "end" }
	| { kind: "above"; rect: DOMRect; align?: "end" }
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
			const fits = (top: number) => top >= MARGIN && top + height <= window.innerHeight - MARGIN;
			const sides = (rect: DOMRect, first: "below" | "above") => {
				const below = rect.bottom + 4;
				const above = rect.top - height - 4;
				const [wanted, other] = first === "below" ? [below, above] : [above, below];
				return fits(wanted) || !fits(other) ? wanted : other;
			};
			const wanted =
				anchor.kind === "point"
					? { left: anchor.x, top: anchor.y }
					: {
							left: anchor.align === "end" ? anchor.rect.right - width : anchor.rect.left,
							top: sides(anchor.rect, anchor.kind),
						};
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
