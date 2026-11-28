// What "Undo this turn" would do, said before anything is written. The SDK restores a turn's files all together or
// refuses, changing nothing; before it writes, what it tells hosts is each file's record (whether a version was kept)
// and which later turns changed which files. Whether a file changed on disk since the turn is found only when the
// undo tries. Commands are not tracked at all: the turn's shell commands are listed, as what the undo leaves alone.
// The turn's designs go back with it (design §8, Designs) unless a later turn changed one of them.
import type { SessionEntry, TurnFileChanges } from "@diffra-ai/cli";
import type { UndoPreview } from "../shared/ipc.ts";
import { type DesignReplay, undoBlockers } from "./designs.ts";
import { TERMINAL_RUN_TOOL_NAME } from "./desktop-tools.ts";
import { shortPath, stringField } from "./transcript-steps.ts";

// The tools that run shell commands, whose changes to files the SDK's per-turn record leaves out.
const COMMAND_TOOLS = new Set(["bash", "powershell", TERMINAL_RUN_TOOL_NAME]);

/**
 * The preview of undoing `turnId`, from the branch's turns (oldest first), entries and designs, with paths relative
 * to `cwd`; `running` says a run goes on, during which the SDK refuses. A turn that changed designs and no file has
 * no record of the SDK's.
 */
export function undoPreview(
	turns: readonly TurnFileChanges[],
	turnId: string,
	branch: readonly SessionEntry[],
	cwd: string,
	running: boolean,
	designs: DesignReplay,
): UndoPreview {
	const index = turns.findIndex((turn) => turn.turnId === turnId);
	const turn = turns[index];
	const changed = [...(designs.turns.get(turnId) ?? [])];
	if (!turn && changed.length === 0) throw new Error("The branch has no record of this turn.");
	const later = new Set(
		turns
			.slice(index + 1)
			.filter((other) => !other.undone)
			.flatMap((other) => other.files.map((file) => file.path)),
	);
	const files = (turn?.files ?? []).map((file) => ({
		path: shortPath(file.path, cwd),
		kind: file.kind,
		blocked: !file.undoable ? ("no-version" as const) : later.has(file.path) ? ("later-turn" as const) : null,
	}));
	const blockers = new Set(undoBlockers(designs, turnId));
	const designList = changed.map((name) => ({ name, blocked: blockers.has(name) }));
	const undone = turn ? turn.undone : designs.undone.has(turnId);
	const refusal = undone
		? "already-undone"
		: running
			? "running"
			: files.some((file) => file.blocked !== null) || blockers.size > 0
				? "blocked"
				: null;
	return { files, designs: designList, commands: turnCommands(branch, turnId), refusal };
}

// The commands the turn's calls ran: from the message that started it to the next user message.
function turnCommands(branch: readonly SessionEntry[], turnId: string): string[] {
	const start = branch.findIndex((entry) => entry.id === turnId);
	if (start === -1) return [];
	const commands: string[] = [];
	for (const entry of branch.slice(start + 1)) {
		if (entry.type !== "message") continue;
		if (entry.message.role === "user") break;
		if (entry.message.role !== "assistant") continue;
		for (const block of entry.message.content) {
			if (block.type !== "toolCall" || !COMMAND_TOOLS.has(block.name)) continue;
			const command = stringField(block.arguments, "command")?.trim();
			if (command) commands.push(command.split("\n")[0] ?? command);
		}
	}
	return commands;
}
