// End-to-end tests drive the built app (out/) through Playwright's Electron support.
import { defineConfig } from "@playwright/test";

export default defineConfig({
	testDir: "e2e",
	timeout: 60_000,
	workers: 1,
	reporter: "list",
});
