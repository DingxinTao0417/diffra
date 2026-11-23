// Command lines as people type them in settings: the external editor, an MCP server's command.

/** Splits a command into words at spaces; quotes group words, and backslashes stay as typed (Windows paths). */
export function splitCommand(command: string): string[] {
	const words: string[] = [];
	let word: string | null = null;
	let quote: string | null = null;
	for (const char of command) {
		if (quote !== null) {
			if (char === quote) quote = null;
			else word += char;
		} else if (char === '"' || char === "'") {
			quote = char;
			word ??= "";
		} else if (/\s/.test(char)) {
			if (word !== null) words.push(word);
			word = null;
		} else {
			word = (word ?? "") + char;
		}
	}
	if (word !== null) words.push(word);
	return words;
}
