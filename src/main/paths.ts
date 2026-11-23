// Comparing folders as the file system sees them: git and the CLI's trust store keep real paths (links resolved), and
// a folder may be reached through a link (a temp folder behind a junction); Windows compares paths without case.
import { realpathSync } from "node:fs";
import { resolve } from "node:path";

/** A test for paths naming the same folder as `folder`, through links and, on Windows, in any case. */
export function samePath(folder: string): (path: string) => boolean {
	const own = normalize(folder);
	return (path) => normalize(path) === own;
}

function normalize(path: string): string {
	let real = resolve(path);
	try {
		real = realpathSync.native(real);
	} catch {
		// A folder that is gone compares as written.
	}
	return process.platform === "win32" ? real.toLowerCase() : real;
}
