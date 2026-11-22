// Builds the site and replaces the live diffra.dev files over SSH in one swap, so visitors never
// see a half-uploaded site. Connection details come from the environment, never from the repo:
//   DIFFRA_DEPLOY_HOST, DIFFRA_DEPLOY_USER   required
//   DIFFRA_DEPLOY_PORT                       SSH port, default 22
//   DIFFRA_DEPLOY_KEY                        private key file, default: ssh's own choice
//   DIFFRA_SITE_DIR                          web root on the server, default /var/www/diffra-site
import { spawnSync } from "node:child_process";
import { rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(fileURLToPath(import.meta.url));
const host = required("DIFFRA_DEPLOY_HOST");
const user = required("DIFFRA_DEPLOY_USER");
const port = process.env.DIFFRA_DEPLOY_PORT || "22";
const key = process.env.DIFFRA_DEPLOY_KEY;
const siteDir = process.env.DIFFRA_SITE_DIR || "/var/www/diffra-site";
const stamp = new Date().toISOString().replace(/\D/g, "").slice(0, 14);
const archive = `site-${stamp}.tar.gz`;
const remoteArchive = `/tmp/diffra-${archive}`;
const sshOptions = ["-o", "BatchMode=yes", ...(key ? ["-o", "IdentitiesOnly=yes", "-i", key] : [])];

run("node", [join(root, "build.mjs")]);
// Relative paths only: GNU tar (Git Bash) reads "D:\..." as a remote host.
run("tar", ["-czf", archive, "-C", "dist", "."], root);
try {
	run("scp", [...sshOptions, "-P", port, archive, `${user}@${host}:${remoteArchive}`], root);
	const next = `${siteDir}.next-${stamp}`;
	const previous = `${siteDir}.previous-${stamp}`;
	const script = [
		"set -eu",
		`mkdir -p '${next}'`,
		`tar -xzf '${remoteArchive}' -C '${next}'`,
		`find '${next}' -type d -exec chmod 755 {} +`,
		`find '${next}' -type f -exec chmod 644 {} +`,
		`mv '${siteDir}' '${previous}'`,
		`mv '${next}' '${siteDir}'`,
		`rm -rf '${previous}' '${remoteArchive}'`,
		`echo "deployed to ${siteDir}"`,
	].join(" && ");
	run("ssh", [...sshOptions, "-p", port, `${user}@${host}`, script]);
} finally {
	rmSync(join(root, archive), { force: true });
}

function required(name) {
	const value = process.env[name];
	if (!value) {
		console.error(`Set ${name} before deploying (see the header of website/deploy.mjs).`);
		process.exit(1);
	}
	return value;
}

function run(command, args, cwd) {
	const result = spawnSync(command, args, { cwd, stdio: "inherit" });
	if (result.error) throw result.error;
	if (result.status !== 0) {
		console.error(`${command} exited with ${result.status}`);
		process.exit(result.status ?? 1);
	}
}
