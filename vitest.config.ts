// Unit tests for main-process and shared code; the renderer is covered end to end.
import { defineConfig } from "vitest/config";

export default defineConfig({
	test: {
		include: ["src/**/*.test.ts", "scripts/**/*.test.ts"],
		environment: "node",
		setupFiles: ["src/main/test-setup.ts"],
	},
});
