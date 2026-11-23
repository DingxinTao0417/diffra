// Loads what the app needs from main (version, platform, language, window state) and shows the shell.
import { useEffect, useState } from "react";
import type { AppInfo, WindowState } from "../shared/ipc.ts";
import { LanguageProvider } from "./i18n.tsx";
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
	return (
		<LanguageProvider language={info.language}>
			<Shell info={info} windowState={windowState} sessionOnly={sessionInHash()} />
		</LanguageProvider>
	);
}

// A session window's address ends in #session=<id>.
function sessionInHash(): string | null {
	const match = /^#session=(.+)$/.exec(window.location.hash);
	return match?.[1] ? decodeURIComponent(match[1]) : null;
}
