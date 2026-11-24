// A browser tab of the panel: a page in the browser's own profile or a new tab's start page (dev servers and
// browsing data), under a row with back, forward, reload, the address bar, Open outside and Inspect. The panel's
// strip holds the tabs themselves. A tab Diffra uses has a dot there and a banner here saying what it does, with
// Take over; a tab the user took over says Diffra waits, with Hand back; a sign-in page Diffra stopped at says so.
// Main draws the page itself as a view over the pane's page area, which the pane measures and reports while it
// shows. Inspect (pressed while they are open; F12 on the page too) docks the page's own DevTools beside it, at the
// right or the bottom, with a divider between: main draws DevTools as a view of their own over the part the pane
// gives them.
import {
	ArrowUpRight,
	ChevronLeft,
	ChevronRight,
	PanelBottom,
	PanelRight,
	RotateCw,
	SquareDashedMousePointer,
} from "lucide-react";
import { type KeyboardEvent, type PointerEvent, useEffect, useRef, useState } from "react";
import { type BrowserTab, DEVTOOLS_MIN_SIZE, type DevtoolsDock, type PageBounds } from "../../shared/browser.ts";
import { useT } from "../i18n.tsx";
import { request } from "../request.ts";
import { useDesktopSettings } from "../streams.ts";
import { useOverlayOpen } from "../ui/overlay.ts";
import { StartPage } from "./BrowserStart.tsx";
import type { PaneProps } from "./Panel.tsx";

const ICON = { size: 15, strokeWidth: 1.7, "aria-hidden": true } as const;
// Until the settings arrive DevTools dock as the store's default does.
const DEFAULT_DOCK: DevtoolsDock = { side: "right", width: null, height: null };
// How far an arrow key moves the divider, in CSS pixels.
const KEY_STEP = 16;

/** A tab's address as its tab and the overview card name it: without the scheme, or "New tab" for a start page. */
export function tabLabel(tab: BrowserTab, t: ReturnType<typeof useT>): string {
	return tab.url ? tab.url.replace(/^https?:\/\//, "").replace(/\/$/, "") : t("browser.newTab");
}

export function BrowserPane({ sessionId, snapshot, summary, workspace, host, tab }: PaneProps & { tab: BrowserTab }) {
	const t = useT();
	const ref = { sessionId, tabId: tab.id };
	const go = (action: "back" | "forward" | "reload") => request("browser.go", { ...ref, action }).catch(host.report);
	const page = tab.url !== null;
	const dock = useDesktopSettings()?.devtoolsDock ?? DEFAULT_DOCK;
	const otherSide = dock.side === "right" ? "bottom" : "right";
	return (
		<div className="browser-pane">
			<div className="bnav">
				<button
					type="button"
					className="bar-icon"
					aria-label={t("browser.back")}
					title={t("browser.back")}
					disabled={!tab.canGoBack}
					onClick={() => go("back")}
				>
					<ChevronLeft {...ICON} />
				</button>
				<button
					type="button"
					className="bar-icon"
					aria-label={t("browser.forward")}
					title={t("browser.forward")}
					disabled={!tab.canGoForward}
					onClick={() => go("forward")}
				>
					<ChevronRight {...ICON} />
				</button>
				<button
					type="button"
					className="bar-icon"
					aria-label={t("browser.reload")}
					title={t("browser.reload")}
					disabled={!page}
					onClick={() => go("reload")}
				>
					{tab.loading ? <span className="spin" aria-hidden="true" /> : <RotateCw {...ICON} />}
				</button>
				<Address sessionId={sessionId} tab={tab} report={host.report} />
				<button
					type="button"
					className="bar-icon"
					aria-label={t("browser.openOutsideLabel")}
					title={t("browser.openOutsideLabel")}
					disabled={!page}
					onClick={() => request("browser.openOutside", ref).catch(host.report)}
				>
					<ArrowUpRight {...ICON} />
				</button>
				<button
					type="button"
					className="bar-icon"
					aria-label={t("browser.inspect")}
					title={t("browser.inspect")}
					aria-pressed={tab.devtools}
					disabled={!page}
					onClick={() => request("browser.inspect", ref).catch(host.report)}
				>
					<SquareDashedMousePointer {...ICON} />
				</button>
				{page && tab.devtools && (
					<button
						type="button"
						className="bar-icon"
						aria-label={t(otherSide === "bottom" ? "browser.dockBottom" : "browser.dockRight")}
						title={t(otherSide === "bottom" ? "browser.dockBottom" : "browser.dockRight")}
						onClick={() => request("browser.setDock", { side: otherSide, size: null }).catch(host.report)}
					>
						{otherSide === "bottom" ? <PanelBottom {...ICON} /> : <PanelRight {...ICON} />}
					</button>
				)}
			</div>
			{tab.control.kind === "diffra" && (
				<output className="bbanner">
					<span className="spin" aria-hidden="true" />
					<span className="grow ell">
						<span className="b">{t("browser.diffraUsing")}</span>
						{tab.control.activity && ` · ${tab.control.activity}`}
					</span>
					<button
						type="button"
						className="btn sm"
						onClick={() => request("browser.takeOver", ref).catch(host.report)}
					>
						{t("browser.takeOver")}
					</button>
				</output>
			)}
			{tab.control.kind === "taken-over" && (
				<output className="note info row bnote">
					<span className="grow">
						<span className="b">{t("browser.youHaveControl")}</span> {t("browser.diffraWaits")}
					</span>
					<button
						type="button"
						className="btn sm"
						onClick={() => request("browser.handBack", ref).catch(host.report)}
					>
						{t("browser.handBack")}
					</button>
				</output>
			)}
			{tab.signIn && (
				<output className="note warn row bnote">
					<span className="grow">
						<span className="b">{t("browser.signInPage")}</span> {t("browser.signInStopped")}
					</span>
				</output>
			)}
			{page ? (
				<PageArea sessionId={sessionId} devtools={tab.devtools} dock={dock} report={host.report} />
			) : (
				<StartPage sessionId={sessionId} snapshot={snapshot} summary={summary} workspace={workspace} host={host} />
			)}
		</div>
	);
}

// The address bar: the page's address, or what the user types until Enter opens it or Escape puts it back.
function Address({ sessionId, tab, report }: { sessionId: string; tab: BrowserTab; report: (error: unknown) => void }) {
	const t = useT();
	const [typed, setTyped] = useState<string | null>(null);
	const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
		if (event.nativeEvent.isComposing) return;
		if (event.key === "Enter" && typed?.trim()) {
			request("browser.navigate", { sessionId, tabId: tab.id, address: typed }).catch(report);
			setTyped(null);
			event.currentTarget.blur();
		} else if (event.key === "Escape") {
			// Escape here puts the address back; it does not answer a decision the session waits for.
			event.preventDefault();
			setTyped(null);
			event.currentTarget.blur();
		}
	};
	return (
		<input
			className="input mono grow"
			aria-label={t("browser.address")}
			placeholder={t("browser.addressPlaceholder")}
			spellCheck={false}
			value={typed ?? tab.url ?? ""}
			onChange={(event) => setTyped(event.target.value)}
			onFocus={(event) => event.currentTarget.select()}
			onBlur={() => setTyped(null)}
			onKeyDown={onKeyDown}
		/>
	);
}

// Where main draws the tab's page, and its DevTools while they are open, split by a divider that drags and takes
// arrow keys; the size it leaves DevTools is kept per side. It reports both places in the window while it shows, and
// takes them off the window while a menu or dialog is open over them; the window that gains focus takes them back.
function PageArea({
	sessionId,
	devtools,
	dock,
	report,
}: {
	sessionId: string;
	devtools: boolean;
	dock: DevtoolsDock;
	report: (error: unknown) => void;
}) {
	const t = useT();
	const area = useRef<HTMLDivElement>(null);
	const pageBox = useRef<HTMLDivElement>(null);
	const toolsBox = useRef<HTMLDivElement>(null);
	const covered = useOverlayOpen();
	const [dragged, setDragged] = useState<number | null>(null);
	const right = dock.side === "right";
	const size = dragged ?? (right ? dock.width : dock.height);

	useEffect(() => {
		const element = pageBox.current;
		if (!element) return;
		let sent = "";
		let frame = 0;
		const place = (bounds: { page: PageBounds; devtools: PageBounds | null } | null) => {
			const key = JSON.stringify(bounds);
			if (key === sent) return;
			sent = key;
			request("browser.place", { sessionId, bounds }).catch(report);
		};
		const boundsOf = (box: HTMLElement | null): PageBounds | null => {
			const rect = box?.getBoundingClientRect();
			return rect && rect.width > 0 ? { x: rect.left, y: rect.top, width: rect.width, height: rect.height } : null;
		};
		// The pane moves without changing size (the sidebar, a window resize): its places are read every frame.
		const measure = () => {
			const page = boundsOf(element);
			place(covered || !page ? null : { page, devtools: boundsOf(toolsBox.current) });
			frame = requestAnimationFrame(measure);
		};
		measure();
		const onFocus = () => {
			sent = "";
		};
		window.addEventListener("focus", onFocus);
		return () => {
			cancelAnimationFrame(frame);
			window.removeEventListener("focus", onFocus);
			request("browser.place", { sessionId, bounds: null }).catch(report);
		};
	}, [sessionId, report, covered]);

	const measured = () => {
		const rect = toolsBox.current?.getBoundingClientRect();
		return Math.round((right ? rect?.width : rect?.height) ?? DEVTOOLS_MIN_SIZE);
	};
	// DevTools and the page each keep at least the smallest size.
	const clamp = (value: number) => {
		const rect = area.current?.getBoundingClientRect();
		const total = (right ? rect?.width : rect?.height) ?? 0;
		return Math.round(Math.max(DEVTOOLS_MIN_SIZE, Math.min(value, total - DEVTOOLS_MIN_SIZE)));
	};
	const keep = (value: number) => {
		request("browser.setDock", { side: dock.side, size: value })
			.catch(report)
			.finally(() => setDragged(null));
	};
	const drag = (event: PointerEvent<HTMLDivElement>) => {
		const edge = event.currentTarget;
		const start = right ? event.clientX : event.clientY;
		const from = measured();
		edge.setPointerCapture(event.pointerId);
		let last = from;
		const move = (moved: globalThis.PointerEvent) => {
			last = clamp(from + start - (right ? moved.clientX : moved.clientY));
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
		edge.addEventListener("lostpointercapture", up);
	};
	const nudge = (event: KeyboardEvent<HTMLDivElement>) => {
		const grow = right ? "ArrowLeft" : "ArrowUp";
		const shrink = right ? "ArrowRight" : "ArrowDown";
		if (event.key !== grow && event.key !== shrink) return;
		event.preventDefault();
		const next = clamp(measured() + (event.key === grow ? KEY_STEP : -KEY_STEP));
		setDragged(next);
		keep(next);
	};

	return (
		<div ref={area} className={right ? "barea" : "barea bottom"}>
			<div ref={pageBox} className="bpage" aria-hidden="true" />
			{devtools && (
				<>
					{/* biome-ignore lint/a11y/useSemanticElements: an <hr> cannot be dragged or take arrow keys */}
					<div
						className="bsplit"
						role="separator"
						aria-orientation={right ? "vertical" : "horizontal"}
						aria-label={t("browser.resizeDevtools")}
						aria-valuenow={size ?? undefined}
						aria-valuemin={DEVTOOLS_MIN_SIZE}
						tabIndex={0}
						onPointerDown={drag}
						onKeyDown={nudge}
					/>
					<div
						ref={toolsBox}
						className="bdevtools"
						aria-hidden="true"
						style={{ flexBasis: size === null ? "40%" : `${size}px` }}
					/>
				</>
			)}
		</div>
	);
}
