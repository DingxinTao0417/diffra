// Loads what the app needs from main (version, platform, language, window state) and shows the shell, or, in
// a window a panel was popped out into, the panel.
import { useEffect, useState } from "react";
import type { AppInfo, WindowState } from "../shared/ipc.ts";
import { LanguageProvider } from "./i18n.tsx";
import { PanelWindow } from "./PanelWindow.tsx";
import { Shell } from "./Shell.tsx";

export function App() {
	const [info, setInfo] = useState<AppInfo | null>(null);
	const [windowState, setWindowState] = useState<WindowState>({ focused: true, fullscreen: false });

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
	return (
		<LanguageProvider language={info.language}>
			{shown.kind === "panel" ? (
				<PanelWindow info={info} windowState={windowState} sessionId={shown.sessionId} />
			) : (
				<Shell
					info={info}
					windowState={windowState}
					sessionOnly={shown.kind === "session" ? shown.sessionId : null}
				/>
			)}
		</LanguageProvider>
	);
}

// A session window's address ends in #session=<id>, a popped-out panel's in #panel=<id>.
function windowKind(): { kind: "main" } | { kind: "session" | "panel"; sessionId: string } {
	const match = /^#(session|panel)=(.+)$/.exec(window.location.hash);
	if (!match?.[2]) return { kind: "main" };
	return { kind: match[1] === "panel" ? "panel" : "session", sessionId: decodeURIComponent(match[2]) };
}
