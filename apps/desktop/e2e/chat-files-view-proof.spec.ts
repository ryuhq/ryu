import { mkdirSync } from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";

// Example data screenshots of the Files view. The folder defaults to the
// shared screenshots folder of this task; RYU_CHAT_FILES_SHOTS overrides it.
const shotsDir =
	process.env.RYU_CHAT_FILES_SHOTS ??
	path.join(process.cwd(), "chat-files-view-shots");
mkdirSync(shotsDir, { recursive: true });

const sizes = [
	{ height: 820, name: "desktop", width: 1180 },
	{ height: 844, name: "phone", width: 390 },
] as const;

for (const view of ["chat", "project"] as const) {
	for (const theme of ["light", "dark"] as const) {
		for (const size of sizes) {
			test(`${view} ${theme} ${size.name}`, async ({ page }) => {
				await page.setViewportSize({ height: size.height, width: size.width });
				await page.goto(
					`/chat-files-view-proof.html?view=${view}&theme=${theme}`
				);
				await expect(page.getByTestId("shared-files-view")).toBeVisible();
				await expect(page.getByTestId("example-data")).toBeVisible();
				await expect(page.getByTestId("shared-image-tile")).toHaveCount(3);
				await expect(page.getByTestId("shared-file-row")).toHaveCount(5);
				// Thumbnails are decoded before the shot.
				await page.waitForFunction(() =>
					[...document.querySelectorAll("img")].every(
						(image) => image.complete && image.naturalWidth > 0
					)
				);
				await page.screenshot({
					path: path.join(shotsDir, `${view}-${theme}-${size.name}.png`),
				});
			});
		}
	}
}

for (const state of ["empty", "error", "unsupported"] as const) {
	test(`project ${state} state`, async ({ page }) => {
		await page.setViewportSize({ height: 820, width: 1180 });
		await page.goto(
			`/chat-files-view-proof.html?view=project&theme=dark&state=${state}`
		);
		await expect(
			page.getByTestId(
				state === "error" ? "shared-files-error" : "shared-files-empty"
			)
		).toBeVisible();
		await page.screenshot({
			path: path.join(shotsDir, `project-dark-desktop-${state}.png`),
		});
	});
}
