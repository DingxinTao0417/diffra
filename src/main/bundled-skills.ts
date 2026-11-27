// The agent core's bundled skills live in its package, which the packaged app keeps in app.asar. The model reads a
// skill's files with the app's own tools, which read the asar, but a skill's scripts run in other programs (Python
// runs ui-ux-pro-max's search tool), which cannot. electron-builder unpacks the skills folder (asarUnpack), so the
// skills extension is given the unpacked copy's paths.
import { sep } from "node:path";
import type {
	ExtensionAPI,
	ExtensionHandler,
	InlineExtension,
	ResourcesDiscoverEvent,
	ResourcesDiscoverResult,
} from "@diffra-ai/cli";

const ASAR = `${sep}app.asar${sep}`;
const UNPACKED = `${sep}app.asar.unpacked${sep}`;

/** A path inside app.asar as the same path in its unpacked copy; other paths stay as they are. */
export function unpackedPath(path: string): string {
	return path.replace(ASAR, UNPACKED);
}

/** The built-in skills extension with its skill folders outside the asar; other extensions stay as they are. */
export function withUnpackedSkills(extension: InlineExtension): InlineExtension {
	if (typeof extension === "function" || !extension.builtin || extension.name !== "skills") return extension;
	return {
		...extension,
		factory: (diffra) => {
			// `on` is overloaded per event, which a wrapper cannot spell out; only resources_discover's result changes.
			const forward = diffra.on as (event: string, handler: unknown) => () => void;
			const on = (event: string, handler: unknown): (() => void) => {
				if (event !== "resources_discover") return forward(event, handler);
				const discover = handler as ExtensionHandler<ResourcesDiscoverEvent, ResourcesDiscoverResult>;
				return diffra.on("resources_discover", async (discovered, ctx) => {
					const result = await discover(discovered, ctx);
					return result?.skillPaths ? { ...result, skillPaths: result.skillPaths.map(unpackedPath) } : result;
				});
			};
			return extension.factory({ ...diffra, on: on as ExtensionAPI["on"] });
		},
	};
}
