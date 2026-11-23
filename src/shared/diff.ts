// Unified diffs as rows to show: the SDK describes an edit as a unified patch (`--- a`, `+++ b`, `@@` hunks),
// and an approval shows its lines with line numbers, a gap between hunks, and at most a screenful of them.

/** One row of a diff: an added, removed or unchanged line with its line number, or the gap between hunks. */
export type DiffLine = { kind: "add" | "del" | "ctx"; number: number; text: string } | { kind: "gap" };

/** The first rows of a diff, and how many more lines it has. */
export interface DiffLines {
	lines: DiffLine[];
	hidden: number;
}

// Long diffs are cut here: an approval needs the start of a change, not every line of a rewritten file.
const MAX_LINES = 400;

/** Reads a unified patch; removed lines carry their old line number, the others their new one. */
export function parseUnifiedDiff(patch: string): DiffLines {
	const lines: DiffLine[] = [];
	let hidden = 0;
	let oldLine = 0;
	let newLine = 0;
	let inHunk = false;
	const add = (line: DiffLine) => {
		if (lines.length < MAX_LINES) lines.push(line);
		else if (line.kind !== "gap") hidden += 1;
	};
	for (const raw of patch.split("\n")) {
		const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(raw);
		if (hunk) {
			if (inHunk) add({ kind: "gap" });
			inHunk = true;
			oldLine = Number(hunk[1]);
			newLine = Number(hunk[2]);
			continue;
		}
		// Headers before the first hunk, and "\ No newline at end of file".
		if (!inHunk || raw.startsWith("\\")) continue;
		const text = raw.slice(1);
		if (raw.startsWith("+")) add({ kind: "add", number: newLine++, text });
		else if (raw.startsWith("-")) add({ kind: "del", number: oldLine++, text });
		else if (raw.startsWith(" ")) {
			add({ kind: "ctx", number: newLine, text });
			oldLine += 1;
			newLine += 1;
		}
	}
	return { lines, hidden };
}
