// Uploads the release electron-builder built in release/ to the update server (design §11): the installers and their
// blockmaps, then the feed's metadata, go into a staging folder over SSH and are moved into the platform's folder of
// update.diffra.dev, metadata last, so clients never see metadata for files that are not there yet. Earlier versions
// stay: electron-updater reads the installed version's blockmap for a differential download. Run it on the machine
// that built the release (Windows for win, the Mac for mac). The server comes from the environment, never the repo:
//   DIFFRA_DEPLOY_HOST, DIFFRA_DEPLOY_USER   required
//   DIFFRA_DEPLOY_PORT                       SSH port, default 22
//   DIFFRA_DEPLOY_KEY                        private key file, default: ssh's own choice
//   DIFFRA_UPDATE_DIR                        the folder update.diffra.dev serves, default /var/www/diffra-update
// Usage: node scripts/release.ts win|mac [--dry-run]; --dry-run prints the plan and connects nowhere.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { METADATA, type ReleaseCommand, releasePlan, releaseServer } from "./release-plan.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const output = join(root, "release");
const [platform, ...flags] = process.argv.slice(2);
if (platform !== "win" && platform !== "mac") fail("Usage: node scripts/release.ts win|mac [--dry-run]");
const server = releaseServer(process.env);
if (server.kind === "refused") fail(server.reason);
const metadataPath = join(output, METADATA[platform]);
if (!existsSync(metadataPath)) fail(`No ${METADATA[platform]} in release/: run npm run dist:${platform} first.`);
const plan = releasePlan({
	platform,
	version: packageVersion(),
	metadata: readFileSync(metadataPath, "utf8"),
	exists: (name) => existsSync(join(output, name)),
	server: server.value,
	stamp: new Date().toISOString().replace(/\D/g, "").slice(0, 14),
});
if (plan.kind === "refused") fail(plan.reason);

const { version, files, staging, target, commands } = plan.value;
console.log(`Diffra ${version} for ${platform}: ${files.length} files to ${server.value.host}:${target}`);
for (const name of files) console.log(`  ${name} (${statSync(join(output, name)).size} bytes)`);
console.log(`Staging folder: ${staging}`);
for (const command of commands) console.log(`$ ${command.program} ${command.args.join(" ")}`);
if (flags.includes("--dry-run")) process.exit(0);
for (const command of commands) run(command);
console.log(`Released ${version} to ${target}.`);

// The app's version: the one the metadata must name. Trust boundary: a file on disk.
function packageVersion(): string {
	const manifest: unknown = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
	const version = typeof manifest === "object" && manifest !== null && "version" in manifest ? manifest.version : null;
	if (typeof version !== "string") fail("package.json has no version.");
	return version;
}

function run(command: ReleaseCommand) {
	const result = spawnSync(command.program, command.args, { cwd: output, stdio: "inherit" });
	if (result.error || result.status !== 0) {
		console.error(result.error ?? `${command.program} exited with ${result.status}`);
		fail(`Stopped. Files already moved in stay; ${staging} may be left on the server.`);
	}
}

function fail(message: string): never {
	console.error(message);
	process.exit(1);
}
