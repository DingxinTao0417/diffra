// Packaging with electron-builder (design §11), built locally: `npm run dist:win` on Windows makes the NSIS installer
// for x64, unsigned; `npm run dist:mac` on the Mac makes the dmg and zip for arm64 and x64, signed and notarized with
// the certificate and credentials of that Mac's keychain and environment, never the repo's. Both write the update
// metadata electron-updater's generic provider reads at update.diffra.dev; scripts/release.ts uploads it.
import { rm } from "node:fs/promises";
import { join } from "node:path";
import type { Configuration } from "electron-builder";

// Windows builds run on x64 Windows, where npm already unpacked this Electron: package it instead of fetching it again.
// The Mac builds two architectures, so electron-builder fetches each one's Electron there.
const electronDist = process.platform === "win32" && process.arch === "x64" ? "node_modules/electron/dist" : null;

// What the app runs from: the built app without the end-to-end entry (never the sources, tests, docs or the website),
// and node-pty without its sources, build scripts and the copies its install made. Each platform adds its own patterns
// to these: electron-builder 26 keeps top-level and platform patterns in separate matchers, and a matcher of exclusions
// only copies everything.
const APP_FILES = [
	"out/main/**",
	"out/preload/**",
	"out/renderer/**",
	"!out/main/test-entry.js",
	"!node_modules/node-pty/{binding.gyp,build,deps,scripts,src,third_party,typings}{,/**/*}",
];

// electron-builder leaves every CHANGELOG.md and each package's top-level README.md and examples/ out of node_modules,
// but the agent core reads its own: About's What's new reads its CHANGELOG.md, and the system prompt points the model
// at its README.md, docs and examples.
const AGENT_CORE_DOCS = {
	from: "node_modules/@diffra-ai/cli",
	to: "node_modules/@diffra-ai/cli",
	filter: ["CHANGELOG.md", "README.md", "examples/**/*"],
};

/** Whether the environment holds one of the credential sets electron-builder notarizes with. */
export function hasNotarizationCredentials(env: Record<string, string | undefined>): boolean {
	return Boolean(env.APPLE_API_KEY || env.APPLE_ID || env.APPLE_KEYCHAIN_PROFILE);
}

const config: Configuration = {
	appId: "dev.diffra.desktop",
	productName: "Diffra",
	directories: { output: "release", buildResources: "build" },
	// node-pty loads its prebuilt N-API modules and starts its helpers (OpenConsole.exe, winpty-agent.exe, macOS's
	// spawn-helper) from disk, which an asar archive is not. The agent core's bundled skills run scripts with other
	// programs (Python), which cannot read the asar either (src/main/bundled-skills.ts).
	asarUnpack: ["node_modules/node-pty/**", "node_modules/@diffra-ai/cli/dist/extensions/skills/bundled/**"],
	// The design skill and content (src/main/design-resources.ts), read from disk as the skills are.
	extraResources: [{ from: "resources/design", to: "design" }],
	// The prebuilds load in Electron as they are; a rebuild would fetch Electron's headers and compile node-pty.
	npmRebuild: false,
	electronDist,
	beforePack: (context) => {
		// Without credentials electron-builder skips notarization with a warning, and Gatekeeper blocks the app.
		if (context.electronPlatformName === "darwin" && !hasNotarizationCredentials(process.env)) {
			throw new Error(
				"Notarization needs APPLE_API_KEY, APPLE_API_KEY_ID and APPLE_API_ISSUER (or APPLE_ID, APPLE_APP_SPECIFIC_PASSWORD and APPLE_TEAM_ID, or APPLE_KEYCHAIN_PROFILE) in the environment.",
			);
		}
	},
	afterPack: async (context) => {
		// electron-builder takes a given Electron as it is; remove what it removes from the Electron it fetches.
		if (!electronDist) return;
		await rm(join(context.packager.getResourcesDir(context.appOutDir), "default_app.asar"), { force: true });
		await rm(join(context.appOutDir, "version"), { force: true });
	},
	win: {
		target: [{ target: "nsis", arch: ["x64"] }],
		// Unsigned until a code signing certificate is bought: SmartScreen warns on first run, updates still install.
		signExecutable: false,
		// Only this platform's native binaries of node-pty and the agent's terminal UI.
		files: [
			...APP_FILES,
			AGENT_CORE_DOCS,
			"!node_modules/node-pty/prebuilds/{darwin-*,win32-arm64}{,/**/*}",
			"!node_modules/@diffra-ai/tui/native/{darwin,linux,win32/prebuilds/win32-arm64}{,/**/*}",
		],
		// Only so that electron-builder writes latest.yml: generic publishing uploads nothing, the app sets its feed
		// itself (src/main/updater.ts), and scripts/release.ts uploads.
		publish: { provider: "generic", url: "https://update.diffra.dev/win/" },
	},
	nsis: {
		// The download page (website/build.mjs) links this name.
		// biome-ignore lint/suspicious/noTemplateCurlyInString: electron-builder's own macros, filled in by electron-builder
		artifactName: "Diffra-Setup-${version}.${ext}",
		// A wizard with a directory page instead of the one-click install: people move the app off their system drive.
		oneClick: false,
		allowToChangeInstallationDirectory: true,
	},
	mac: {
		// electron-updater installs from the zip; the dmg is what people download.
		target: [
			{ target: "dmg", arch: ["arm64", "x64"] },
			{ target: "zip", arch: ["arm64", "x64"] },
		],
		// The download page links the dmgs by this name; electron-updater picks the zip whose name says arm64 on Apple
		// silicon.
		// biome-ignore lint/suspicious/noTemplateCurlyInString: electron-builder's own macros, filled in by electron-builder
		artifactName: "Diffra-${version}-${arch}.${ext}",
		category: "public.app-category.developer-tools",
		hardenedRuntime: true,
		entitlements: "build/entitlements.mac.plist",
		entitlementsInherit: "build/entitlements.mac.plist",
		notarize: true,
		// Auto-update on macOS needs a signed app: an unsigned build fails instead.
		forceCodeSigning: true,
		// The Mac's own native binaries only: the signing step would sign the others' too.
		files: [
			...APP_FILES,
			AGENT_CORE_DOCS,
			"!node_modules/node-pty/prebuilds/win32-*{,/**/*}",
			"!node_modules/@diffra-ai/tui/native/{linux,win32}{,/**/*}",
		],
		publish: { provider: "generic", url: "https://update.diffra.dev/mac/" },
	},
};

export default config;
