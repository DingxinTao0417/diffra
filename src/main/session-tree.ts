// The session tree of an open session as the Tree view lists it: each entry of the session file with what its row
// says (the CLI's `/tree` rows, without the terminal's colors), and the full text Copy puts on the clipboard. Tool
// results are named by their calls; paths inside the session's folder show relative to it.
import { formatReadLineRange, type SessionEntry, type SessionManager, type SessionTreeNode } from "@diffra-ai/cli";
import type { SessionTree, TreeEntry, TreeEntryKind, TreeFilter } from "../shared/session-tree.ts";
import { field, shortPath, stringField } from "./transcript-steps.ts";

// A row shows the start of a long message; search reads as much.
const ROW_TEXT = 300;

/** The tree of a session's file, with the entry it is at, and the Tree view's starting filter and question setting. */
export function readTree(
	manager: SessionManager,
	settings: { filter: TreeFilter; skipSummaryQuestion: boolean },
): SessionTree {
	const cwd = manager.getCwd();
	const calls = new Map<string, { name: string; args: unknown }>();
	const entries: TreeEntry[] = [];
	// Depth first, so a tool call is known before its result; the SDK sorts children oldest first.
	const stack = [...manager.getTree()].reverse();
	for (let node = stack.pop(); node; node = stack.pop()) {
		const entry = node.entry;
		if (entry.type === "message" && entry.message.role === "assistant") {
			for (const block of entry.message.content) {
				if (block.type === "toolCall") calls.set(block.id, { name: block.name, args: block.arguments });
			}
		}
		entries.push({
			...describe(entry, calls, cwd),
			id: entry.id,
			parentId: entry.parentId,
			label: node.label ?? null,
			labelAt: labelTime(node),
		});
		stack.push(...[...node.children].reverse());
	}
	return { entries, leafId: manager.getLeafId(), ...settings };
}

/** The whole text of an entry for Copy, as the CLI copies it; null for an entry with nothing to copy. */
export function entryCopyText(entry: SessionEntry): string | null {
	let text: string | undefined;
	switch (entry.type) {
		case "message": {
			const message = entry.message;
			if (message.role === "bashExecution") text = message.command;
			else if ("content" in message) {
				text = contentText(message.content);
				if (!text && message.role === "assistant") text = message.errorMessage;
			}
			break;
		}
		case "custom_message":
			text = contentText(entry.content);
			break;
		case "compaction":
		case "branch_summary":
			text = entry.summary;
			break;
	}
	return text?.trim() ? text : null;
}

/** The CLI's `treeFilterMode` setting as the Tree view's filter. */
export function treeFilter(mode: "default" | "no-tools" | "user-only" | "labeled-only" | "all"): TreeFilter {
	switch (mode) {
		case "user-only":
			return "user";
		case "labeled-only":
			return "labeled";
		default:
			return mode;
	}
}

function describe(
	entry: SessionEntry,
	calls: Map<string, { name: string; args: unknown }>,
	cwd: string,
): TreeEntryKind {
	switch (entry.type) {
		case "message": {
			const message = entry.message;
			switch (message.role) {
				case "user":
					return { kind: "user", text: rowText(contentText(message.content)) };
				case "assistant": {
					const text = rowText(contentText(message.content));
					return {
						kind: "assistant",
						text: text === "" ? null : text,
						ending: replyEnding(message.stopReason),
						error: message.errorMessage ? rowText(message.errorMessage).slice(0, 80) : null,
					};
				}
				case "toolResult": {
					const call = calls.get(message.toolCallId);
					return { kind: "tool", call: call ? callText(call.name, call.args, cwd) : message.toolName };
				}
				case "bashExecution":
					return { kind: "command", command: rowText(message.command) };
				default:
					return { kind: "message", role: message.role };
			}
		}
		case "custom_message":
			return { kind: "custom-message", customType: entry.customType, text: rowText(contentText(entry.content)) };
		case "compaction":
			return { kind: "compaction", tokensBefore: entry.tokensBefore };
		case "branch_summary":
			return { kind: "branch-summary", text: rowText(entry.summary) };
		case "model_change":
			return { kind: "model", model: entry.modelId };
		case "thinking_level_change":
			return { kind: "thinking", level: entry.thinkingLevel };
		case "custom":
			return { kind: "custom", customType: entry.customType };
		case "context_edit":
			return { kind: "context-edit", omitted: entry.replacement === null, target: entry.targetId };
		case "label":
			return { kind: "label", value: entry.label ?? null };
		case "session_info":
			return { kind: "title", name: entry.name ?? null };
		case "usage":
			return { kind: "usage" };
	}
}

// A reply that was stopped, or ended for another reason than finishing or calling tools, shows without text too.
function replyEnding(reason: string | undefined): "stopped" | "failed" | null {
	if (reason === "aborted") return "stopped";
	return reason === undefined || reason === "stop" || reason === "toolUse" ? null : "failed";
}

// A tool call as the CLI's tree names it: the file, command or pattern it works on.
function callText(name: string, args: unknown, cwd: string): string {
	const path = (key: string, fallback = "") => shortPath(stringField(args, key) ?? fallback, cwd) || fallback;
	switch (name) {
		case "read":
			return `read: ${path("path")}${formatReadLineRange(field(args, "offset"), field(args, "limit"))}`;
		case "write":
		case "edit":
			return `${name}: ${path("path")}`;
		case "bash":
		case "powershell": {
			const command = rowText(stringField(args, "command") ?? "");
			return `${name}: ${command.length > 50 ? `${command.slice(0, 50)}…` : command}`;
		}
		case "grep":
			return `grep: /${stringField(args, "pattern") ?? ""}/ in ${path("path", ".")}`;
		case "find":
			return `find: ${stringField(args, "pattern") ?? ""} in ${path("path", ".")}`;
		case "ls":
			return `ls: ${path("path", ".")}`;
		default: {
			const json = JSON.stringify(args) ?? "";
			return `${name}: ${json.length > 40 ? `${json.slice(0, 40)}…` : json}`;
		}
	}
}

function labelTime(node: SessionTreeNode): number | null {
	if (!node.labelTimestamp) return null;
	const at = Date.parse(node.labelTimestamp);
	return Number.isNaN(at) ? null : at;
}

function contentText(content: string | ReadonlyArray<{ type: string; text?: string }>): string {
	if (typeof content === "string") return content;
	return content.map((part) => (part.type === "text" ? (part.text ?? "") : "")).join("");
}

function rowText(text: string): string {
	return text.replace(/\s+/g, " ").trim().slice(0, ROW_TEXT);
}
