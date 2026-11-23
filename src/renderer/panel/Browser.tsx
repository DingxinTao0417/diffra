// The Browser pane: a session's browser tabs, each a page in the browser's own profile or a new tab's start page
// (dev servers and browsing data), with back, forward, reload, the address bar and Open outside. A tab Diffra uses
// has a dot and a banner saying what it does, with Take over; a tab the user took over says Diffra waits, with Hand
// back; a sign-in page Diffra stopped at says so. Main draws the page itself as a view over the pane's page area,
// which the pane measures and reports while it shows; the Console and Network panels follow the page's debugger.
import { type KeyboardEvent, useEffect, useRef, useState } from "react";
import type { BrowserTab, ConsoleEntry, NetworkEntry } from "../../shared/browser.ts";
import { useT } from "../i18n.tsx";
import { request } from "../request.ts";
import { useBrowserLog } from "../streams.ts";
import { useOverlayOpen } from "../ui/overlay.ts";
import { StartPage } from "./BrowserStart.tsx";
import type { PaneProps } from "./Panel.tsx";

export function BrowserPane(props: PaneProps) {
	const t = useT();
	const { sessionId, snapshot, host } = props;
	const { tabs, active } = snapshot.browser;
	const tab = tabs.find((candidate) => candidate.id === active) ?? null;
	const newTab = () => request("browser.newTab", { sessionId }).catch(host.report);

	return (
		<div className="browser-pane">
			<div className="sub-tabs" role="tablist" aria-label={t("browser.tabs")}>
				{tabs.map((each) => (
					<SubTab
						key={each.id}
						tab={each}
						shown={each.id === active}
						onSelect={() => request("browser.select", { sessionId, tabId: each.id }).catch(host.report)}
						onClose={() => request("browser.close", { sessionId, tabId: each.id }).catch(host.report)}
					/>
				))}
				<button type="button" className="btn ghost sm icon" aria-label={t("browser.newTabLabel")} onClick={newTab}>
					＋
				</button>
			</div>
			{tab ? <TabView key={tab.id} {...props} tab={tab} /> : <StartPage {...props} />}
		</div>
	);
}

/** A tab's address as its tab and Monitor name it: without the scheme, or "New tab" for a start page. */
export function tabLabel(tab: BrowserTab, t: ReturnType<typeof useT>): string {
	return tab.url ? tab.url.replace(/^https?:\/\//, "").replace(/\/$/, "") : t("browser.newTab");
}

function SubTab({
	tab,
	shown,
	onSelect,
	onClose,
}: {
	tab: BrowserTab;
	shown: boolean;
	onSelect: () => void;
	onClose: () => void;
}) {
	const t = useT();
	const label = tabLabel(tab, t);
	return (
		<div className={shown ? "ptab on" : "ptab"}>
			<button type="button" role="tab" aria-selected={shown} title={tab.title} onClick={onSelect}>
				{tab.control.kind === "diffra" && (
					<span className="dot info" role="img" aria-label={t("browser.diffraUsing")} />
				)}
				<span className="ell">{label}</span>
			</button>
			{shown && (
				<button type="button" className="ptab-x" aria-label={t("browser.close", { tab: label })} onClick={onClose}>
					×
				</button>
			)}
		</div>
	);
}

function TabView({ sessionId, snapshot, summary, workspace, host, tab }: PaneProps & { tab: BrowserTab }) {
	const t = useT();
	const ref = { sessionId, tabId: tab.id };
	const go = (action: "back" | "forward" | "reload") => request("browser.go", { ...ref, action }).catch(host.report);
	const page = tab.url !== null;
	return (
		<>
			<div className="bnav">
				<button
					type="button"
					className="bar-icon"
					aria-label={t("browser.back")}
					disabled={!tab.canGoBack}
					onClick={() => go("back")}
				>
					←
				</button>
				<button
					type="button"
					className="bar-icon"
					aria-label={t("browser.forward")}
					disabled={!tab.canGoForward}
					onClick={() => go("forward")}
				>
					→
				</button>
				<button
					type="button"
					className="bar-icon"
					aria-label={t("browser.reload")}
					disabled={!page}
					onClick={() => go("reload")}
				>
					{tab.loading ? <span className="spin" aria-hidden="true" /> : "⟳"}
				</button>
				<Address sessionId={sessionId} tab={tab} report={host.report} />
				<button
					type="button"
					className="btn ghost sm"
					aria-label={t("browser.openOutsideLabel")}
					disabled={!page}
					onClick={() => request("browser.openOutside", ref).catch(host.report)}
				>
					{t("browser.openOutside")}
				</button>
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
				<>
					<PageArea sessionId={sessionId} report={host.report} />
					<DevTools sessionId={sessionId} tab={tab} />
				</>
			) : (
				<StartPage sessionId={sessionId} snapshot={snapshot} summary={summary} workspace={workspace} host={host} />
			)}
		</>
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

// Where main draws the tab's page. It reports its place in the window while it shows, and takes the page off the
// window while a menu or dialog is open over it; the window that gains focus takes the page back.
function PageArea({ sessionId, report }: { sessionId: string; report: (error: unknown) => void }) {
	const box = useRef<HTMLDivElement>(null);
	const covered = useOverlayOpen();

	useEffect(() => {
		const element = box.current;
		if (!element) return;
		let sent = "";
		let frame = 0;
		const place = (bounds: { x: number; y: number; width: number; height: number } | null) => {
			const key = JSON.stringify(bounds);
			if (key === sent) return;
			sent = key;
			request("browser.place", { sessionId, bounds }).catch(report);
		};
		// The pane moves without changing size (the sidebar, a window resize): its place is read every frame.
		const measure = () => {
			const rect = element.getBoundingClientRect();
			place(
				covered || rect.width === 0 ? null : { x: rect.left, y: rect.top, width: rect.width, height: rect.height },
			);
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

	return <div ref={box} className="bpage" aria-hidden="true" />;
}

// The page's console and network since it loaded, in a panel under it that hides to its tabs.
function DevTools({ sessionId, tab }: { sessionId: string; tab: BrowserTab }) {
	const t = useT();
	const log = useBrowserLog(sessionId, tab.id);
	const [shown, setShown] = useState<"console" | "network">("console");
	const [open, setOpen] = useState(true);
	const list = useRef<HTMLDivElement>(null);
	const entries = shown === "console" ? (log?.console.length ?? 0) : (log?.network.length ?? 0);
	const errors = log?.console.filter((entry) => entry.level === "error").length ?? 0;

	// The latest entries show, as in DevTools.
	useEffect(() => {
		const element = list.current;
		if (element && entries > 0) element.scrollTop = element.scrollHeight;
	}, [entries]);

	const pick = (panel: "console" | "network") => {
		setShown(panel);
		setOpen(true);
	};
	return (
		<>
			<div className="sub-tabs btools" role="tablist" aria-label={t("browser.devtools")}>
				<div className={open && shown === "console" ? "ptab on" : "ptab"}>
					<button
						type="button"
						role="tab"
						aria-selected={open && shown === "console"}
						onClick={() => pick("console")}
					>
						{t("browser.console")}
						{errors > 0 && (
							<span
								className="badge b-err"
								role="img"
								aria-label={t("browser.errors", { count: String(errors) })}
							>
								{errors}
							</span>
						)}
					</button>
				</div>
				<div className={open && shown === "network" ? "ptab on" : "ptab"}>
					<button
						type="button"
						role="tab"
						aria-selected={open && shown === "network"}
						onClick={() => pick("network")}
					>
						{t("browser.network")} {log && log.network.length > 0 ? log.network.length : ""}
					</button>
				</div>
				<span className="sp" />
				<button type="button" className="btn ghost sm" onClick={() => setOpen((value) => !value)}>
					{t(open ? "browser.hide" : "browser.show")}
				</button>
			</div>
			{open && (
				<div
					ref={list}
					className="blog"
					role="log"
					aria-label={t(shown === "console" ? "browser.console" : "browser.network")}
				>
					{entries === 0 && (
						<span className="faint">{t(shown === "console" ? "browser.noConsole" : "browser.noNetwork")}</span>
					)}
					{shown === "console"
						? log?.console.map((entry) => <ConsoleLine key={entry.id} entry={entry} />)
						: log?.network.map((entry) => <NetworkLine key={entry.id} entry={entry} page={tab.url} />)}
				</div>
			)}
		</>
	);
}

function ConsoleLine({ entry }: { entry: ConsoleEntry }) {
	const tone =
		entry.level === "error" ? "err" : entry.level === "warning" ? "warn" : entry.level === "debug" ? "faint" : "";
	const mark = entry.level === "error" ? "✕ " : entry.level === "warning" ? "⚠ " : "";
	return (
		<div className={tone || undefined}>
			{mark}
			{entry.text}
			{entry.source && <span className="faint"> · {entry.source}</span>}
		</div>
	);
}

// A request of the page's own origin names its path, as DevTools' list does; others their whole address.
function NetworkLine({ entry, page }: { entry: NetworkEntry; page: string | null }) {
	const t = useT();
	const origin = page ? new URL(page).origin : null;
	const address = origin && entry.url.startsWith(`${origin}/`) ? entry.url.slice(origin.length) : entry.url;
	const failed = entry.failed !== null || (entry.status !== null && entry.status >= 400);
	const end =
		entry.failed !== null
			? entry.failed
			: entry.status === null
				? t("browser.pending")
				: `${entry.status}${entry.ms === null ? "" : ` · ${entry.ms}ms`}`;
	return (
		<div className={failed ? "err" : entry.status === null ? "faint" : undefined}>
			{entry.method} {address} <span className={failed ? undefined : "faint"}>{end}</span>
		</div>
	);
}
