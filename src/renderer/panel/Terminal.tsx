// The Terminal pane: a session's terminal tabs, shells in the session's folder and background commands' output
// (read-only), each shown with xterm.js, fitted to the pane and colored with the app's tokens in light and dark.
// ＋ opens a tab with the session's shell and the shell menu one with another; a tab Diffra started has a dot until
// the user looks at it. Send selection to chat sends what is selected to the session as a message, and Clear
// clears the screen. Main keeps the tabs and runs the shells; the pane shows them and types into them.
import { FitAddon } from "@xterm/addon-fit";
import { type ITheme, Terminal } from "@xterm/xterm";
import "@xterm/xterm/css/xterm.css";
import { type RefObject, useEffect, useRef, useState } from "react";
import { itemKey } from "../../shared/session.ts";
import type { ShellChoice, ShellKind, TerminalTab } from "../../shared/terminals.ts";
import { useT } from "../i18n.tsx";
import { request } from "../request.ts";
import { Menu } from "../ui/Menu.tsx";
import type { PopoverAnchor } from "../ui/Popover.tsx";
import { type PaneProps, useWindowFocused } from "./Panel.tsx";

/** What the pane asks of the screen it shows. */
interface ScreenHandle {
	clear(): void;
}

export function TerminalPane({ sessionId, snapshot, host }: PaneProps) {
	const t = useT();
	const { tabs, active, unseen } = snapshot.terminals;
	const tab = tabs.find((candidate) => candidate.id === active) ?? null;
	const [shells, setShells] = useState<ShellChoice[]>([]);
	const [menu, setMenu] = useState<PopoverAnchor | null>(null);
	const [selection, setSelection] = useState("");
	const screen = useRef<ScreenHandle | null>(null);
	// The next screen takes the keyboard when the user opened or picked its tab, never when Diffra did.
	const focusNext = useRef(false);
	const focused = useWindowFocused();
	const dotted = active !== null && unseen.includes(active);

	useEffect(() => {
		let current = true;
		request("terminal.shells", { sessionId })
			.then((found) => {
				if (current) setShells(found);
			})
			.catch(host.report);
		return () => {
			current = false;
		};
	}, [sessionId, host]);

	// The user looks at a tab Diffra started once it shows in a focused window.
	useEffect(() => {
		if (active !== null && dotted && focused)
			request("terminal.select", { sessionId, tabId: active }).catch(host.report);
	}, [active, dotted, focused, sessionId, host]);

	const open = (shell: ShellKind | null) => {
		focusNext.current = true;
		request("terminal.open", { sessionId, shell }).catch(host.report);
	};
	const select = (tabId: string) => {
		focusNext.current = true;
		request("terminal.select", { sessionId, tabId }).catch(host.report);
	};
	const send = () => {
		const text = selection.replace(/[ \t]+$/gm, "").trim();
		if (!tab || text === "") return;
		request("session.followUp", {
			sessionId,
			text: t("terminal.selectionMessage", { tab: tab.name, text }),
			images: [],
		}).catch(host.report);
	};
	const clear = () => {
		if (tab?.kind === "shell") request("terminal.clear", { sessionId, tabId: tab.id }).catch(host.report);
		else screen.current?.clear();
	};
	const own = shells[0];
	const note = t(tab?.kind === "command" ? "terminal.readOnly" : "terminal.note");

	return (
		<div className="term-pane">
			<div className="sub-tabs" role="tablist" aria-label={t("terminal.tabs")}>
				{tabs.map((each) => (
					<SubTab
						key={each.id}
						tab={each}
						shown={each.id === active}
						dotted={unseen.includes(each.id)}
						onSelect={() => select(each.id)}
						onClose={() => request("terminal.close", { sessionId, tabId: each.id }).catch(host.report)}
					/>
				))}
				<button
					type="button"
					className="btn ghost sm icon"
					aria-label={t("terminal.new")}
					disabled={!own}
					onClick={() => open(null)}
				>
					＋
				</button>
				<span className="sp" />
				{own && (
					<button
						type="button"
						className="btn ghost sm term-shell"
						aria-haspopup="menu"
						aria-label={t("terminal.shellMenu")}
						disabled={shells.length < 2}
						onClick={(event) => setMenu({ kind: "below", rect: event.currentTarget.getBoundingClientRect() })}
					>
						{shells.length < 2 ? own.name : `${own.name} ▾`}
					</button>
				)}
			</div>
			{tab ? (
				<Screen
					key={tab.id}
					sessionId={sessionId}
					tab={tab}
					takeFocus={focusNext}
					handle={screen}
					onSelection={setSelection}
					report={host.report}
				/>
			) : (
				<div className="term term-empty">
					<span>{t("terminal.empty")}</span>
					<button type="button" className="btn sm" disabled={!own} onClick={() => open(null)}>
						{t("terminal.new")}
					</button>
				</div>
			)}
			<div className="tool-f">
				<span className="grow" title={note}>
					{note}
				</span>
				<button type="button" className="btn ghost sm" disabled={selection.trim() === ""} onClick={send}>
					{t("terminal.sendSelection")}
				</button>
				<button type="button" className="btn ghost sm" disabled={!tab} onClick={clear}>
					{t("terminal.clear")}
				</button>
			</div>
			{menu && (
				<Menu
					anchor={menu}
					label={t("terminal.shellMenu")}
					onClose={() => setMenu(null)}
					entries={shells.map((shell) => ({ kind: "item", label: shell.name, onSelect: () => open(shell.kind) }))}
				/>
			)}
		</div>
	);
}

function SubTab({
	tab,
	shown,
	dotted,
	onSelect,
	onClose,
}: {
	tab: TerminalTab;
	shown: boolean;
	dotted: boolean;
	onSelect: () => void;
	onClose: () => void;
}) {
	const t = useT();
	const exited = tab.kind === "shell" && tab.status.kind === "exited" ? tab.status : null;
	return (
		<div className={shown ? "ptab on" : "ptab"}>
			<button
				type="button"
				role="tab"
				aria-selected={shown}
				className={exited ? "faint" : undefined}
				aria-label={exited ? t("terminal.exitedTab", { tab: tab.name, code: String(exited.code) }) : tab.name}
				onClick={onSelect}
			>
				{dotted && <span className="dot info" role="img" aria-label={t("terminal.startedByDiffra")} />}
				<span className="ell">{tab.name}</span>
			</button>
			{shown && (
				<button
					type="button"
					className="ptab-x"
					aria-label={t("terminal.close", { tab: tab.name })}
					onClick={onClose}
				>
					×
				</button>
			)}
		</div>
	);
}

// One tab's screen: a shell's output as it streams, with what the user types going to the shell, or a background
// command's output, read-only. It follows the pane's size and the system's light or dark mode.
function Screen({
	sessionId,
	tab,
	takeFocus,
	handle,
	onSelection,
	report,
}: {
	sessionId: string;
	tab: TerminalTab;
	takeFocus: RefObject<boolean>;
	handle: RefObject<ScreenHandle | null>;
	onSelection: (text: string) => void;
	report: (error: unknown) => void;
}) {
	const t = useT();
	const box = useRef<HTMLElement>(null);
	const terminal = useRef<Terminal | null>(null);
	const live = tab.kind === "shell" && tab.status.kind === "running";
	const tabId = tab.id;
	const commandId = tab.kind === "command" ? tab.commandId : null;

	// biome-ignore lint/correctness/useExhaustiveDependencies: the screen is made once per tab; `live` follows below
	useEffect(() => {
		const element = box.current;
		if (!element) return;
		const shell = commandId === null;
		const term = new Terminal({
			fontFamily: token("--mono"),
			fontSize: 12,
			lineHeight: 1.5,
			theme: theme(),
			cursorBlink: false,
			scrollback: 5000,
			disableStdin: !live,
			// A background command's output has bare line feeds; a shell's pseudoterminal sends carriage returns.
			convertEol: !shell,
			windowsPty: window.diffra.platform === "win32" && shell ? { backend: "conpty" } : undefined,
		});
		const fit = new FitAddon();
		term.loadAddon(fit);
		terminal.current = term;
		handle.current = { clear: () => term.clear() };
		let disposed = false;
		let opened = false;
		let stop: (() => void) | undefined;
		const resize = () => {
			if (shell) request("terminal.resize", { sessionId, tabId, cols: term.cols, rows: term.rows }).catch(report);
		};
		const refit = () => {
			if (opened && element.clientWidth > 0 && element.clientHeight > 0) fit.fit();
		};
		const observer = new ResizeObserver(refit);
		const scheme = window.matchMedia("(prefers-color-scheme: dark)");
		const recolor = () => {
			term.options.theme = theme();
		};
		scheme.addEventListener("change", recolor);
		term.onSelectionChange(() => onSelection(term.getSelection()));
		term.attachCustomKeyEventHandler((event) => clipboardKeys(term, event, report));
		if (shell) {
			term.onData((data) => request("terminal.write", { sessionId, tabId, data }).catch(report));
			term.onResize(resize);
		} else {
			// Read-only: no cursor.
			term.write("\x1b[?25l");
		}
		const subscribed = shell
			? window.diffra.subscribe("terminal", itemKey(sessionId, tabId), (update) => {
					if (update.kind === "snapshot") term.write(update.snapshot);
					else if (update.event.kind === "data") term.write(update.event.data);
					else term.clear();
				})
			: window.diffra.subscribe("output", itemKey(sessionId, commandId), (update) =>
					term.write(update.kind === "snapshot" ? update.snapshot : update.event),
				);
		subscribed
			.then((unsubscribe) => {
				if (disposed) unsubscribe();
				else stop = unsubscribe;
			})
			.catch(report);
		// xterm.js measures its cells once it opens: the bundled font must be there first.
		document.fonts
			.load(`12px ${token("--mono")}`)
			.catch(() => [])
			.then(() => {
				if (disposed) return;
				term.open(element);
				opened = true;
				refit();
				resize();
				observer.observe(element);
				if (takeFocus.current) term.focus();
				takeFocus.current = false;
			});
		return () => {
			disposed = true;
			stop?.();
			observer.disconnect();
			scheme.removeEventListener("change", recolor);
			onSelection("");
			handle.current = null;
			terminal.current = null;
			term.dispose();
		};
	}, [sessionId, tabId, commandId]);

	useEffect(() => {
		if (terminal.current) terminal.current.options.disableStdin = !live;
	}, [live]);

	return <section ref={box} className="term" aria-label={t("terminal.screen", { tab: tab.name })} />;
}

// Copy and paste as in a terminal app: on Windows Ctrl C copies when text is selected (else it interrupts),
// Ctrl Shift C always copies, and Ctrl V or Ctrl Shift V paste through the browser into the terminal. On macOS
// ⌘ C and ⌘ V reach the Edit menu, whose copy and paste xterm.js handles, and Ctrl keys all go to the shell.
function clipboardKeys(term: Terminal, event: KeyboardEvent, report: (error: unknown) => void): boolean {
	if (window.diffra.platform === "darwin") return true;
	if (event.type !== "keydown" || !event.ctrlKey || event.altKey || event.metaKey) return true;
	const key = event.key.toLowerCase();
	if (key === "c" && (event.shiftKey || term.hasSelection())) {
		if (term.hasSelection()) request("app.copy", { text: term.getSelection() }).catch(report);
		event.preventDefault();
		return false;
	}
	return key !== "v";
}

// The terminal's colors: the canvas tokens of the mode the system is in.
function theme(): ITheme {
	return {
		background: token("--code"),
		foreground: token("--text"),
		cursor: token("--text"),
		cursorAccent: token("--code"),
		selectionBackground: token("--term-selection"),
		black: token("--ansi-black"),
		red: token("--ansi-red"),
		green: token("--ansi-green"),
		yellow: token("--ansi-yellow"),
		blue: token("--ansi-blue"),
		magenta: token("--ansi-magenta"),
		cyan: token("--ansi-cyan"),
		white: token("--ansi-white"),
		brightBlack: token("--ansi-bright-black"),
		brightRed: token("--ansi-bright-red"),
		brightGreen: token("--ansi-bright-green"),
		brightYellow: token("--ansi-bright-yellow"),
		brightBlue: token("--ansi-bright-blue"),
		brightMagenta: token("--ansi-bright-magenta"),
		brightCyan: token("--ansi-bright-cyan"),
		brightWhite: token("--ansi-bright-white"),
	};
}

function token(name: string): string {
	return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}
