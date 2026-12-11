import { defineConfig, devices } from "@playwright/test";

const PROOF_URL = "http://127.0.0.1:5413/";

export default defineConfig({
	testDir: ".",
	testMatch: /routines-hub-proof\.spec\.ts$/,
	fullyParallel: false,
	retries: 0,
	reporter: "list",
	use: {
		baseURL: PROOF_URL,
		trace: "retain-on-failure",
		viewport: { width: 1280, height: 900 },
		timezoneId: "UTC",
	},
	projects: [
		{
			name: "chromium",
			use: { ...devices["Desktop Chrome"] },
		},
	],
	webServer: {
		command: "bunx vite --config harness/vite.routines-hub-proof.config.ts",
		url: PROOF_URL,
		// The screenshot job starts the server itself and stops at once when it
		// does not answer; it sets this so Playwright reuses that server.
		reuseExistingServer: process.env.ROUTINES_PROOF_REUSE === "1",
		timeout: 120_000,
	},
});
