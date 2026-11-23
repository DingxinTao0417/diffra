// The desktop's own state (settings the CLI does not share, workspaces, window layout) in one versioned
// JSON file. Writes go to a temp file that is renamed into place, so a crash never leaves half a file.
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { type Static, Type } from "typebox";
import { Compile } from "typebox/compile";

const STATE_VERSION = 2;

const Settings = Type.Object({
	language: Type.Union([Type.Literal("system"), Type.Literal("zh-CN"), Type.Literal("en")]),
});

const WindowBounds = Type.Optional(
	Type.Object({
		x: Type.Number(),
		y: Type.Number(),
		width: Type.Number(),
		height: Type.Number(),
		maximized: Type.Boolean(),
	}),
);

const StateSchema = Type.Object({
	version: Type.Literal(STATE_VERSION),
	settings: Settings,
	window: WindowBounds,
	workspaces: Type.Array(Type.Object({ id: Type.String({ minLength: 1 }), folder: Type.String({ minLength: 1 }) })),
});

// Version 1 (S0) had no workspaces; it is read as version 2 with none.
const StateV1Schema = Type.Object({ version: Type.Literal(1), settings: Settings, window: WindowBounds });

export type DesktopState = Static<typeof StateSchema>;
export type LanguageSetting = DesktopState["settings"]["language"];
export type StoredWorkspace = DesktopState["workspaces"][number];

/** How the file looked when the store opened it. */
export type StoreOpening =
	| { kind: "missing" }
	| { kind: "loaded" }
	| { kind: "newer"; version: number }
	| { kind: "invalid"; movedTo: string };

const validateState = Compile(StateSchema);
const validateStateV1 = Compile(StateV1Schema);

function defaults(): DesktopState {
	return { version: STATE_VERSION, settings: { language: "system" }, workspaces: [] };
}

/** Reads and writes `desktop-state.json`. */
export class DesktopStore {
	readonly file: string;
	readonly opening: StoreOpening;
	private current: DesktopState;

	private constructor(file: string, state: DesktopState, opening: StoreOpening) {
		this.file = file;
		this.current = state;
		this.opening = opening;
	}

	/**
	 * Opens the file. A file written by a newer app is left untouched and this store never writes;
	 * an unreadable file is moved aside (kept, not deleted) and the store starts from defaults.
	 */
	static open(file: string, now = new Date()): DesktopStore {
		if (!existsSync(file)) return new DesktopStore(file, defaults(), { kind: "missing" });
		let parsed: unknown;
		try {
			parsed = JSON.parse(readFileSync(file, "utf8"));
		} catch {
			parsed = undefined;
		}
		// Trust boundary: the file may be edited by hand or written by another version.
		if (typeof parsed === "object" && parsed !== null && "version" in parsed) {
			const { version } = parsed;
			if (typeof version === "number" && version > STATE_VERSION) {
				return new DesktopStore(file, defaults(), { kind: "newer", version });
			}
		}
		if (validateState.Check(parsed)) return new DesktopStore(file, parsed, { kind: "loaded" });
		if (validateStateV1.Check(parsed)) {
			return new DesktopStore(file, { ...parsed, version: STATE_VERSION, workspaces: [] }, { kind: "loaded" });
		}
		const movedTo = `${file}.invalid-${now.toISOString().replace(/\D/g, "").slice(0, 14)}`;
		renameSync(file, movedTo);
		return new DesktopStore(file, defaults(), { kind: "invalid", movedTo });
	}

	get state(): DesktopState {
		return this.current;
	}

	/** Replaces the state and saves it, unless the file belongs to a newer version of the app. */
	update(change: (state: DesktopState) => DesktopState): void {
		this.current = change(this.current);
		if (this.opening.kind === "newer") return;
		const temp = `${this.file}.tmp`;
		writeFileSync(temp, `${JSON.stringify(this.current, null, "\t")}\n`);
		renameSync(temp, this.file);
	}
}
