// A session's right panel: tabs for its open panes with the one it shows, ＋ to open more (with the panes later
// versions add, disabled), ⧉ to move it into a window of its own, and the pane itself. Its left edge drags to
// resize it; each pane keeps its own width. A pane Diffra opened has a dot on its tab until the user looks at it
// in a focused window. Main keeps the panel's state per session, so a popped-out panel and the session's window
// stay in step. The panes' shortcuts (Ctrl Shift D for Changes, Ctrl ` for Terminal, Ctrl Shift B for Browser, Ctrl
// Shift E for Files) open them in the session's windows.
import { type KeyboardEvent, type PointerEvent, useEffect, useState } from "react";
import type { SessionSummary, Workspace } from "../../shared/ipc.ts";
import {
	BUILT_PANES,
	type BuiltPane,
	MAX_PANE_WIDTH,
	MIN_PANE_WIDTH,
	PANES,
	type PaneKind,
} from "../../shared/panes.ts";
import type { SessionSnapshot } from "../../shared/session.ts";
import { useT } from "../i18n.tsx";
import { request } from "../request.ts";
import { useDesktopSettings } from "../streams.ts";
import { Menu } from "../ui/Menu.tsx";
import type { PopoverAnchor } from "../ui/Popover.tsx";
import { BrowserPane } from "./Browser.tsx";
import { ChangesPane } from "./Changes.tsx";
import { useChangesView } from "./changes-view.ts";
import { FilesPane } from "./Files.tsx";
import { Monitor } from "./Monitor.tsx";
import { PlanPane } from "./PlanPane.tsx";
import { PANE_INFO, shortcutText } from "./panes.ts";
import { SideTaskPane } from "./SideTask.tsx";
import { TerminalPane } from "./Terminal.tsx";

/** What panes ask of the window the panel is in. */
export interface PanelHost {
	report(error: unknown): void;
	/** Opens a subagent's view next to the panel; null in a popped-out panel, which has no transcript beside it. */
	openAgent: ((agentId: string) => void) | null;
	/** Puts text into the session's message box, such as a file the Files pane mentions. */
	mention(text: string): void;
}

/** What every pane gets. */
export interface PaneProps {
	sessionId: string;
	snapshot: SessionSnapshot;
	summary: SessionSummary | undefined;
	workspace: Workspace | undefined;
	host: PanelHost;
}

// The transcript next to a docked panel keeps at least this much room.
const CENTER_MIN_WIDTH = 360;
// Arrow keys on the panel's edge move it this many pixels.
const KEY_STEP = 16;

/** `placement` says whether the panel sits next to the transcript or fills a window of its own. */
export function Panel({ placement, ...props }: PaneProps & { placement: "docked" | "window" }) {
	const t = useT();
	const { sessionId, snapshot, host } = props;
	const panel = snapshot.panel;
	const active = panel.active;
	const settings = useDesktopSettings();
	const [menu, setMenu] = useState<PopoverAnchor | null>(null);
	// The width while the edge is dragged, until main has kept it.
	const [dragged, setDragged] = useState<number | null>(null);
	const focused = useWindowFocused();
	const unseen = active !== null && panel.unseen.includes(active);

	// The user looks at a pane Diffra opened once it shows in a focused window.
	useEffect(() => {
		if (active !== null && unseen && focused) request("panel.seen", { sessionId, pane: active }).catch(host.report);
	}, [active, unseen, focused, sessionId, host]);

	if (active === null) return null;
	const saved = settings?.paneWidths[active] ?? PANE_INFO[active].width;
	const width = dragged ?? saved;
	const keep = (value: number) => {
		request("panel.setWidth", { pane: active, width: value })
			.catch(host.report)
			.finally(() => setDragged(null));
	};
	const clamp = (value: number) =>
		Math.round(Math.max(MIN_PANE_WIDTH, Math.min(value, MAX_PANE_WIDTH, window.innerWidth - CENTER_MIN_WIDTH)));
	const drag = (event: PointerEvent<HTMLDivElement>) => {
		const edge = event.currentTarget;
		const startX = event.clientX;
		edge.setPointerCapture(event.pointerId);
		let last = width;
		const move = (moved: globalThis.PointerEvent) => {
			last = clamp(width + startX - moved.clientX);
			setDragged(last);
		};
		const up = () => {
			edge.removeEventListener("pointermove", move);
			edge.removeEventListener("lostpointercapture", up);
			keep(last);
		};
		edge.addEventListener("pointermove", move);
		// Lost when the button is released, and when the system cancels the drag.
		edge.addEventListener("lostpointercapture", up);
	};
	const nudge = (event: KeyboardEvent<HTMLDivElement>) => {
		if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
		event.preventDefault();
		const next = clamp(width + (event.key === "ArrowLeft" ? KEY_STEP : -KEY_STEP));
		setDragged(next);
		keep(next);
	};
	const open = (pane: BuiltPane) => request("panel.open", { sessionId, pane }).catch(host.report);
	const hasPlan = snapshot.items.some((item) => item.kind === "plan");

	return (
		<section
			className={placement === "docked" ? "pane" : "pane windowed"}
			aria-label={t("panel.label")}
			style={placement === "docked" ? { width } : undefined}
		>
			{placement === "docked" && (
				// biome-ignore lint/a11y/useSemanticElements: an <hr> cannot be dragged or take arrow keys
				<div
					className="pane-edge"
					role="separator"
					aria-orientation="vertical"
					aria-label={t("panel.resize")}
					aria-valuenow={width}
					aria-valuemin={MIN_PANE_WIDTH}
					aria-valuemax={MAX_PANE_WIDTH}
					tabIndex={0}
					onPointerDown={drag}
					onKeyDown={nudge}
				/>
			)}
			<div className="rtabs" role="tablist" aria-label={t("panel.tabs")}>
				{panel.panes.map((pane) => {
					const label = t(PANE_INFO[pane].label);
					return (
						<div key={pane} className={pane === active ? "ptab on" : "ptab"}>
							<button type="button" role="tab" aria-selected={pane === active} onClick={() => open(pane)}>
								{label}
								{pane === "changes" && <ChangesCount sessionId={sessionId} />}
								{panel.unseen.includes(pane) && (
									<span className="dot info" role="img" aria-label={t("panel.openedByDiffra")} />
								)}
							</button>
							{pane === active && (
								<button
									type="button"
									className="ptab-x"
									aria-label={t("panel.close", { pane: label })}
									onClick={() => request("panel.close", { sessionId, pane }).catch(host.report)}
								>
									×
								</button>
							)}
						</div>
					);
				})}
				<span className="sp" />
				<button
					type="button"
					className="btn ghost sm icon"
					aria-label={t("panel.add")}
					aria-haspopup="menu"
					onClick={(event) => setMenu({ kind: "below", rect: event.currentTarget.getBoundingClientRect() })}
				>
					＋
				</button>
				{placement === "docked" && (
					<button
						type="button"
						className="btn ghost sm icon"
						aria-label={t("panel.popOut")}
						onClick={() => request("panel.popOut", { sessionId }).catch(host.report)}
					>
						⧉
					</button>
				)}
			</div>
			<div className="pane-body" role="tabpanel" aria-label={t(PANE_INFO[active].label)}>
				<PaneBody pane={active} {...props} />
			</div>
			{menu && (
				<Menu
					anchor={menu}
					label={t("panel.add")}
					onClose={() => setMenu(null)}
					entries={PANES.map((pane) => {
						const info = PANE_INFO[pane];
						const built = builtPane(pane);
						const detail =
							pane === "plan" && !hasPlan ? t("pane.noPlan") : info.detail ? t(info.detail) : undefined;
						return {
							kind: "item",
							label: t(info.label),
							detail,
							hint: info.shortcut ? shortcutText(info.shortcut, window.diffra.platform) : undefined,
							checked: built ? panel.panes.includes(built) : false,
							disabled: !built,
							onSelect: () => {
								if (built) open(built);
							},
						};
					})}
				/>
			)}
		</section>
	);
}

function PaneBody({ pane, ...props }: PaneProps & { pane: BuiltPane }) {
	switch (pane) {
		case "monitor":
			return <Monitor {...props} />;
		case "changes":
			return <ChangesPane {...props} />;
		case "terminal":
			return <TerminalPane {...props} />;
		case "browser":
			return <BrowserPane {...props} />;
		case "files":
			return <FilesPane {...props} />;
		case "plan":
			return <PlanPane {...props} />;
		case "side-task":
			return <SideTaskPane {...props} />;
	}
}

// How many files the Changes pane listed last, on its tab.
function ChangesCount({ sessionId }: { sessionId: string }) {
	const count = useChangesView(sessionId).count;
	return count ? <span className="badge">{count}</span> : null;
}

/** Opens a session's panes with their shortcuts (Ctrl, or ⌘ on macOS) while the window shows the session. */
export function usePaneShortcuts(sessionId: string, report: (error: unknown) => void): void {
	useEffect(() => {
		const onKey = (event: globalThis.KeyboardEvent) => {
			const mod = window.diffra.platform === "darwin" ? event.metaKey : event.ctrlKey;
			if (!mod || event.altKey) return;
			const pane = BUILT_PANES.find((built) => {
				const shortcut = PANE_INFO[built].shortcut;
				return (
					shortcut && shortcut.shift === event.shiftKey && shortcut.key.toLowerCase() === event.key.toLowerCase()
				);
			});
			if (!pane) return;
			event.preventDefault();
			request("panel.open", { sessionId, pane }).catch(report);
		};
		document.addEventListener("keydown", onKey);
		return () => document.removeEventListener("keydown", onKey);
	}, [sessionId, report]);
}

// The pane as one this version opens, or undefined for a pane a later version builds.
function builtPane(pane: PaneKind): BuiltPane | undefined {
	return BUILT_PANES.find((built) => built === pane);
}

/** Whether the window has focus, as it changes. */
export function useWindowFocused(): boolean {
	const [focused, setFocused] = useState(() => document.hasFocus());
	useEffect(() => {
		const onFocus = () => setFocused(true);
		const onBlur = () => setFocused(false);
		window.addEventListener("focus", onFocus);
		window.addEventListener("blur", onBlur);
		return () => {
			window.removeEventListener("focus", onFocus);
			window.removeEventListener("blur", onBlur);
		};
	}, []);
	return focused;
}
