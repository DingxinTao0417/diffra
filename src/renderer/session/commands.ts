// The `/` commands of the composer: Diffra Desktop's own, which run in the app instead of going to the agent
// (as the CLI's built-in commands run in the CLI), and the session's: its extensions' commands, prompt
// templates and skills, which the SDK runs or expands when the message is sent.
import type { SlashCommand } from "../../shared/ipc.ts";
import type { StringKey } from "../../shared/strings.ts";

/** The commands Diffra Desktop runs itself. */
export type DesktopCommandName = "compact" | "fork" | "clone" | "copy" | "name" | "export" | "session" | "new";

/** A command the composer offers. */
export type CommandOption =
	| { kind: "desktop"; name: DesktopCommandName; description: StringKey; hint: string | null }
	| { kind: "session"; command: SlashCommand };

export const DESKTOP_COMMANDS: Array<Extract<CommandOption, { kind: "desktop" }>> = [
	{ kind: "desktop", name: "compact", description: "command.compact", hint: "[instructions]" },
	{ kind: "desktop", name: "fork", description: "command.fork", hint: null },
	{ kind: "desktop", name: "clone", description: "command.clone", hint: null },
	{ kind: "desktop", name: "copy", description: "command.copy", hint: null },
	{ kind: "desktop", name: "name", description: "command.name", hint: "<name>" },
	{ kind: "desktop", name: "export", description: "command.export", hint: null },
	{ kind: "desktop", name: "session", description: "command.session", hint: null },
	{ kind: "desktop", name: "new", description: "command.new", hint: null },
];

/** The desktop command a message runs, with the text after its name, or null for a message for the agent. */
export function desktopCommand(text: string): { name: DesktopCommandName; args: string } | null {
	const match = /^\/(\S+)(?:\s+([\s\S]*))?$/.exec(text.trim());
	const command = DESKTOP_COMMANDS.find(({ name }) => name === match?.[1]);
	return command ? { name: command.name, args: match?.[2]?.trim() ?? "" } : null;
}

/** The name a command option is typed as, without the slash. */
export function optionName(option: CommandOption): string {
	return option.kind === "desktop" ? option.name : option.command.name;
}
