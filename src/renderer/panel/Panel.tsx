// A session's right panel: one strip of tabs in the order they were opened (every terminal, every browser page,
// the file tree, every open file, Changes, Side task and Design is a tab of its own, with an icon, a title and a
// close button on the tab shown or pointed at), ＋ after the last tab to open more, and at the strip's right end
// two icons: one lets the panel cover the conversation and back, one moves it into a window of its own. Under the
// strip sits the tab shown, whose first row is its own bar (a page's address, the tree's folder, a file's actions,
// the scope of Changes). Its left edge drags to resize it; it opens at half of the session's area until the user
// gives it a width. A tab Diffra opened has a dot until the user looks at it in a focused window. Main keeps the
// panel's state per session, so a popped-out panel and the session's window stay in step. The panes' shortcuts (Ctrl
// Shift D for Changes, Ctrl ` for Terminal, Ctrl Shift B for Browser, Ctrl Shift E for Files) open them in the
// session's windows; Side task and Design open from ＋ only.
import {
	FileText,
	Folder,
	GitCompare,
	Globe,
	type LucideIcon,
	Maximize2,
	MessageCircleQuestion,
	Minimize2,
	Palette,
	PictureInPicture2,
	Plus,
	SquareTerminal,
	X,
} from "lucide-react";
import { type KeyboardEvent, type PointerEvent, useEffect, useRef, useState } from "react";
import type { SessionSummary, Workspace } from "../../shared/ipc.ts";
import {
	activeTab,
	BUILT_PANES,
	type BuiltPane,
	MAX_PANE_WIDTH,
	MIN_PANE_WIDTH,
	type PanelTab,
	tabKey,
} from "../../shared/panes.ts";
import type { SessionSnapshot } from "../../shared/session.ts";
import type { StringKey } from "../../shared/strings.ts";
import { useT } from "../i18n.tsx";
import { request } from "../request.ts";
import { useDesktopSettings } from "../streams.ts";
import { Menu, type MenuEntry } from "../ui/Menu.tsx";
import type { PopoverAnchor } from "../ui/Popover.tsx";
import { BrowserPane, tabLabel } from "./Browser.tsx";
import { ChangesPane } from "./Changes.tsx";
import { useChangesView } from "./changes-view.ts";
import { DesignPane } from "./Design.tsx";
import { FilePane, FilesPane } from "./Files.tsx";
import { useDraftBase } from "./file-drafts.ts";
import { PANE_INFO, USER_SHELL } from "./panes.ts";
import { SideTaskPane } from "./SideTask.tsx";
import { focusNextTerminal, TerminalPane } from "./Terminal.tsx";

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

/**
 * Whether a docked panel covers the conversation (Maximize), and the switch for it; `side` is the Design tab's
 * Expand, which leaves the conversation a column of 380 pixels.
 */
export interface PanelCover {
	on: boolean;
	set(on: boolean): void;
	side: boolean;
	setSide(on: boolean): void;
}

type Translate = ReturnType<typeof useT>;

/** How the strip shows a tab. */
interface TabLook {
	icon: LucideIcon;
	title: string;
	/** What the tab says when pointed at, where it says more than its title. */
	hint: string | undefined;
	/** The tab's name for assistive tech, where it says more than its title. */
	name: string | undefined;
	/** Why the tab has a dot, as its label; null without one. */
	dot: StringKey | null;
	faint: boolean;
	close: string;
	/** The name of the tab's body. */
	body: StringKey;
}

// The transcript next to a docked panel keeps at least this much room.
const CENTER_MIN_WIDTH = 360;
// Arrow keys on the panel's edge move it this many pixels.
const KEY_STEP = 16;
const ICON = { size: 14, strokeWidth: 1.7, "aria-hidden": true } as const;

/**
 * `placement` says whether the panel sits next to the transcript or fills a window of its own; `cover` is the
 * docked panel's switch for covering the conversation.
 */
export function Panel({
	placement,
	cover,
	...props
}: PaneProps & { placement: "docked" | "window"; cover: PanelCover | null }) {
	const t = useT();
	const { sessionId, snapshot, host } = props;
	const panel = snapshot.panel;
	const active = activeTab(panel);
	const settings = useDesktopSettings();
	const [menu, setMenu] = useState<PopoverAnchor | null>(null);
	// The width while the edge is dragged, until main has kept it.
	const [dragged, setDragged] = useState<number | null>(null);
	const frame = useRef<HTMLElement>(null);
	const strip = useRef<HTMLDivElement>(null);
	const focused = useWindowFocused();
	const unseen = active !== null && panel.unseen.includes(tabKey(active));

	// The user looks at a tab Diffra opened once it shows in a focused window.
	// biome-ignore lint/correctness/useExhaustiveDependencies: the tab is named by the panel's key for it
	useEffect(() => {
		if (active !== null && unseen && focused) request("panel.seen", { sessionId, tab: active }).catch(host.report);
	}, [panel.active, unseen, focused, sessionId, host]);

	// The tab shown stays in sight in a strip that scrolls.
	// biome-ignore lint/correctness/useExhaustiveDependencies: runs when another tab shows or the strip grows
	useEffect(() => {
		strip.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest", inline: "nearest" });
	}, [panel.active, panel.tabs.length]);

	const covering = placement === "docked" && cover?.on === true;
	const expanded = placement === "docked" && cover?.side === true;
	const width = dragged ?? settings?.panelWidth ?? null;
	const keep = (value: number) => {
		request("panel.setWidth", { width: value })
			.catch(host.report)
			.finally(() => setDragged(null));
	};
	// The width on screen: half of the session's area until the user gave the panel one.
	const measured = () => Math.round(frame.current?.getBoundingClientRect().width ?? MIN_PANE_WIDTH);
	const clamp = (value: number) =>
		Math.round(Math.max(MIN_PANE_WIDTH, Math.min(value, MAX_PANE_WIDTH, window.innerWidth - CENTER_MIN_WIDTH)));
	const drag = (event: PointerEvent<HTMLDivElement>) => {
		const edge = event.currentTarget;
		const startX = event.clientX;
		const start = measured();
		edge.setPointerCapture(event.pointerId);
		let last = start;
		const move = (moved: globalThis.PointerEvent) => {
			last = clamp(start + startX - moved.clientX);
			setDragged(last);
		};
		const up = () => {
			edge.removeEventListener("pointermove", move);
			edge.removeEventListener("pointerup", move);
			edge.removeEventListener("lostpointercapture", up);
			keep(last);
		};
		edge.addEventListener("pointermove", move);
		// Where the button is released counts too: the last move before it may not have been delivered.
		edge.addEventListener("pointerup", move);
		// Lost when the button is released, and when the system cancels the drag.
		edge.addEventListener("lostpointercapture", up);
	};
	const nudge = (event: KeyboardEvent<HTMLDivElement>) => {
		if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
		event.preventDefault();
		const next = clamp(measured() + (event.key === "ArrowLeft" ? KEY_STEP : -KEY_STEP));
		setDragged(next);
		keep(next);
	};
	const select = (tab: PanelTab) => {
		if (tab.kind === "terminal") focusNextTerminal();
		request("panel.select", { sessionId, tab }).catch(host.report);
	};
	const classes = ["pane", placement === "window" && "windowed", covering && "covering", expanded && "expanded"]
		.filter(Boolean)
		.join(" ");

	return (
		<section
			ref={frame}
			className={classes}
			aria-label={t("panel.label")}
			style={placement === "docked" && !covering && !expanded ? { width: width ?? "50%" } : undefined}
		>
			{placement === "docked" && !covering && !expanded && (
				// biome-ignore lint/a11y/useSemanticElements: an <hr> cannot be dragged or take arrow keys
				<div
					className="pane-edge"
					role="separator"
					aria-orientation="vertical"
					aria-label={t("panel.resize")}
					aria-valuenow={width ?? undefined}
					aria-valuemin={MIN_PANE_WIDTH}
					aria-valuemax={MAX_PANE_WIDTH}
					tabIndex={0}
					onPointerDown={drag}
					onKeyDown={nudge}
				/>
			)}
			<div className="rtabs">
				<div
					ref={strip}
					className="rtabs-list"
					role="tablist"
					aria-label={t("panel.tabs")}
					// A mouse wheel moves a strip that has more tabs than fit.
					onWheel={(event) => {
						if (event.deltaX === 0) event.currentTarget.scrollLeft += event.deltaY;
					}}
				>
					{panel.tabs.map((tab) => {
						const look = tabLook(tab, snapshot, t);
						if (!look) return null;
						const key = tabKey(tab);
						const shown = key === panel.active;
						const dot = look.dot ?? (panel.unseen.includes(key) ? "panel.openedByDiffra" : null);
						const Icon = look.icon;
						return (
							<div key={key} className={shown ? "ptab on" : "ptab"}>
								<button
									type="button"
									role="tab"
									aria-selected={shown}
									aria-label={look.name}
									className={look.faint ? "faint" : undefined}
									title={look.hint}
									onClick={() => select(tab)}
								>
									<Icon {...ICON} />
									<span className="ell">{look.title}</span>
									{tab.kind === "changes" && <ChangesCount sessionId={sessionId} />}
									{tab.kind === "file" && <UnsavedDot sessionId={sessionId} path={tab.path} />}
									{dot && <span className="dot info" role="img" aria-label={t(dot)} />}
								</button>
								<button
									type="button"
									className="ptab-x"
									aria-label={look.close}
									onClick={() => request("panel.close", { sessionId, tab }).catch(host.report)}
								>
									<X size={12} strokeWidth={1.8} aria-hidden="true" />
								</button>
							</div>
						);
					})}
				</div>
				<button
					type="button"
					className="rtabs-btn"
					aria-label={t("panel.add")}
					title={t("panel.add")}
					aria-haspopup="menu"
					onClick={(event) => setMenu({ kind: "below", rect: event.currentTarget.getBoundingClientRect() })}
				>
					<Plus size={15} strokeWidth={1.7} aria-hidden="true" />
				</button>
				<span className="sp" />
				{placement === "docked" && cover && (
					<>
						<button
							type="button"
							className="rtabs-btn"
							aria-label={t(cover.on ? "panel.restore" : "panel.maximize")}
							title={t(cover.on ? "panel.restore" : "panel.maximize")}
							aria-pressed={cover.on}
							onClick={() => cover.set(!cover.on)}
						>
							{cover.on ? <Minimize2 {...ICON} /> : <Maximize2 {...ICON} />}
						</button>
						<button
							type="button"
							className="rtabs-btn"
							aria-label={t("panel.popOut")}
							title={t("panel.popOut")}
							disabled={active === null}
							onClick={() => request("panel.popOut", { sessionId }).catch(host.report)}
						>
							<PictureInPicture2 {...ICON} />
						</button>
					</>
				)}
			</div>
			{active ? (
				<div
					className="pane-body"
					role="tabpanel"
					aria-label={t(tabLook(active, snapshot, t)?.body ?? "panel.label")}
				>
					<TabBody tab={active} {...props} cover={placement === "docked" ? cover : null} />
				</div>
			) : (
				<p className="pane-empty muted">{t("panel.empty")}</p>
			)}
			{menu && <TabMenu sessionId={sessionId} anchor={menu} onClose={() => setMenu(null)} report={host.report} />}
		</section>
	);
}

/** A tab's title, as the strip and a popped-out panel's window name it; null for a tab whose terminal or page is gone. */
export function tabTitle(tab: PanelTab, snapshot: SessionSnapshot, t: Translate): string | null {
	return tabLook(tab, snapshot, t)?.title ?? null;
}

// How the strip shows a tab; null for a terminal or a page main no longer has (its tab leaves the strip next).
function tabLook(tab: PanelTab, snapshot: SessionSnapshot, t: Translate): TabLook | null {
	const single = (pane: BuiltPane, icon: LucideIcon): TabLook => {
		const title = t(PANE_INFO[pane].label);
		return {
			icon,
			title,
			hint: undefined,
			name: undefined,
			dot: null,
			faint: false,
			close: t("panel.close", { pane: title }),
			body: PANE_INFO[pane].label,
		};
	};
	switch (tab.kind) {
		case "terminal": {
			const terminal = snapshot.terminals.tabs.find((each) => each.id === tab.id);
			if (!terminal) return null;
			const exited = terminal.kind === "shell" && terminal.status.kind === "exited" ? terminal.status : null;
			return {
				icon: SquareTerminal,
				title: terminal.name,
				hint: undefined,
				name: exited ? t("terminal.exitedTab", { tab: terminal.name, code: String(exited.code) }) : undefined,
				dot: snapshot.terminals.unseen.includes(tab.id) ? "terminal.startedByDiffra" : null,
				faint: exited !== null,
				close: t("terminal.close", { tab: terminal.name }),
				body: "pane.terminal",
			};
		}
		case "browser": {
			const page = snapshot.browser.tabs.find((each) => each.id === tab.id);
			if (!page) return null;
			const address = tabLabel(page, t);
			return {
				icon: Globe,
				// A page is named by its title; while it has none, and on the start page, by its address.
				title: page.url !== null && page.title !== "" && page.title !== page.url ? page.title : address,
				hint: address,
				name: undefined,
				dot: page.control.kind === "diffra" ? "browser.diffraUsing" : null,
				faint: false,
				close: t("browser.close", { tab: address }),
				body: "pane.browser",
			};
		}
		case "files":
			return single("files", Folder);
		case "file": {
			const title = tab.path.split("/").at(-1) ?? tab.path;
			return {
				icon: FileText,
				title,
				hint: tab.path,
				name: undefined,
				dot: null,
				faint: false,
				close: t("panel.close", { pane: title }),
				body: "pane.file",
			};
		}
		case "changes":
			return single("changes", GitCompare);
		case "side-task":
			return single("side-task", MessageCircleQuestion);
		case "design":
			return single("design", Palette);
	}
}

// A file's tab while its editor has edits that are not saved: a dot, as editors mark it.
function UnsavedDot({ sessionId, path }: { sessionId: string; path: string }) {
	const t = useT();
	if (useDraftBase(sessionId, path) === null) return null;
	return <span className="dot unsaved" role="img" aria-label={t("files.unsavedDot")} title={t("files.unsavedDot")} />;
}

// The menu under ＋: a new terminal, a new browser tab, and the single panes.
function TabMenu({
	sessionId,
	anchor,
	onClose,
	report,
}: {
	sessionId: string;
	anchor: PopoverAnchor;
	onClose: () => void;
	report: (error: unknown) => void;
}) {
	const t = useT();
	const single = (pane: "files" | "changes" | "side-task" | "design", icon: LucideIcon): MenuEntry => ({
		kind: "item",
		icon,
		label: t(PANE_INFO[pane].label),
		onSelect: () => {
			request("panel.open", { sessionId, pane }).catch(report);
		},
	});
	return (
		<Menu
			anchor={anchor}
			label={t("panel.add")}
			onClose={onClose}
			entries={[
				{
					kind: "item",
					icon: SquareTerminal,
					label: t("pane.terminal"),
					onSelect: () => {
						focusNextTerminal();
						request("terminal.open", { sessionId, shell: USER_SHELL }).catch(report);
					},
				},
				{
					kind: "item",
					icon: Globe,
					label: t("pane.browser"),
					onSelect: () => {
						request("browser.newTab", { sessionId }).catch(report);
					},
				},
				single("files", Folder),
				single("changes", GitCompare),
				single("side-task", MessageCircleQuestion),
				single("design", Palette),
			]}
		/>
	);
}

function TabBody({ tab, cover, ...props }: PaneProps & { tab: PanelTab; cover: PanelCover | null }) {
	const { snapshot } = props;
	switch (tab.kind) {
		case "terminal": {
			const terminal = snapshot.terminals.tabs.find((each) => each.id === tab.id);
			return terminal ? <TerminalPane {...props} tab={terminal} /> : null;
		}
		case "browser": {
			const page = snapshot.browser.tabs.find((each) => each.id === tab.id);
			return page ? <BrowserPane key={page.id} {...props} tab={page} /> : null;
		}
		case "files":
			return <FilesPane {...props} />;
		case "file": {
			const target = snapshot.files.open.find((file) => file.path === tab.path);
			return target ? <FilePane key={target.path} {...props} target={target} /> : null;
		}
		case "changes":
			return <ChangesPane {...props} />;
		case "side-task":
			return <SideTaskPane {...props} />;
		case "design":
			return <DesignPane {...props} cover={cover} />;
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
