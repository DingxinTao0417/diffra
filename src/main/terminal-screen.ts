// A shell tab's screen as main reads it: the shell's output parsed by xterm.js without a display, so Diffra's
// terminal tools read the lines a window shows (Windows' ConPTY redraws the screen with cursor moves, which
// stripping escape sequences from the output loses) and can see the prompt come back after a command.
import { Terminal } from "@xterm/xterm";

// Lines kept above the screen; `terminal_read` reads at most this many.
const SCROLLBACK = 2000;

/** The screen and scrollback of one shell tab. */
export class TerminalScreen {
	private readonly terminal: Terminal;
	private parsed: Promise<void> = Promise.resolve();

	constructor(cols: number, rows: number) {
		this.terminal = new Terminal({ cols, rows, scrollback: SCROLLBACK, allowProposedApi: true });
	}

	/** Parses output; `settled()` resolves once all of it is on the screen. */
	write(data: string): void {
		// xterm.js parses writes in order, so the last write's callback means every earlier one is parsed too.
		this.parsed = new Promise((resolve) => this.terminal.write(data, resolve));
	}

	/** Resolves once everything written so far is on the screen. */
	settled(): Promise<void> {
		return this.parsed;
	}

	resize(cols: number, rows: number): void {
		this.terminal.resize(cols, rows);
	}

	/** Clears the screen and scrollback; the cursor's line stays, as the first line. */
	clear(): void {
		this.terminal.clear();
	}

	/** The row the cursor is on, counted from the top of the scrollback. */
	cursorRow(): number {
		const buffer = this.terminal.buffer.active;
		return buffer.baseY + buffer.cursorY;
	}

	/** One row's text as written: blank cells at its end left out, spaces the program wrote kept. */
	row(index: number): string {
		return this.terminal.buffer.active.getLine(index)?.translateToString(true) ?? "";
	}

	/**
	 * The lines from row `from` up to row `to` (not included), without trailing blanks; rows the terminal wrapped
	 * join their line.
	 */
	lines(from: number, to: number): string[] {
		const buffer = this.terminal.buffer.active;
		const lines: string[] = [];
		const end = Math.min(to, buffer.length);
		for (let index = Math.max(0, from); index < end; index += 1) {
			const line = buffer.getLine(index);
			if (!line) continue;
			const text = line.translateToString();
			if (line.isWrapped && lines.length > 0) lines[lines.length - 1] += text;
			else lines.push(text);
		}
		return lines.map((line) => line.trimEnd());
	}

	/** The last `count` lines, as the screen and its scrollback end, without the blank lines under the last text. */
	tail(count: number): string[] {
		const lines = this.lines(0, this.terminal.buffer.active.length);
		while (lines.length > 0 && lines.at(-1)?.trim() === "") lines.pop();
		return lines.slice(-count);
	}

	dispose(): void {
		this.terminal.dispose();
	}
}
