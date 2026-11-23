// Whether a menu, popover or dialog is open over the window. The Browser pane's page is a view of its own that the
// window draws above its page, so it would hide them: the pane takes the page off the window while one is open.
import { useEffect, useSyncExternalStore } from "react";

let open = 0;
const listeners = new Set<() => void>();

function changed(): void {
	for (const listener of listeners) listener();
}

/** Counts the calling menu or dialog as open over the window while it is mounted. */
export function useOverlay(): void {
	useEffect(() => {
		open += 1;
		changed();
		return () => {
			open -= 1;
			changed();
		};
	}, []);
}

/** Whether some menu or dialog is open over the window, as it changes. */
export function useOverlayOpen(): boolean {
	return useSyncExternalStore(
		(listener) => {
			listeners.add(listener);
			return () => listeners.delete(listener);
		},
		() => open > 0,
	);
}
