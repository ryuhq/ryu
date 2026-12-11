import { expect, test } from "@playwright/test";

test("agent routines show health, durable destinations, and safe controls", async ({
	page,
}) => {
	const consoleErrors: string[] = [];
	page.on("console", (message) => {
		if (message.type() === "error") {
			consoleErrors.push(message.text());
		}
	});
	page.on("pageerror", (error) => consoleErrors.push(String(error)));

	await page.goto("/agent-routines-proof.html");
	await expect(page.getByTestId("agent-routines-overview")).toContainText(
		"Routine health"
	);
	await expect(page.getByTestId("agent-routine-row")).toHaveCount(3);
	// The shared routine row says each schedule in plain words beside its
	// destination; a raw cron is only its title.
	const briefRow = page
		.getByTestId("agent-routine-row")
		.filter({ hasText: "Morning research brief" });
	const briefSchedule = briefRow.getByTestId("routine-schedule");
	// The saved time in plain words (the routine's zone follows it when this
	// browser shows another zone) and the exact expression as the hover title.
	await expect(briefSchedule).toHaveText(/^Weekdays at 9:00(\s?AM)?( \S+)?$/);
	await expect(briefSchedule).toHaveAttribute(
		"title",
		/^0 9 \* \* 1-5( \(\S+\))?$/
	);
	await expect(briefRow).toContainText("Persistent chat");
	await expect(briefRow).not.toContainText("0 9 * * 1-5");
	const releaseRow = page
		.getByTestId("agent-routine-row")
		.filter({ hasText: "Release watch" });
	await expect(releaseRow.getByTestId("routine-schedule")).toHaveText(
		"Every 2h"
	);
	await expect(releaseRow.getByTestId("routine-schedule")).toHaveAttribute(
		"title",
		"2h"
	);
	await expect(releaseRow).toContainText("New chat each run");
	await expect(
		page.getByRole("heading", { name: "Run history" })
	).toBeVisible();
	await expect(page.getByTestId("agent-run-overview")).toContainText(
		"2 completed"
	);

	await page
		.getByRole("button", { name: "New routine", exact: true })
		.first()
		.click();
	const dialog = page.getByRole("dialog", { name: "New routine" });
	await dialog
		.getByRole("combobox", { name: "Transcript destination" })
		.selectOption("existing");
	await expect(
		dialog.getByRole("combobox", { name: "Persistent chat" })
	).toBeVisible();
	await expect(
		dialog.getByText("Every firing appends to the selected chat")
	).toBeVisible();
	await dialog.getByRole("button", { name: "Cancel", exact: true }).click();

	await page
		.getByTestId("agent-routine-row")
		.filter({ hasText: "Weekly planning review" })
		.getByRole("button", { name: "Actions for Weekly planning review" })
		.click();
	await page.getByRole("menuitem", { name: "Delete", exact: true }).click();
	await expect(
		page.getByRole("alertdialog", { name: "Delete this routine?" })
	).toBeVisible();
	await page
		.getByRole("alertdialog")
		.getByRole("button", { name: "Cancel" })
		.click();
	await expect(page.getByTestId("agent-routine-row")).toHaveCount(3);

	await page.screenshot({
		path: test.info().outputPath("agent-routines-proof.png"),
		fullPage: true,
	});
	expect(consoleErrors).toEqual([]);
});
