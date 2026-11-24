// The keys `browser_press_key` presses, as the Chrome DevTools Protocol's key events (Input.dispatchKeyEvent): a key
// such as Enter, Escape, Tab, an arrow or a character, with modifiers ("Control+A", "Shift+Tab"). Events sent this
// way are the page's real input: Tab moves the focus, Enter submits a form. On macOS the editing keys do nothing by
// themselves (the system's text system turns them into commands, and it never sees these events), so their events
// name the command, as Playwright's do.

/** A modifier key, in the order the events press them. */
export type Modifier = "Alt" | "Control" | "Meta" | "Shift";

/** One key with the modifiers held while it is pressed. */
export interface KeyChord {
	modifiers: Modifier[];
	/** A named key (`Enter`, `ArrowDown`) or one character. */
	key: string;
}

/** The parameters of one Input.dispatchKeyEvent. */
export interface KeyEvent {
	type: "keyDown" | "rawKeyDown" | "keyUp";
	key: string;
	code: string;
	windowsVirtualKeyCode: number;
	modifiers: number;
	text?: string;
	commands?: string[];
}

// The named keys: their code and Windows key code, and the text a key types by itself.
const NAMED: Record<string, { code: string; keyCode: number; text?: string }> = {
	Enter: { code: "Enter", keyCode: 13, text: "\r" },
	Escape: { code: "Escape", keyCode: 27 },
	Tab: { code: "Tab", keyCode: 9 },
	Backspace: { code: "Backspace", keyCode: 8 },
	Delete: { code: "Delete", keyCode: 46 },
	Insert: { code: "Insert", keyCode: 45 },
	Space: { code: "Space", keyCode: 32, text: " " },
	ArrowUp: { code: "ArrowUp", keyCode: 38 },
	ArrowDown: { code: "ArrowDown", keyCode: 40 },
	ArrowLeft: { code: "ArrowLeft", keyCode: 37 },
	ArrowRight: { code: "ArrowRight", keyCode: 39 },
	Home: { code: "Home", keyCode: 36 },
	End: { code: "End", keyCode: 35 },
	PageUp: { code: "PageUp", keyCode: 33 },
	PageDown: { code: "PageDown", keyCode: 34 },
	...Object.fromEntries(
		Array.from({ length: 12 }, (_, index) => [`F${index + 1}`, { code: `F${index + 1}`, keyCode: 112 + index }]),
	),
};

// The names a model may give a modifier.
const MODIFIERS: Record<string, Modifier | "ControlOrMeta"> = {
	alt: "Alt",
	option: "Alt",
	control: "Control",
	ctrl: "Control",
	meta: "Meta",
	cmd: "Meta",
	command: "Meta",
	shift: "Shift",
	controlormeta: "ControlOrMeta",
};

// The protocol's modifier bits.
const BITS: Record<Modifier, number> = { Alt: 1, Control: 2, Meta: 4, Shift: 8 };
const MODIFIER_KEYS: Record<Modifier, { code: string; keyCode: number }> = {
	Alt: { code: "AltLeft", keyCode: 18 },
	Control: { code: "ControlLeft", keyCode: 17 },
	Meta: { code: "MetaLeft", keyCode: 91 },
	Shift: { code: "ShiftLeft", keyCode: 16 },
};

/**
 * Trust boundary (a model's argument): "Enter", "Control+A", "Shift+Tab", "ControlOrMeta+A" (Meta on macOS,
 * Control elsewhere) or one character. Throws for anything else.
 */
export function parseKeys(text: string, platform: NodeJS.Platform): KeyChord {
	// "+" alone, or after a modifier ("Control++"), is the key itself.
	const parts = text === "+" ? ["+"] : text.endsWith("++") ? [...text.slice(0, -2).split("+"), "+"] : text.split("+");
	const last = parts.pop()?.trim() ?? "";
	const modifiers: Modifier[] = [];
	for (const part of parts) {
		const named = MODIFIERS[part.trim().toLowerCase()];
		if (!named)
			throw new Error(`"${part}" in "${text}" is not a modifier: use Control, Shift, Alt, Meta or ControlOrMeta.`);
		const modifier = named === "ControlOrMeta" ? (platform === "darwin" ? "Meta" : "Control") : named;
		if (!modifiers.includes(modifier)) modifiers.push(modifier);
	}
	const key = Object.keys(NAMED).find((name) => name.toLowerCase() === last.toLowerCase()) ?? last;
	if (!(key in NAMED) && [...key].length !== 1) {
		throw new Error(
			`"${last}" is not a key: name one such as Enter, Escape, Tab, Backspace, ArrowDown, PageUp or F5, or give one character.`,
		);
	}
	return { modifiers, key };
}

/** The events that press a chord: the modifiers down, the key down and up, the modifiers up. */
export function keyEvents(chord: KeyChord, platform: NodeJS.Platform): KeyEvent[] {
	const order = (["Shift", "Control", "Alt", "Meta"] as const).filter((modifier) =>
		chord.modifiers.includes(modifier),
	);
	const bits = order.reduce((sum, modifier) => sum + BITS[modifier], 0);
	const events: KeyEvent[] = [];
	let held = 0;
	for (const modifier of order) {
		held += BITS[modifier];
		events.push({ type: "rawKeyDown", key: modifier, ...modifierKey(modifier), modifiers: held });
	}
	const { code, keyCode, text } = keyFacts(chord.key, chord.modifiers.includes("Shift"));
	// A shortcut types nothing: with Control, Alt or Meta held the key is a command.
	const typed = order.some((modifier) => modifier !== "Shift") ? undefined : text;
	// The event's key is what the key means: a named key's name (Space's is " "), else the character it types.
	const key = chord.key === "Space" ? " " : chord.key in NAMED ? chord.key : (typed ?? chord.key);
	const letter = chord.key.length === 1 ? chord.key.toLowerCase() : chord.key;
	const commands = platform === "darwin" ? MAC_COMMANDS[[...order, letter].join("+")] : undefined;
	events.push({
		type: typed ? "keyDown" : "rawKeyDown",
		key,
		code,
		windowsVirtualKeyCode: keyCode,
		modifiers: bits,
		...(typed ? { text: typed } : {}),
		...(commands ? { commands } : {}),
	});
	events.push({ type: "keyUp", key, code, windowsVirtualKeyCode: keyCode, modifiers: bits });
	for (const modifier of [...order].reverse()) {
		held -= BITS[modifier];
		events.push({ type: "keyUp", key: modifier, ...modifierKey(modifier), modifiers: held });
	}
	return events;
}

/** A chord as the results name it: "Control+A". */
export function chordText(chord: KeyChord): string {
	return [...chord.modifiers, chord.key].join("+");
}

function modifierKey(modifier: Modifier): { code: string; windowsVirtualKeyCode: number } {
	const { code, keyCode } = MODIFIER_KEYS[modifier];
	return { code, windowsVirtualKeyCode: keyCode };
}

// A key's code, Windows key code and text: named keys from the table, letters and digits by their place on a US
// keyboard, other characters by their text alone.
function keyFacts(key: string, shift: boolean): { code: string; keyCode: number; text?: string } {
	const named = NAMED[key];
	if (named) return named;
	if (/^[a-z]$/i.test(key)) {
		const upper = key.toUpperCase();
		return { code: `Key${upper}`, keyCode: upper.charCodeAt(0), text: shift ? upper : key };
	}
	if (/^[0-9]$/.test(key)) return { code: `Digit${key}`, keyCode: key.charCodeAt(0), text: key };
	return { code: "", keyCode: 0, text: key };
}

// The editing commands macOS gives the keys a page's text fields act on, by chord (modifiers in the events' order).
const MAC_COMMANDS: Record<string, string[]> = {
	Backspace: ["deleteBackward"],
	Delete: ["deleteForward"],
	Enter: ["insertNewline"],
	Tab: ["insertTab"],
	"Shift+Tab": ["insertBacktab"],
	Escape: ["cancelOperation"],
	ArrowUp: ["moveUp"],
	ArrowDown: ["moveDown"],
	ArrowLeft: ["moveLeft"],
	ArrowRight: ["moveRight"],
	"Shift+ArrowUp": ["moveUpAndModifySelection"],
	"Shift+ArrowDown": ["moveDownAndModifySelection"],
	"Shift+ArrowLeft": ["moveLeftAndModifySelection"],
	"Shift+ArrowRight": ["moveRightAndModifySelection"],
	"Alt+ArrowLeft": ["moveWordLeft"],
	"Alt+ArrowRight": ["moveWordRight"],
	"Meta+ArrowLeft": ["moveToLeftEndOfLine"],
	"Meta+ArrowRight": ["moveToRightEndOfLine"],
	"Meta+ArrowUp": ["moveToBeginningOfDocument"],
	"Meta+ArrowDown": ["moveToEndOfDocument"],
	"Alt+Backspace": ["deleteWordBackward"],
	"Meta+Backspace": ["deleteToBeginningOfLine"],
	Home: ["scrollToBeginningOfDocument"],
	End: ["scrollToEndOfDocument"],
	PageUp: ["scrollPageUp"],
	PageDown: ["scrollPageDown"],
	"Meta+a": ["selectAll"],
	"Meta+z": ["undo"],
	"Shift+Meta+z": ["redo"],
	"Meta+x": ["cut"],
	"Meta+c": ["copy"],
	"Meta+v": ["paste"],
};
