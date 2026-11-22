// The window frame: window bar on top, sidebar and the inset main card below it.
import { useState } from "react";
import type { AppInfo, WindowState } from "../shared/ipc.ts";
import { useT } from "./i18n.tsx";
import { WindowBar } from "./WindowBar.tsx";

export function Shell({ info, windowState }: { info: AppInfo; windowState: WindowState }) {
	const t = useT();
	const [sidebarOpen, setSidebarOpen] = useState(true);
	return (
		<div className="app" lang={info.language}>
			<WindowBar
				platform={info.platform}
				windowState={windowState}
				onToggleSidebar={() => setSidebarOpen((open) => !open)}
			/>
			<div className="shell">
				{sidebarOpen && (
					<nav className="side" aria-label={t("sidebar.label")}>
						<div className="brand">
							<span className="logo" aria-hidden="true" />
							Diffra
						</div>
						<p className="side-empty">{t("sidebar.empty")}</p>
					</nav>
				)}
				<main className="card">
					<div className="home">
						<span className="logo logo-large" aria-hidden="true" />
						<h1>Diffra</h1>
						<p>{t("home.version", { version: info.version })}</p>
					</div>
				</main>
			</div>
		</div>
	);
}
