// The editors Open in editor can start, as Settings › General lists them: main finds the ones this machine has
// (main/editor.ts), and the window shows them and the one the user chose.

/** One editor Open in editor can start. */
export interface EditorCandidate {
	/** The command line, as the setting holds it: "code", "nano", a Mac app's own binary. */
	command: string;
	/** What the editor is called, as people know it. */
	name: string;
	/** It draws in a terminal, so Open in editor uses a Terminal tab. */
	terminal: boolean;
}

/** The editors Settings › General offers: those found on this machine, best first, and the one the user chose. */
export interface EditorsView {
	candidates: EditorCandidate[];
	/** The command the user chose; empty takes the best one found. */
	chosen: string;
	/** The command Open in editor starts now, after the settings file and the detection. */
	resolved: string;
}
