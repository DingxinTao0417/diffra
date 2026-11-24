// What changed extensions tell the rest of the window: the Extensions view and its MCP servers tab read their data
// again after a write either of them made, instead of on every render.
import { useEffect, useRef } from "react";

const listeners = new Set<() => void>();

/** Says that packages, resource switches or MCP servers changed, once the write is done. */
export function extensionsChanged(): void {
	for (const listener of listeners) listener();
}

/** Calls `onChange` after every change `extensionsChanged` reports. */
export function useExtensionsChanged(onChange: () => void): void {
	const handler = useRef(onChange);
	handler.current = onChange;
	useEffect(() => {
		const listener = () => handler.current();
		listeners.add(listener);
		return () => {
			listeners.delete(listener);
		};
	}, []);
}
