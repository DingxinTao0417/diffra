// The extension UI context desktop sessions bind (mode "desktop"). The decision area comes in S4: until
// then a request that waits for an answer is cancelled at once and says so in the transcript. Terminal-only
// UI (custom components, widgets, footer, editor components) is ignored, as in RPC mode.
import { type ExtensionUIContext, theme } from "@diffra-ai/cli";
import type { NoticeLevel } from "../shared/session.ts";

/** Where the bridge reports what extensions asked for. */
export interface UIBridgeTarget {
	/** An extension asked a question the desktop cannot answer yet; `title` is what it asked. */
	cancelled(title: string): void;
	notify(message: string, level: NoticeLevel): void;
}

/** Returns the UI context for one hosted session. */
export function createDesktopUIContext(target: UIBridgeTarget): ExtensionUIContext {
	return {
		select: async (title) => {
			target.cancelled(title);
			return undefined;
		},
		confirm: async (title) => {
			target.cancelled(title);
			return false;
		},
		input: async (title) => {
			target.cancelled(title);
			return undefined;
		},
		editor: async (title) => {
			target.cancelled(title);
			return undefined;
		},
		notify: (message, type) => target.notify(message, type ?? "info"),
		onTerminalInput: () => () => {},
		setStatus: () => {},
		setWorkingMessage: () => {},
		setWorkingVisible: () => {},
		setWorkingIndicator: () => {},
		setHiddenThinkingLabel: () => {},
		setWidget: () => {},
		setFooter: () => {},
		setHeader: () => {},
		setTitle: () => {},
		// Documented for desktop mode: custom() resolves to undefined, as in RPC mode.
		custom: async () => undefined as never,
		pasteToEditor: () => {},
		setEditorText: () => {},
		getEditorText: () => "",
		addAutocompleteProvider: () => {},
		setEditorComponent: () => {},
		getEditorComponent: () => undefined,
		// Extensions format status text with the terminal theme; the desktop ignores that text in S1.
		get theme() {
			return theme;
		},
		getAllThemes: () => [],
		getTheme: () => undefined,
		setTheme: () => ({ success: false, error: "Diffra Desktop does not use terminal themes." }),
		getToolsExpanded: () => false,
		setToolsExpanded: () => {},
	};
}
