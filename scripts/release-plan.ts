// The plan of the release script (scripts/release.ts): which files of electron-builder's output in release/ go to the
// update server, in which order and to which paths, and the ssh and scp commands that move them there. It reads no
// file and connects nowhere, so the tests check the plan as it is.

/** The platform a release is built and uploaded from, named as the update server's folders are. */
export type ReleasePlatform = "win" | "mac";

/** The update server, from the publishing machine's environment. */
export interface ReleaseServer {
	host: string;
	user: string;
	port: string;
	/** The private key file; null leaves the choice to ssh. */
	key: string | null;
	/** The folder nginx serves update.diffra.dev from, with a folder per platform in it. */
	root: string;
}

/** One program the release runs, with its arguments. scp runs in release/ and names the files there by name. */
export interface ReleaseCommand {
	program: "ssh" | "scp";
	args: string[];
}

export interface ReleasePlan {
	version: string;
	/** The files uploaded, in the order they are moved in: each installer and its blockmap, the metadata last. */
	files: string[];
	/** Where the files are uploaded first: next to the served folder, so moving them in is a rename. */
	staging: string;
	/** The platform's served folder. */
	target: string;
	commands: ReleaseCommand[];
}

export type Planned<T> = { kind: "ok"; value: T } | { kind: "refused"; reason: string };

/** The feed's metadata electron-builder writes for each platform; electron-updater reads it first. */
export const METADATA: Record<ReleasePlatform, string> = { win: "latest.yml", mac: "latest-mac.yml" };

const DEFAULT_ROOT = "/var/www/diffra-update";

/** The server from DIFFRA_DEPLOY_HOST and DIFFRA_DEPLOY_USER (required), _PORT (22), _KEY and DIFFRA_UPDATE_DIR. */
export function releaseServer(env: Record<string, string | undefined>): Planned<ReleaseServer> {
	const host = env.DIFFRA_DEPLOY_HOST;
	const user = env.DIFFRA_DEPLOY_USER;
	if (!host || !user) {
		const missing = [host ? "" : "DIFFRA_DEPLOY_HOST", user ? "" : "DIFFRA_DEPLOY_USER"].filter(Boolean);
		return refused(`Set ${missing.join(" and ")} before releasing (see the header of scripts/release.ts).`);
	}
	const root = (env.DIFFRA_UPDATE_DIR || DEFAULT_ROOT).replace(/\/+$/, "");
	// The folders go into the server's shell in single quotes, so they hold no quote, space or `..`.
	if (!/^\/[\w./-]+$/.test(root) || root.split("/").includes("..")) {
		return refused(`DIFFRA_UPDATE_DIR must be an absolute path of letters, digits, ".", "_", "-" and "/": ${root}`);
	}
	return {
		kind: "ok",
		value: { host, user, port: env.DIFFRA_DEPLOY_PORT || "22", key: env.DIFFRA_DEPLOY_KEY || null, root },
	};
}

/**
 * The plan to upload `version` of `platform` from release/: the files its metadata names with their blockmaps, then
 * the metadata. Refused when the metadata is for another version, names nothing or a file that is no plain name, or
 * when a file or blockmap is missing.
 */
export function releasePlan(input: {
	platform: ReleasePlatform;
	version: string;
	metadata: string;
	exists: (name: string) => boolean;
	server: ReleaseServer;
	stamp: string;
}): Planned<ReleasePlan> {
	const { platform, server } = input;
	const metadataFile = METADATA[platform];
	const { version, files } = metadataEntries(input.metadata);
	if (version !== input.version) {
		return refused(
			`release/${metadataFile} is for ${version ?? "no version"}, package.json says ${input.version}: build again.`,
		);
	}
	if (files.length === 0) return refused(`release/${metadataFile} names no installer.`);
	const unsafe = files.filter((name) => !/^[\w-][\w.-]*$/.test(name));
	if (unsafe.length > 0) {
		return refused(`release/${metadataFile} names files that are no plain names: ${unsafe.join(", ")}`);
	}
	const uploads = files.flatMap((name) => [name, `${name}.blockmap`]);
	const missing = uploads.filter((name) => !input.exists(name));
	if (missing.length > 0) return refused(`Missing in release/: ${missing.join(", ")}`);

	const ordered = [...uploads, metadataFile];
	const staging = `${server.root}.staging-${platform}-${input.stamp}`;
	const target = `${server.root}/${platform}`;
	const destination = `${server.user}@${server.host}`;
	const options = ["-o", "BatchMode=yes", ...(server.key ? ["-o", "IdentitiesOnly=yes", "-i", server.key] : [])];
	// Renames within one file system are atomic: a client reads the old metadata or the new one, never a file half there.
	const switchIn = [
		"set -eu",
		`mkdir -p '${target}'`,
		`chmod 644 ${ordered.map((name) => `'${staging}/${name}'`).join(" ")}`,
		...ordered.map((name) => `mv '${staging}/${name}' '${target}/${name}'`),
		`rmdir '${staging}'`,
	].join(" && ");
	return {
		kind: "ok",
		value: {
			version,
			files: ordered,
			staging,
			target,
			commands: [
				{ program: "ssh", args: [...options, "-p", server.port, destination, `mkdir -p '${staging}'`] },
				{ program: "scp", args: [...options, "-P", server.port, ...ordered, `${destination}:${staging}/`] },
				{ program: "ssh", args: [...options, "-p", server.port, destination, switchIn] },
			],
		},
	};
}

// The version and the files a feed's metadata names. electron-builder writes it as YAML with one `version:` line and
// a `- url:` line per file; values may be quoted.
function metadataEntries(text: string): { version: string | null; files: string[] } {
	let version: string | null = null;
	const files: string[] = [];
	for (const line of text.split(/\r?\n/)) {
		const entry = /^(version|\s*-\s+url):\s*(.*?)\s*$/.exec(line);
		if (!entry) continue;
		const value = (entry[2] ?? "").replace(/^(['"])(.*)\1$/, "$2");
		if (entry[1] === "version") version = value;
		else files.push(value);
	}
	return { version, files };
}

function refused(reason: string): { kind: "refused"; reason: string } {
	return { kind: "refused", reason };
}
