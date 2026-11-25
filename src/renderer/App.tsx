// Loads what the app needs from main (version, platform, language, window state) and shows the shell, or, in
// a window a panel was popped out into, the panel. The language, accent, fonts and density follow the desktop's
// settings as they change.
import { useEffect, useState } from "react";
import type { AppInfo, WindowState } from "../shared/ipc.ts";
import { SETTINGS_PAGES } from "../shared/settings.ts";
import type { View } from "./actions.tsx";
import { LanguageProvider } from "./i18n.tsx";
import { PanelWindow } from "./PanelWindow.tsx";
import { Shell } from "./Shell.tsx";
import { useDesktopSettings } from "./streams.ts";

export function App() {
	const [info, setInfo] = useState<AppInfo | null>(null);
	const [windowState, setWindowState] = useState<WindowState>({ focused: true, fullscreen: false });
	const settings = useDesktopSettings();

	// The look is set on the document, so the CSS variables it picks apply to everything, overlays included.
	useEffect(() => {
		if (!settings) return;
		const root = document.documentElement;
		root.dataset.accent = settings.accent;
		root.dataset.uiFont = settings.uiFont;
		root.dataset.codeFont = settings.codeFont;
		root.dataset.density = settings.density;
	}, [settings]);

	useEffect(() => {
		window.diffra
			.request("app.info", {})
			.then((response) => {
				if (response.kind === "ok") setInfo(response.value);
				else console.error(`app.info failed: ${response.message}`);
			})
			.catch((error: unknown) => console.error("app.info failed", error));
	}, []);

	useEffect(() => {
		let stop: (() => void) | undefined;
		let unmounted = false;
		window.diffra
			.subscribe("window", null, (update) =>
				setWindowState(update.kind === "snapshot" ? update.snapshot : update.event),
			)
			.then((unsubscribe) => {
				if (unmounted) unsubscribe();
				else stop = unsubscribe;
			})
			.catch((error: unknown) => console.error("window stream failed", error));
		return () => {
			unmounted = true;
			stop?.();
		};
	}, []);

	if (!info) return null;
	const shown = windowKind();
	const language = settings?.language ?? info.language;
	return (
		<LanguageProvider language={language}>
			{shown.kind === "panel" ? (
				<PanelWindow info={{ ...info, language }} windowState={windowState} sessionId={shown.sessionId} />
			) : (
				<Shell
					info={{ ...info, language }}
					windowState={windowState}
					sessionOnly={shown.kind === "session" ? shown.sessionId : null}
					start={shown.kind === "main" ? shown.start : null}
				/>
			)}
		</LanguageProvider>
	);
}

// A session window's address ends in #session=<id>, a popped-out panel's in #panel=<id>, and a main window opened at
// a settings page in #settings=<page>; the Extensions and MCP servers pages left Settings for the Extensions view, and
// SSH servers for the SSH view.
function windowKind(): { kind: "main"; start: View | null } | { kind: "session" | "panel"; sessionId: string } {
	const settings = /^#settings=(.+)$/.exec(window.location.hash)?.[1];
	if (settings === "extensions" || settings === "mcp") {
		return { kind: "main", start: { kind: "extensions", tab: settings === "mcp" ? "mcp" : "packages" } };
	}
	if (settings === "servers") return { kind: "main", start: { kind: "servers" } };
	if (settings) {
		const page = SETTINGS_PAGES.find((name) => name === settings);
		return { kind: "main", start: page ? { kind: "settings", page } : null };
	}
	const match = /^#(session|panel)=(.+)$/.exec(window.location.hash);
	if (!match?.[2]) return { kind: "main", start: null };
	return { kind: match[1] === "panel" ? "panel" : "session", sessionId: decodeURIComponent(match[2]) };
}
