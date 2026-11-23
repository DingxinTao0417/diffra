// Build config for the three Electron targets: main, preload and renderer.
import react from "@vitejs/plugin-react";
import { defineConfig } from "electron-vite";
import type { Plugin } from "vite";

// React's hot reload injects an inline script into the dev page, which the page's CSP blocks.
// Only the dev server relaxes it; built apps keep `script-src 'self'`.
const devServerCsp: Plugin = {
	name: "diffra:dev-server-csp",
	apply: "serve",
	transformIndexHtml: (html) => html.replace("script-src 'self'", "script-src 'self' 'unsafe-inline'"),
};

// `--mode e2e` (npm run test:e2e) adds the test entry with the faux model; other builds never contain it.
function mainEntries(mode: string): Record<string, string> {
	const entries: Record<string, string> = { index: "src/main/index.ts" };
	if (mode === "e2e") entries["test-entry"] = "src/main/test-entry.ts";
	return entries;
}

export default defineConfig(({ mode }) => ({
	main: {
		build: {
			rolldownOptions: {
				input: mainEntries(mode),
				// Code shared by the two entries goes next to them: app.ts finds the renderer and preload from its own file.
				output: { chunkFileNames: "[name]-[hash].js" },
			},
		},
	},
	preload: {
		build: {
			// Sandboxed preloads can't load ES modules or require packages: bundle everything into one CommonJS file.
			externalizeDeps: false,
			rolldownOptions: { output: { format: "cjs", entryFileNames: "[name].cjs" } },
		},
	},
	renderer: {
		plugins: [react(), devServerCsp],
	},
}));
