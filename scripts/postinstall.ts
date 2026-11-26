// Runs after `npm install`: node-pty's published prebuilds lose their executable bit (its tarball has spawn-helper
// at mode 644, and its own post-install script only fixes build/Release), and without it every terminal fails with
// "posix_spawnp failed" on macOS. The bit is set here for the platform's prebuilds, in this folder and so in the
// packaged app, which copies them as they are.
import { chmodSync, existsSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

// The helpers a prebuild starts: a program on macOS, copied files on Windows (whose mode says nothing).
const EXECUTABLES = ["spawn-helper"];

/** Gives the executables of each prebuild folder under `prebuilds` their executable bit; returns what it changed. */
export function fixPrebuildModes(prebuilds: string): string[] {
	if (!existsSync(prebuilds)) return [];
	const fixed: string[] = [];
	for (const platform of readdirSync(prebuilds)) {
		for (const name of EXECUTABLES) {
			const file = join(prebuilds, platform, name);
			if (!existsSync(file)) continue;
			const mode = statSync(file).mode & 0o777;
			if (mode & 0o111) continue;
			chmodSync(file, mode | 0o755);
			fixed.push(file);
		}
	}
	return fixed;
}

if (process.argv[1]?.endsWith("postinstall.ts") === true) {
	fixPrebuildModes(join(import.meta.dirname, "..", "node_modules", "node-pty", "prebuilds"));
}
