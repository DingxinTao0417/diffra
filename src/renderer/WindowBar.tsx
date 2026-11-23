// The window bar: sidebar toggle and history on the left; on Windows also File, Edit, View and Help.
// Windows draws minimize, maximize and close over its right end; macOS keeps the traffic lights left.
import { ArrowLeft, ArrowRight, PanelLeft } from "lucide-react";
import type { MouseEvent } from "react";
import type { Platform, RequestParams, WindowState } from "../shared/ipc.ts";
import type { StringKey } from "../shared/strings.ts";
import { useT } from "./i18n.tsx";

type TopMenu = RequestParams<"app.menu">["menu"];

const MENUS: readonly { menu: TopMenu; label: StringKey }[] = [
	{ menu: "file", label: "menu.file" },
	{ menu: "edit", label: "menu.edit" },
	{ menu: "view", label: "menu.view" },
	{ menu: "help", label: "menu.help" },
];

/** Back and forward are disabled when undefined; a window without a sidebar has no toggle. */
export function WindowBar({
	platform,
	windowState,
	onToggleSidebar,
	onBack,
	onForward,
}: {
	platform: Platform;
	windowState: WindowState;
	onToggleSidebar?: () => void;
	onBack?: () => void;
	onForward?: () => void;
}) {
	const t = useT();
	const classes = ["winbar", `platform-${platform}`];
	if (!windowState.focused) classes.push("unfocused");
	if (windowState.fullscreen) classes.push("fullscreen");

	const openMenu = (menu: TopMenu) => (event: MouseEvent<HTMLButtonElement>) => {
		const { left, bottom } = event.currentTarget.getBoundingClientRect();
		window.diffra
			.request("app.menu", { menu, x: left, y: bottom })
			.then((response) => {
				if (response.kind === "error") console.error(`app.menu failed: ${response.message}`);
			})
			.catch((error: unknown) => console.error("app.menu failed", error));
	};

	return (
		<header className={classes.join(" ")}>
			{onToggleSidebar && (
				<button type="button" className="bar-icon" aria-label={t("bar.toggleSidebar")} onClick={onToggleSidebar}>
					<PanelLeft size={16} strokeWidth={1.6} />
				</button>
			)}
			<button type="button" className="bar-icon" aria-label={t("bar.back")} disabled={!onBack} onClick={onBack}>
				<ArrowLeft size={16} strokeWidth={1.6} />
			</button>
			<button
				type="button"
				className="bar-icon"
				aria-label={t("bar.forward")}
				disabled={!onForward}
				onClick={onForward}
			>
				<ArrowRight size={16} strokeWidth={1.6} />
			</button>
			{platform === "win32" && (
				<nav className="bar-menus" aria-label={t("bar.menu")}>
					{MENUS.map(({ menu, label }) => (
						<button type="button" key={menu} onClick={openMenu(menu)}>
							{t(label)}
						</button>
					))}
				</nav>
			)}
		</header>
	);
}
