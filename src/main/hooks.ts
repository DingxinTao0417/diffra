// The hooks Settings › Hooks lists: the `hooks` setting of the user's settings.json and of a project's
// `.diffra/settings.json`, read with the rules of the CLI's hooks extension (docs/hooks.md), and `disableAllHooks`.
// The SDK has no setter for either (proposed core prerequisite C41), and settings.json is written only under its
// lock, so the page lists them read-only and opens the files.
import { join } from "node:path";
import { SettingsManager } from "@diffra-ai/cli";
import {
	HOOK_EVENTS,
	type HookEvent,
	type HookInfo,
	type HooksView,
	type ResourceScope,
} from "../shared/extensions.ts";
import type { ProjectContext } from "./cli-settings.ts";

// Events of other agents the CLI names when a settings file uses them.
const UNSUPPORTED_EVENTS = new Set([
	"PostToolBatch",
	"UserPromptExpansion",
	"SessionDelete",
	"MessageDisplay",
	"Notification",
	"PermissionRequest",
	"PermissionDenied",
	"TodoCreated",
	"TodoCompleted",
	"InstructionsLoaded",
]);

/** The hooks of the user's settings and, when a project is named, of its settings file (marked when untrusted). */
export function readHooks(agentDir: string, project: ProjectContext | null): HooksView {
	const user = SettingsManager.create(agentDir, agentDir, { projectTrusted: false }).getGlobalSettings();
	const projectSettings =
		project && SettingsManager.create(project.folder, agentDir, { projectTrusted: true }).getProjectSettings();
	const warnings: string[] = [];
	const hooks = [
		...(projectSettings ? parseHooks(projectSettings.hooks, "project", warnings) : []),
		...parseHooks(user.hooks, "user", warnings),
	];
	const projectDisables = project?.trusted ? projectSettings?.disableAllHooks : undefined;
	return {
		hooks,
		disabled: (projectDisables ?? user.disableAllHooks) === true,
		userFile: join(agentDir, "settings.json"),
		project: project && {
			folder: project.folder,
			file: join(project.folder, ".diffra", "settings.json"),
			trusted: project.trusted,
		},
		warnings,
	};
}

/** One file's `hooks` setting as rows: an event's groups, each group's hooks; what the CLI skips becomes a warning. */
export function parseHooks(value: unknown, scope: ResourceScope, warnings: string[]): HookInfo[] {
	if (value === undefined) return [];
	if (!isRecord(value)) {
		warnings.push('The "hooks" setting must be an object of event names.');
		return [];
	}
	return Object.entries(value).flatMap(([event, groups]) => {
		const known = HOOK_EVENTS.find((name) => name === event);
		if (!known) {
			warnings.push(
				UNSUPPORTED_EVENTS.has(event)
					? `Hook event "${event}" is not supported by diffra; its hooks are ignored.`
					: `Invalid hook event name: ${event}`,
			);
			return [];
		}
		if (!Array.isArray(groups)) {
			warnings.push(`Hooks for ${event} must be an array of matcher groups.`);
			return [];
		}
		return groups.flatMap((group: unknown) => parseGroup(group, known, scope, warnings));
	});
}

function parseGroup(group: unknown, event: HookEvent, scope: ResourceScope, warnings: string[]): HookInfo[] {
	if (!isRecord(group) || !Array.isArray(group.hooks)) {
		warnings.push(`A ${event} hook group without a "hooks" array was skipped.`);
		return [];
	}
	const matcher = typeof group.matcher === "string" ? group.matcher : null;
	return group.hooks.flatMap((entry: unknown): HookInfo[] => {
		if (!isRecord(entry)) {
			warnings.push(`A ${event} hook that is not an object was skipped.`);
			return [];
		}
		const type = entry.type;
		if (type !== "command" && type !== "http" && type !== "prompt") {
			warnings.push(`A ${event} hook with unknown type "${String(type)}" was skipped.`);
			return [];
		}
		const field = type === "command" ? entry.command : type === "http" ? entry.url : entry.prompt;
		if (typeof field !== "string" || field.trim() === "") {
			warnings.push(`A ${event} ${type} hook without its ${type === "http" ? "url" : type} was skipped.`);
			return [];
		}
		return [
			{
				event,
				matcher,
				sequential: group.sequential === true,
				type,
				target: field,
				name: typeof entry.name === "string" ? entry.name : null,
				statusMessage: typeof entry.statusMessage === "string" ? entry.statusMessage : null,
				timeoutSeconds: timeoutOf(entry.timeout, type),
				async: type === "command" && entry.async === true,
				once: type === "http" && entry.once === true,
				model: type === "prompt" && typeof entry.model === "string" ? entry.model : null,
				scope,
			},
		];
	});
}

// A command hook's timeout of 1000 or more is milliseconds; null leaves the CLI's default for the type.
function timeoutOf(value: unknown, type: HookInfo["type"]): number | null {
	const number = type === "command" && typeof value === "string" && value.trim() ? Number(value) : value;
	if (typeof number !== "number" || !Number.isFinite(number) || number <= 0) return null;
	return type === "command" && number >= 1000 ? number / 1000 : number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}
