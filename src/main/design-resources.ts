// The desktop's bundled design content (design §8, Designs): the `design` skill, and the design systems and deck
// templates taken from nexu-io/open-design (credited in resources/design/NOTICE). The packaged app has them in its
// resources folder, outside app.asar; a development build reads the repository's folder. The skill reaches desktop
// sessions through `resources_discover`; the rest is read with `design_read`, which a session on a server can use
// too, since its read tool reads the server's files.
import { readdir, readFile, realpath, stat } from "node:fs/promises";
import { isAbsolute, join, relative, sep } from "node:path";
import type { InlineExtension } from "@diffra-ai/cli";

// A resource larger than this is not read into the conversation.
const RESOURCE_LIMIT = 200_000;

/** The folder of the bundled design content. */
export function designResourceFolder(packaged: boolean, resourcesPath: string, appPath: string): string {
	return packaged ? join(resourcesPath, "design") : join(appPath, "resources", "design");
}

/** The extension that gives desktop sessions the `design` skill. */
export function designSkill(folder: string): InlineExtension {
	return {
		name: "desktop-design-skill",
		hidden: true,
		factory: (diffra) => {
			diffra.on("resources_discover", async () => ({ skillPaths: [join(folder, "skill")] }));
		},
	};
}

/**
 * A bundled resource's text by its path under the folder (`systems/<name>/DESIGN.md`), or for "" (or a folder) the
 * list of files under it. Paths are resolved through links and kept inside the folder: the model names them.
 */
export async function readDesignResource(folder: string, path: string): Promise<string> {
	const base = await realpath(folder);
	const clean = path.replaceAll("\\", "/").replace(/^\/+/, "");
	let full: string;
	try {
		full = await realpath(join(base, clean));
	} catch {
		throw new Error(`There is no design resource ${path}. ${await listing(base, base)}`);
	}
	const from = relative(base, full);
	if (from === ".." || from.startsWith(`..${sep}`) || isAbsolute(from)) {
		throw new Error(`${path} is not a design resource.`);
	}
	const found = await stat(full);
	if (found.isDirectory()) return listing(base, full);
	if (found.size > RESOURCE_LIMIT) throw new Error(`${path} is larger than ${RESOURCE_LIMIT} bytes.`);
	return readFile(full, "utf8");
}

async function listing(base: string, folder: string): Promise<string> {
	const files = await readdir(folder, { recursive: true, withFileTypes: true });
	const names = files
		.filter((entry) => entry.isFile())
		.map((entry) => relative(base, join(entry.parentPath, entry.name)).split(sep).join("/"))
		.sort();
	return names.length > 0 ? `The design resources:\n${names.join("\n")}` : "There are no design resources.";
}
