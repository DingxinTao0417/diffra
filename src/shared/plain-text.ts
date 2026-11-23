// Text written for a terminal, made plain for the app: extensions color their statuses and widgets with the
// terminal theme, and commands color their output.

// Terminal control sequences: CSI (colors, cursor moves) and OSC (titles, links).
// biome-ignore lint/suspicious/noControlCharactersInRegex: escape sequences start with the ESC control character
const ESCAPES = /\u001b\[[0-9;:?]*[ -/]*[@-~]|\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)/g;

/** The text without its terminal escape sequences. */
export function plainText(text: string): string {
	return text.replace(ESCAPES, "");
}

/** A command's output without escape sequences, each line as a carriage return last left it (progress bars). */
export function plainOutput(output: string): string {
	return plainText(output)
		.replace(/\r\n/g, "\n")
		.split("\n")
		.map((line) => line.split("\r").at(-1) ?? "")
		.join("\n");
}
