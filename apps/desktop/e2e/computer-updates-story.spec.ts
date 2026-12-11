// Real-browser proof for the story in `e2e/harness/computer-updates-story.html`
// and its `.tsx` entry, which show the "Computers" section of the Downloads
// tray and its one button.
//
// The rules of the run are unit-tested (`src/lib/fleet-update.test.ts`). What
// needs a browser is what the user watches: every row changes on its own, the
// rows a run cannot act on say why, and a failed row stays retryable. The
// screenshots are the before and after evidence of the change.

import { mkdir } from "node:fs/promises";
import path from "node:path";
import { expect, test } from "@playwright/test";

// Vite compiles the story's module graph on the first navigation, so allow
// headroom over the 30 s default.
test.describe.configure({ timeout: 90_000 });

const STORY_URL = "/computer-updates-story.html";
const SHOTS = process.env.RYU_SHOTS_DIR ?? "test-results/computer-updates";

test("one button updates every computer and each row reports", async ({
	page,
}) => {
	await mkdir(SHOTS, { recursive: true });
	await page.setViewportSize({ height: 720, width: 480 });

	// Before: a tray with nothing to say about other computers.
	await page.goto(`${STORY_URL}?hidden=1`);
	await expect(page.getByTestId("story-panel")).toBeVisible();
	await expect(page.getByText("Computers", { exact: true })).toHaveCount(0);
	await page.screenshot({ path: path.join(SHOTS, "before-no-section.png") });

	await page.goto(STORY_URL);
	const updateAll = page.getByRole("button", { name: "Update all computers" });
	await expect(updateAll).toBeVisible();
	await expect(page.getByText("Updates itself automatically")).toBeVisible();
	await expect(page.getByText("Offline", { exact: true })).toBeVisible();
	// A computer no run can act on has no button of its own.
	await expect(
		page.getByRole("button", { name: "Update ryu-cloud" })
	).toHaveCount(0);
	await expect(
		page.getByRole("button", { name: "Update build-server" })
	).toBeVisible();
	await page.screenshot({ path: path.join(SHOTS, "after-1-idle.png") });

	await updateAll.click();
	// Three remote computers at a time: the fourth and this computer wait.
	await expect(page.getByText("Waiting").first()).toBeVisible();
	await page.screenshot({ path: path.join(SHOTS, "after-2-running.png") });

	await expect(page.getByText("Updated ·")).toBeVisible();
	await expect(
		page.getByText("Restart Ryu on that computer to finish the update")
	).toBeVisible();
	await expect(
		page.getByText("Open Ryu on that computer to finish the update")
	).toBeVisible();
	await expect(page.getByText("Update failed")).toBeVisible();
	await expect(page.getByText("connection refused")).toBeVisible();

	// The run is over: the header action is back and the failure can be retried.
	await expect(updateAll).toBeEnabled();
	await expect(
		page.getByRole("button", { name: "Update old-laptop" })
	).toBeEnabled();
	await page.screenshot({ path: path.join(SHOTS, "after-3-done.png") });
});
