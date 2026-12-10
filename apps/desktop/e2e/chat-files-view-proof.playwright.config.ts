import { tmpdir } from "node:os";
import path from "node:path";
import { defineConfig } from "@playwright/test";
import { proofBuildHeapEnv } from "./proof-build-heap.ts";

// Screenshots of the Files view of a group chat and of a project, on example
// data, at desktop and phone width in light and dark. The webServer is a
// built preview (no dev server), and Playwright stops at once when it does
// not answer within the timeout.
export default defineConfig({
	testDir: ".",
	testMatch: /chat-files-view-proof\.spec\.ts$/,
	workers: 1,
	timeout: 60_000,
	outputDir: path.join(tmpdir(), "ryu-chat-files-view-proof-results"),
	reporter: "list",
	use: {
		baseURL: "http://127.0.0.1:5371",
		trace: "off",
		screenshot: "only-on-failure",
	},
	webServer: {
		command:
			"bunx vite build --config harness/vite.chat-files-view-proof.config.ts && bunx vite preview --config harness/vite.chat-files-view-proof.config.ts --host 127.0.0.1 --strictPort --port 5371",
		env: proofBuildHeapEnv(6144),
		url: "http://127.0.0.1:5371/chat-files-view-proof.html",
		reuseExistingServer: false,
		timeout: 300_000,
	},
});
