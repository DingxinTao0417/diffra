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

export default defineConfig({
	main: {},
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
});
