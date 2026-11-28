// A session's designs (design §8, Designs), replayed from its branch: a `design_write` call that succeeded sets a
// design, a `design_edit` that succeeded applies its replacements, a snapshot entry (an import, or Put on canvas)
// sets the designs it carries, and a layout entry places artboards. A call whose result is an error changed nothing.
// A call belongs to the turn of the user message that started its run (the host records that id in the result's
// details), so a steer or follow-up message sent while the run went on keeps the call in the run's turn; a branch
// without the record falls back to the user message before the call. A turn a design-undo entry names is skipped.
// Designs live on the branch, never in files of their own, so undo, forking and the tree take them back with the
// conversation. The store keeps what it replayed by the id of the last entry and replays only what came after it.
import { createHash } from "node:crypto";
import type { SessionEntry } from "@diffra-ai/cli";
import { Type } from "typebox";
import { Compile } from "typebox/compile";
import {
	type ArtboardPlace,
	DESIGN_HTML_LIMIT,
	DESIGN_KINDS,
	DESIGN_LIMIT,
	DESIGN_NAME_PATTERN,
	type DesignKind,
	type DesignSummary,
	SLIDE_LIMIT,
	VIEWPORTS,
	type Viewport,
} from "../shared/design.ts";

export const DESIGN_WRITE_TOOL_NAME = "design_write";
export const DESIGN_EDIT_TOOL_NAME = "design_edit";
export const DESIGN_READ_TOOL_NAME = "design_read";
export const DESIGN_SCREENSHOT_TOOL_NAME = "design_screenshot";
/** Custom entries: designs set at once (an import, Put on canvas), artboards placed, and a turn's designs undone. */
export const DESIGN_SNAPSHOT_ENTRY = "diffra.design-snapshot";
export const DESIGN_LAYOUT_ENTRY = "diffra.design-layout";
export const DESIGN_UNDO_ENTRY = "diffra.design-undo";

/** A design with its HTML, as main keeps it. */
export interface Design {
	name: string;
	title: string;
	kind: DesignKind;
	html: string;
	viewports: Viewport[];
}

/** What a replay gives: the designs in the order they were made, the places artboards have, and who changed what. */
export interface DesignReplay {
	designs: Design[];
	places: Record<string, ArtboardPlace>;
	/** The designs each turn (by the id of its user message) changed, for undo. */
	turns: Map<string, Set<string>>;
	/** The turns undone on the branch. */
	undone: Set<string>;
	/** The design tools' calls whose results have not come yet, by call id, for the next replay to pair them. */
	calls: Map<string, { name: string; args: unknown }>;
}

/** One replacement of `design_edit`: `oldText` must match exactly once. */
export interface DesignEdit {
	oldText: string;
	newText: string;
}

// Trust boundary: tool arguments come from the model, entries from a session file, which can hold anything.
const ViewportsSchema = Type.Array(Type.Enum([...VIEWPORTS]), { minItems: 1, maxItems: VIEWPORTS.length });
const PlaceSchema = Type.Object({ x: Type.Number(), y: Type.Number() });
const DesignSchema = Type.Object({
	name: Type.String({ pattern: DESIGN_NAME_PATTERN }),
	title: Type.String({ minLength: 1, maxLength: 200 }),
	kind: Type.Enum([...DESIGN_KINDS]),
	html: Type.String({ minLength: 1, maxLength: DESIGN_HTML_LIMIT }),
	viewports: Type.Optional(ViewportsSchema),
});
const writeArgs = Compile(
	Type.Object({
		...DesignSchema.properties,
		positions: Type.Optional(Type.Record(Type.String(), PlaceSchema)),
	}),
);
const EditSchema = Type.Object({ oldText: Type.String({ minLength: 1 }), newText: Type.String() });
const editArgs = Compile(
	Type.Object({
		name: Type.String({ pattern: DESIGN_NAME_PATTERN }),
		edits: Type.Array(EditSchema, { minItems: 1, maxItems: 50 }),
	}),
);
const snapshotData = Compile(Type.Object({ designs: Type.Array(DesignSchema, { maxItems: DESIGN_LIMIT }) }));
const layoutData = Compile(
	Type.Object({
		places: Type.Record(
			Type.String({ maxLength: 200 }),
			Type.Union([Type.Object({ x: Type.Number(), y: Type.Number(), user: Type.Boolean() }), Type.Null()]),
		),
	}),
);
const undoData = Compile(Type.Object({ turnId: Type.String({ minLength: 1 }) }));
// Trust boundary too: the host records the run's starting user message in the details of a design tool's result.
const turnDetails = Compile(Type.Object({ turnId: Type.Optional(Type.String({ minLength: 1 })) }));

/** The arguments of a `design_write` call, or undefined when they do not fit. */
export function readWriteArgs(
	args: unknown,
): (Design & { positions: Record<string, { x: number; y: number }> }) | undefined {
	if (!writeArgs.Check(args)) return undefined;
	return {
		name: args.name,
		title: args.title,
		kind: args.kind,
		html: args.html,
		viewports: designViewports(args.kind, args.viewports),
		positions: args.positions ?? {},
	};
}

/** The arguments of a `design_edit` call, or undefined when they do not fit. */
export function readEditArgs(args: unknown): { name: string; edits: DesignEdit[] } | undefined {
	return editArgs.Check(args) ? { name: args.name, edits: args.edits } : undefined;
}

/** The designs a snapshot entry carries, or undefined when its data does not fit. */
export function readSnapshot(data: unknown): Design[] | undefined {
	if (!snapshotData.Check(data)) return undefined;
	return data.designs.map((design) => ({ ...design, viewports: designViewports(design.kind, design.viewports) }));
}

function designViewports(kind: DesignKind, viewports: Viewport[] | undefined): Viewport[] {
	if (kind === "deck") return [];
	return viewports ? VIEWPORTS.filter((viewport) => viewports.includes(viewport)) : [...VIEWPORTS];
}

/**
 * The HTML after the edits, or why they do not apply: each `oldText` must match exactly once in the HTML as the edits
 * before it left it, and the result must stay within the limit.
 */
export function applyEdits(
	html: string,
	edits: DesignEdit[],
): { kind: "ok"; html: string } | { kind: "failed"; reason: string } {
	let next = html;
	for (const [index, edit] of edits.entries()) {
		const at = next.indexOf(edit.oldText);
		if (at === -1) return { kind: "failed", reason: `Edit ${index + 1}: oldText was not found in the design.` };
		if (next.indexOf(edit.oldText, at + 1) !== -1) {
			return {
				kind: "failed",
				reason: `Edit ${index + 1}: oldText matches more than once; give more of the text around it.`,
			};
		}
		next = next.slice(0, at) + edit.newText + next.slice(at + edit.oldText.length);
	}
	if (next.length > DESIGN_HTML_LIMIT) {
		return { kind: "failed", reason: `The design would be longer than ${DESIGN_HTML_LIMIT} characters.` };
	}
	return { kind: "ok", html: next };
}

/**
 * How many slides a deck's HTML has: its `<section data-slide>` elements. Scripts are dropped first so a section
 * spelled inside one does not count, then comments; the page's script counts the elements the browser parses.
 */
export function slideCount(html: string): number {
	const body = html.replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, "").replace(/<!--[\s\S]*?-->/g, "");
	return Math.min((body.match(/<section\b[^>]*\bdata-slide\b/gi) ?? []).length, SLIDE_LIMIT);
}

// Designs are replaced whole when they change, so a summary (and the hash of up to 300,000 characters) is made once.
const summaries = new WeakMap<Design, DesignSummary>();

/** What windows know of a design. */
export function summarize(design: Design): DesignSummary {
	const known = summaries.get(design);
	if (known) return known;
	const summary: DesignSummary = {
		name: design.name,
		title: design.title,
		kind: design.kind,
		viewports: design.viewports,
		slides: design.kind === "deck" ? slideCount(design.html) : 0,
		hash: createHash("sha256").update(design.html).digest("hex").slice(0, 16),
	};
	summaries.set(design, summary);
	return summary;
}

/** The replay of a branch, from nothing. */
export function replayBranch(branch: readonly SessionEntry[]): DesignReplay {
	return replayFrom(emptyReplay(), branch);
}

function emptyReplay(): DesignReplay {
	return { designs: [], places: {}, turns: new Map(), undone: new Set(), calls: new Map() };
}

/**
 * The replay after more entries of the branch. Undo entries are read first: a turn undone later skips its calls
 * from the start, so an undo is always replayed from nothing (the store does that).
 */
function replayFrom(start: DesignReplay, entries: readonly SessionEntry[]): DesignReplay {
	const designs = new Map(start.designs.map((design) => [design.name, design]));
	const places = { ...start.places };
	const turns = new Map([...start.turns].map(([turn, names]) => [turn, new Set(names)]));
	const undone = new Set(start.undone);
	for (const entry of entries) {
		if (entry.type === "custom" && entry.customType === DESIGN_UNDO_ENTRY && undoData.Check(entry.data)) {
			undone.add(entry.data.turnId);
		}
	}
	// The user message a call falls back to when its result records no run start; null before the first.
	let turn: string | null = start.turns.size > 0 ? lastTurn(start) : null;
	// The design calls read, by id, until their results come.
	const calls = new Map(start.calls);
	for (const entry of entries) {
		if (entry.type === "custom") {
			if (entry.customType === DESIGN_SNAPSHOT_ENTRY) {
				for (const design of readSnapshot(entry.data) ?? []) setDesign(designs, design);
			} else if (entry.customType === DESIGN_LAYOUT_ENTRY && layoutData.Check(entry.data)) {
				for (const [key, place] of Object.entries(entry.data.places)) {
					if (place === null) delete places[key];
					else places[key] = place;
				}
			}
			continue;
		}
		if (entry.type !== "message") continue;
		const message = entry.message;
		if (message.role === "user") {
			turn = entry.id;
			if (!turns.has(turn)) turns.set(turn, new Set());
			continue;
		}
		if (message.role === "assistant") {
			for (const block of message.content) {
				if (block.type === "toolCall" && DESIGN_CHANGES.has(block.name)) {
					calls.set(block.id, { name: block.name, args: block.arguments });
				}
			}
			continue;
		}
		if (message.role !== "toolResult") continue;
		const call = calls.get(message.toolCallId);
		calls.delete(message.toolCallId);
		if (!call || message.isError) continue;
		// The run's starting user message, which the host records in the result, when this branch has it: a steer or
		// follow-up message sent while the run went on does not start a turn of its own. Older branches have no
		// record, so the call falls back to the user message before it.
		const recorded = turnDetails.Check(message.details) ? message.details.turnId : undefined;
		const owner = recorded !== undefined && turns.has(recorded) ? recorded : turn;
		// An undone turn still names the designs it changed, so undo can say it was undone.
		const changed =
			owner !== null && undone.has(owner)
				? calledName(call.args)
				: replayCall(designs, places, call.name, call.args);
		if (changed && owner !== null) turns.get(owner)?.add(changed);
	}
	return { designs: [...designs.values()], places, turns, undone, calls };
}

// The tools whose calls change designs.
const DESIGN_CHANGES = new Set([DESIGN_WRITE_TOOL_NAME, DESIGN_EDIT_TOOL_NAME]);

// The design a call names, read without applying it.
function calledName(args: unknown): string | undefined {
	if (typeof args !== "object" || args === null) return undefined;
	const name = new Map(Object.entries(args)).get("name");
	return typeof name === "string" ? name : undefined;
}

// The turn the replay ended in: turns keep the order their user messages came in.
function lastTurn(replay: DesignReplay): string | null {
	return [...replay.turns.keys()].at(-1) ?? null;
}

// Applies one call that succeeded; returns the design it changed.
function replayCall(
	designs: Map<string, Design>,
	places: Record<string, ArtboardPlace>,
	name: string,
	args: unknown,
): string | undefined {
	if (name === DESIGN_WRITE_TOOL_NAME) {
		const written = readWriteArgs(args);
		if (!written) return undefined;
		const { positions, ...design } = written;
		setDesign(designs, design);
		// The agent's places never move an artboard the user placed.
		for (const [key, place] of Object.entries(positions)) {
			if (!places[key]?.user) places[key] = { x: place.x, y: place.y, user: false };
		}
		return design.name;
	}
	if (name === DESIGN_EDIT_TOOL_NAME) {
		const edit = readEditArgs(args);
		const design = edit && designs.get(edit.name);
		if (!edit || !design) return undefined;
		const result = applyEdits(design.html, edit.edits);
		if (result.kind !== "ok") return undefined;
		designs.set(design.name, { ...design, html: result.html });
		return design.name;
	}
	return undefined;
}

// A design written again keeps its place in the order; a new one goes last, up to the limit.
function setDesign(designs: Map<string, Design>, design: Design): void {
	if (!designs.has(design.name) && designs.size >= DESIGN_LIMIT) return;
	designs.set(design.name, design);
}

/** Why a turn's designs cannot go back: a later turn that was not undone changed one of them. */
export function undoBlockers(replay: DesignReplay, turnId: string): string[] {
	const names = replay.turns.get(turnId);
	if (!names || names.size === 0) return [];
	const order = [...replay.turns.keys()];
	const later = order.slice(order.indexOf(turnId) + 1).filter((turn) => !replay.undone.has(turn));
	return [...names].filter((name) => later.some((turn) => replay.turns.get(turn)?.has(name)));
}

// The call ids of the tool results on entries: a pending call whose result arrived is found without a scan.
function rememberResults(results: Set<string>, entries: readonly SessionEntry[]): void {
	for (const entry of entries) {
		if (entry.type === "message" && entry.message.role === "toolResult") results.add(entry.message.toolCallId);
	}
}

/**
 * The designs of one session's branch, replayed as the branch grows. The branch is read again when its last known
 * entry is no longer on it (fork, tree, a new session) or an undo entry arrived; otherwise only the new entries.
 *
 * A tool's result reaches the branch only after its call returned, so the next call of the same run would not see
 * it yet: calls that succeeded are kept as pending until their result is on the branch, and apply on top of it.
 * Applying them makes new Design objects (and so new hashes), so the result is kept until the branch or the pending
 * calls change instead of being made on every read.
 */
export class DesignStore {
	private readonly branch: () => readonly SessionEntry[];
	private replay: DesignReplay = emptyReplay();
	private last: string | null = null;
	private length = 0;
	private pending: Array<{ callId: string; name: string; args: unknown }> = [];
	private results = new Set<string>();
	// What `current` is: the pending calls applied to a branch replay, kept while both stay the same.
	private pendingVersion = 0;
	private applied: { branch: DesignReplay; version: number; replay: DesignReplay } | null = null;

	constructor(branch: () => readonly SessionEntry[]) {
		this.branch = branch;
	}

	/** A design tool's call that succeeded, before its result is on the branch. */
	called(callId: string, name: string, args: unknown): void {
		this.pending.push({ callId, name, args });
		this.pendingVersion += 1;
	}

	/** The designs as they are now: the branch's, and the calls that succeeded since. */
	current(): DesignReplay {
		const replay = this.branchReplay();
		if (this.pending.length === 0) return replay;
		const kept = this.pending.filter((call) => !this.results.has(call.callId));
		if (kept.length !== this.pending.length) {
			this.pending = kept;
			this.pendingVersion += 1;
		}
		if (this.pending.length === 0) {
			this.applied = null;
			return replay;
		}
		if (this.applied?.branch === replay && this.applied.version === this.pendingVersion) return this.applied.replay;
		const designs = new Map(replay.designs.map((design) => [design.name, design]));
		const places = { ...replay.places };
		for (const call of this.pending) replayCall(designs, places, call.name, call.args);
		const applied: DesignReplay = { ...replay, designs: [...designs.values()], places };
		this.applied = { branch: replay, version: this.pendingVersion, replay: applied };
		return applied;
	}

	private branchReplay(): DesignReplay {
		const branch = this.branch();
		const known = this.last === null ? -1 : this.length - 1;
		const continues = known === -1 ? this.length === 0 : branch[known]?.id === this.last;
		const added = continues ? branch.slice(known + 1) : branch;
		if (added.length === 0 && continues) return this.replay;
		const undoes = added.some((entry) => entry.type === "custom" && entry.customType === DESIGN_UNDO_ENTRY);
		this.replay = continues && !undoes ? replayFrom(this.replay, added) : replayBranch(branch);
		if (continues) {
			rememberResults(this.results, added);
		} else {
			this.results.clear();
			rememberResults(this.results, branch);
		}
		this.last = branch.at(-1)?.id ?? null;
		this.length = branch.length;
		return this.replay;
	}

	/** The run settled: every call's result is on the branch, or never will be (an aborted run). */
	settled(): void {
		this.pending = [];
		this.pendingVersion += 1;
		this.applied = null;
	}

	/** A design by its name. */
	get(name: string): Design | undefined {
		return this.current().designs.find((design) => design.name === name);
	}

	/** Starts over: the next read replays the whole branch. */
	reset(): void {
		this.pending = [];
		this.pendingVersion += 1;
		this.applied = null;
		this.replay = emptyReplay();
		this.last = null;
		this.length = 0;
		this.results.clear();
	}
}
