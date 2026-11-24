// A terminal tab of the panel: a shell in the session's folder or a background command's output (read-only), shown
// with xterm.js, fitted to the panel and colored with the app's tokens in light and dark. The panel's strip holds
// the tabs themselves (＋ opens one with the session's shell or another; a tab Diffra started has a dot until the
// user looks at it). Send selection to chat sends what is selected to the session as a message, and Clear clears
// the screen. Main keeps the tabs and runs the shells; the pane shows one and types into it.
import { FitAddon } from "@xterm/addon-fit";
import { type ITheme, Terminal } from "@xterm/xterm";
import "@xterm/xterm/css/xterm.css";
import { type RefObject, useEffect, useRef, useState } from "react";
import { itemKey } from "../../shared/session.ts";
import type { TerminalTab } from "../../shared/terminals.ts";
import { useT } from "../i18n.tsx";
import { request } from "../request.ts";
import type { PaneProps } from "./Panel.tsx";

/** What the pane asks of the screen it shows. */
interface ScreenHandle {
	clear(): void;
}

// The next screen takes the keyboard when the user opened or picked its tab, never when Diffra did.
let focusNext = false;

/** The user opens or picks a terminal tab in this window: its screen takes the keyboard once it shows. */
export function focusNextTerminal(): void {
	focusNext = true;
}

export function TerminalPane({ sessionId, host, tab }: PaneProps & { tab: TerminalTab }) {
	const t = useT();
	const [selection, setSelection] = useState("");
	const screen = useRef<ScreenHandle | null>(null);

	const send = () => {
		const text = selection.replace(/[ \t]+$/gm, "").trim();
		if (text === "") return;
		request("session.followUp", {
			sessionId,
			text: t("terminal.selectionMessage", { tab: tab.name, text }),
			images: [],
		}).catch(host.report);
	};
	const clear = () => {
		if (tab.kind === "shell") request("terminal.clear", { sessionId, tabId: tab.id }).catch(host.report);
		else screen.current?.clear();
	};
	const note = t(tab.kind === "command" ? "terminal.readOnly" : "terminal.note");

	return (
		<div className="term-pane">
			<Screen
				key={tab.id}
				sessionId={sessionId}
				tab={tab}
				handle={screen}
				onSelection={setSelection}
				report={host.report}
			/>
			<div className="tool-f">
				<span className="grow" title={note}>
					{note}
				</span>
				<button type="button" className="btn ghost sm" disabled={selection.trim() === ""} onClick={send}>
					{t("terminal.sendSelection")}
				</button>
				<button type="button" className="btn ghost sm" onClick={clear}>
					{t("terminal.clear")}
				</button>
			</div>
		</div>
	);
}

// One tab's screen: a shell's output as it streams, with what the user types going to the shell, or a background
// command's output, read-only. It follows the pane's size and the system's light or dark mode.
function Screen({
	sessionId,
	tab,
	handle,
	onSelection,
	report,
}: {
	sessionId: string;
	tab: TerminalTab;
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
				if (focusNext) term.focus();
				focusNext = false;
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
