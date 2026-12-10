// Real-browser spec for the event notes story
// (`e2e/harness/event-notes-story.html`): the memory note, the routine card,
// the routine run line and the quiet lines in the chat transcript.
//
// The unit tests cover the rules. This spec covers what only a painted page
// shows: that the real tool renderer turns a finished call into a note, that
// the buttons reach the host with the right request, that a reopened chat
// shows the frozen state, and that the notes keep their shape in both themes
// at desktop and phone width. It also writes the before and after screenshots
// a reviewer looks at.

import { mkdirSync } from "node:fs";
import path from "node:path";
import { expect, type Locator, type Page, test } from "@playwright/test";

// Cold Vite compiles the transcript's module graph on first navigation.
test.describe.configure({ mode: "serial", timeout: 180_000 });

const STORY_URL = "/event-notes-story.html";
const SHOTS_DIR =
	process.env.RYU_EVENT_NOTES_SHOTS ?? "test-results/event-notes-story";

const VIEWPORTS = [
	{ height: 900, name: "desktop", width: 1280 },
	{ height: 844, name: "phone", width: 390 },
] as const;
const THEMES = ["light", "dark"] as const;
const NOTE_PANES = [
	"memory-saved",
	"memory-long",
	"memory-rtl",
	"memory-gone",
	"memory-no-id",
	"memory-forgotten",
	"working-memory",
	"routine-created",
	"routine-paused",
	"routine-long",
	"routine-every",
	"routine-renamed",
	"routine-gone",
	"routine-deleted",
	"run-ok",
	"run-failed",
] as const;
const AFTER_ONLY_PANES = ["no-host-memory", "no-host-routine"] as const;

function pane(page: Page, name: string): Locator {
	return page.getByTestId(`story-${name}`);
}

function note(page: Page, name: string): Locator {
	return pane(page, name).getByTestId("event-note");
}

function log(page: Page): Locator {
	return page.getByTestId("story-log");
}

async function openStory(
	page: Page,
	options: { before?: boolean; theme?: "dark" | "light" } = {}
) {
	const query = new URLSearchParams({ theme: options.theme ?? "light" });
	if (options.before) {
		query.set("before", "1");
	}
	await page.goto(`${STORY_URL}?${query.toString()}`, {
		waitUntil: "domcontentloaded",
	});
	await expect(page.getByTestId("story-mode")).toBeVisible({
		timeout: 120_000,
	});
	if (options.before) {
		return;
	}
	// The cards read Core before they offer buttons; a visible Forget and a
	// visible Pause mean both reads settled.
	await expect(
		note(page, "memory-saved").getByRole("button", { name: "Forget" })
	).toBeVisible({ timeout: 120_000 });
	await expect(
		note(page, "routine-created").getByRole("button", { name: "Pause" })
	).toBeVisible();
	await expect(note(page, "memory-gone")).toHaveAttribute(
		"data-state",
		"forgotten"
	);
	await expect(note(page, "routine-gone")).toHaveAttribute(
		"data-state",
		"deleted"
	);
}

test("a finished call is a note, not a tool row", async ({ page }) => {
	await openStory(page);
	for (const name of NOTE_PANES) {
		await expect(note(page, name)).toBeVisible();
	}
	await expect(note(page, "memory-saved")).toHaveAttribute(
		"data-kind",
		"memory-saved"
	);
	await expect(note(page, "memory-saved")).toContainText("Saved to memory");
	await expect(
		note(page, "memory-saved").getByTestId("memory-note-text")
	).toHaveText("Prefers metric units and short answers.");
	await expect(note(page, "memory-forgotten")).toContainText("Forgot a memory");
	await expect(note(page, "working-memory")).toContainText(
		"Updated working memory"
	);
	await expect(
		note(page, "working-memory").getByTestId("event-note-detail")
	).toContainText("Goal: ship the pricing page.");
	await expect(note(page, "routine-deleted")).toContainText(
		"Deleted a routine"
	);
});

test("a saved memory can be forgotten, after a second question", async ({
	page,
}) => {
	await openStory(page);
	const memory = note(page, "memory-saved");
	await memory.getByRole("button", { name: "Open memories" }).click();
	await expect(log(page)).toContainText("openTab /library/memory");

	await memory.getByRole("button", { name: "Forget" }).click();
	await expect(memory).toHaveAttribute("data-state", "confirming");
	await expect(memory).toContainText("Forget this memory?");
	// Cancel leaves the memory where it is.
	await memory.getByRole("button", { name: "Cancel" }).click();
	await expect(memory).toHaveAttribute("data-state", "saved");
	await expect(log(page)).not.toContainText("DELETE");

	await memory.getByRole("button", { name: "Forget" }).click();
	await memory.getByRole("button", { name: "Forget" }).last().click();
	await expect(memory).toHaveAttribute("data-state", "forgotten");
	await expect(memory).toContainText("This memory was forgotten.");
	await expect(memory.getByRole("button")).toHaveCount(0);
	await expect(log(page)).toContainText("DELETE /api/memory/mem_live");
});

test("a memory that is gone, or has no id, offers no buttons", async ({
	page,
}) => {
	await openStory(page);
	await expect(note(page, "memory-gone")).toContainText(
		"This memory was forgotten."
	);
	await expect(note(page, "memory-gone").getByRole("button")).toHaveCount(0);
	await expect(note(page, "memory-no-id")).toContainText("Saved to memory");
	await expect(note(page, "memory-no-id").getByRole("button")).toHaveCount(0);
	// Without a host the note is a record of the call.
	await expect(note(page, "no-host-memory")).toContainText("Saved to memory");
	await expect(note(page, "no-host-memory").getByRole("button")).toHaveCount(0);
});

test("a routine card shows the schedule in the reader's zone and can pause, resume and run", async ({
	page,
}) => {
	await openStory(page);
	const routine = note(page, "routine-created");
	await expect(routine).toHaveAttribute("data-state", "on");
	await expect(routine).toContainText("Created routine");
	await expect(routine.getByTestId("routine-card-name")).toHaveText(
		"Morning briefing"
	);
	// 09:00 in Lisbon is 17:00 for a reader in Singapore.
	await expect(routine.getByTestId("routine-card-schedule")).toHaveText(
		/Daily at 5:00\sPM/u
	);
	await expect(routine.getByTestId("routine-card-next-run")).toContainText(
		"Next run"
	);
	await expect(routine.getByTestId("routine-card-state")).toHaveText("On");

	await routine.getByRole("button", { name: "Pause" }).click();
	await expect(routine).toHaveAttribute("data-state", "paused");
	await expect(routine.getByTestId("routine-card-state")).toHaveText("Paused");
	await expect(routine.getByTestId("routine-card-next-run")).toHaveCount(0);
	await expect(log(page)).toContainText(
		'PUT /heartbeat/jobs/job_daily {"enabled":false}'
	);

	await routine.getByRole("button", { name: "Resume" }).click();
	await expect(routine).toHaveAttribute("data-state", "on");
	await expect(log(page)).toContainText(
		'PUT /heartbeat/jobs/job_daily {"enabled":true}'
	);

	// Run now asks first, in the row Forget asks with, and runs nothing yet.
	await expect(routine.getByTestId("routine-card-last-run")).toHaveCount(0);
	const question = routine.getByTestId("inline-confirm-question");
	await routine.getByRole("button", { name: "Run now" }).click();
	await expect(question).toHaveText(
		"Run Morning briefing now? A run can't be undone."
	);
	await expect(routine.getByRole("button", { name: "Cancel" })).toBeFocused();
	await expect(routine.getByRole("button", { name: "Pause" })).toHaveCount(0);
	// Cancel leaves the routine as it was and brings the buttons back.
	await routine.getByRole("button", { name: "Cancel" }).click();
	await expect(question).toHaveCount(0);
	await expect(routine.getByRole("button", { name: "Pause" })).toBeVisible();
	// Escape cancels too, and the keyboard is back on Run now.
	await routine.getByRole("button", { name: "Run now" }).click();
	await expect(question).toBeVisible();
	await page.keyboard.press("Escape");
	await expect(question).toHaveCount(0);
	await expect(routine.getByRole("button", { name: "Run now" })).toBeFocused();
	await expect(log(page)).not.toContainText("/run");
	await expect(routine.getByTestId("routine-card-last-run")).toHaveCount(0);
	// The question's own Run now runs the routine.
	await routine.getByRole("button", { name: "Run now" }).click();
	await expect(question).toBeVisible();
	await routine.getByRole("button", { name: "Run now" }).click();
	await expect(log(page)).toContainText("POST /heartbeat/jobs/job_daily/run");
	await expect(question).toHaveCount(0);
	await expect(routine.getByTestId("routine-card-last-run")).toContainText(
		"Last run"
	);
	// The run is over and the keyboard is on Run now again.
	await expect(routine.getByRole("button", { name: "Run now" })).toBeFocused();

	await routine
		.getByRole("button", { name: "Open routine Morning briefing" })
		.click();
	await expect(log(page)).toContainText("openTab /agents/ryu-assistant/edit");
});

test("Run now asks under the name the node has, not the one the tool call stored", async ({
	page,
}) => {
	await openStory(page);
	const routine = note(page, "routine-renamed");
	await expect(routine.getByTestId("routine-card-name")).toHaveText(
		"Send the unpaid invoices to every customer"
	);
	await routine.getByRole("button", { name: "Run now" }).click();
	const question = routine.getByTestId("inline-confirm-question");
	await expect(question).toHaveText(
		"Run Send the unpaid invoices to every customer now? A run can't be undone."
	);
	await expect(routine).not.toContainText("Team lunch reminder");
	await expect(log(page)).not.toContainText("/run");
});

test("a double click on Run now does not answer the question it opens", async ({
	page,
}) => {
	await openStory(page);
	const routine = note(page, "routine-created");
	const question = routine.getByTestId("inline-confirm-question");
	// The question's Run now appears where the card's Run now was, under the
	// pointer, so the second click of the pair lands on it.
	await routine.getByRole("button", { name: "Run now" }).dblclick();
	await expect(question).toBeVisible();
	await expect(log(page)).not.toContainText("/run");
	await expect(routine.getByTestId("routine-card-last-run")).toHaveCount(0);
	// A click of its own runs the routine.
	await routine.getByRole("button", { name: "Run now" }).click();
	await expect(log(page)).toContainText("POST /heartbeat/jobs/job_daily/run");
});

test("paused, failed, custom, interval and deleted routines read as what they are", async ({
	page,
}) => {
	await openStory(page);
	const paused = note(page, "routine-paused");
	await expect(paused).toHaveAttribute("data-state", "paused");
	await expect(paused).toContainText("Updated routine");
	await expect(paused.getByTestId("routine-card-schedule")).toHaveText(
		/Weekly on Friday at 6:00\sPM/u
	);
	await expect(paused.getByTestId("routine-card-last-run")).toContainText(
		"Last run failed"
	);
	await expect(paused.getByRole("button", { name: "Resume" })).toBeVisible();

	await expect(
		note(page, "routine-long").getByTestId("routine-card-schedule")
	).toHaveText("*/15 9-17 * * 1-5 (UTC)");
	await expect(
		note(page, "routine-every").getByTestId("routine-card-schedule")
	).toHaveText("Every 30 minutes");

	const gone = note(page, "routine-gone");
	await expect(gone).toContainText("This routine was deleted.");
	await expect(gone.getByTestId("routine-card-name")).toHaveText("Old digest");
	await expect(gone.getByRole("button")).toHaveCount(0);

	const record = note(page, "no-host-routine");
	await expect(record.getByTestId("routine-card-schedule")).toHaveText(
		"0 9 * * * (Europe/Lisbon)"
	);
	await expect(record.getByRole("button")).toHaveCount(0);
});

test("a routine run line names the routine, the time and the result", async ({
	page,
}) => {
	await openStory(page);
	const ran = note(page, "run-ok");
	await expect(ran).toHaveAttribute("data-state", "ran");
	await expect(ran.getByTestId("routine-run-label")).toHaveText(
		"Ran routine Morning briefing"
	);
	await expect(ran.getByTestId("routine-run-time")).not.toBeEmpty();
	await ran.getByRole("button", { name: "Open chat" }).click();
	await expect(log(page)).toContainText("openChat conv-42");

	const failed = note(page, "run-failed");
	await expect(failed).toHaveAttribute("data-state", "failed");
	await expect(failed.getByTestId("routine-run-label")).toHaveText(
		"Routine Weekly pipeline review failed"
	);
	await expect(failed.getByTestId("routine-run-error")).toContainText(
		"is not installed on this node"
	);
});

test("no note grows wider than a phone column", async ({ page }) => {
	await page.setViewportSize({ height: 844, width: 390 });
	await openStory(page);
	for (const name of [...NOTE_PANES, ...AFTER_ONLY_PANES]) {
		const box = await note(page, name).boundingBox();
		if (!box) {
			throw new Error(`${name} note is not laid out`);
		}
		expect(box.x).toBeGreaterThanOrEqual(0);
		expect(box.x + box.width).toBeLessThanOrEqual(390);
		// No text is pushed out of its note: nothing inside scrolls sideways.
		const inner = await note(page, name).evaluate(
			(element) => element.scrollWidth - element.clientWidth
		);
		expect(inner).toBeLessThanOrEqual(1);
	}
	const overflow = await page.evaluate(
		() => document.documentElement.scrollWidth - window.innerWidth
	);
	expect(overflow).toBeLessThanOrEqual(0);
});

test("a right to left memory keeps its text inside the note", async ({
	page,
}) => {
	await openStory(page);
	const memory = note(page, "memory-rtl");
	const box = await memory.boundingBox();
	const text = await memory.getByTestId("memory-note-text").boundingBox();
	if (!(box && text)) {
		throw new Error("right to left note is not laid out");
	}
	expect(text.x).toBeGreaterThanOrEqual(box.x);
	expect(text.x + text.width).toBeLessThanOrEqual(box.x + box.width);
	await expect(memory.getByRole("button", { name: "Forget" })).toBeVisible();
});

test("screenshots before and after, both themes, desktop and phone", async ({
	page,
}) => {
	mkdirSync(SHOTS_DIR, { recursive: true });
	for (const viewport of VIEWPORTS) {
		await page.setViewportSize({
			height: viewport.height,
			width: viewport.width,
		});
		for (const theme of THEMES) {
			// Before: the generic tool rows the transcript drew for these calls.
			await openStory(page, { before: true, theme });
			await expect(pane(page, "memory-saved")).toBeVisible();
			await page.evaluate(async () => {
				await document.fonts.ready;
			});
			await page.screenshot({
				fullPage: true,
				path: path.join(SHOTS_DIR, `before-all-${theme}-${viewport.name}.png`),
			});

			// After: the notes, first as loaded, then with a confirm question open.
			await openStory(page, { theme });
			await page.evaluate(async () => {
				await document.fonts.ready;
			});
			for (const name of [...NOTE_PANES, ...AFTER_ONLY_PANES]) {
				await pane(page, name).screenshot({
					path: path.join(
						SHOTS_DIR,
						`after-${name}-${theme}-${viewport.name}.png`
					),
				});
			}
			await page.screenshot({
				fullPage: true,
				path: path.join(SHOTS_DIR, `after-all-${theme}-${viewport.name}.png`),
			});
			await note(page, "memory-long")
				.getByRole("button", { name: "Forget" })
				.click();
			await expect(note(page, "memory-long")).toHaveAttribute(
				"data-state",
				"confirming"
			);
			await pane(page, "memory-long").screenshot({
				path: path.join(
					SHOTS_DIR,
					`after-memory-confirm-${theme}-${viewport.name}.png`
				),
			});

			// Run now asks first: the question on a long name and on a routine
			// the tool call named differently, then one card through the
			// question, Cancel and the run.
			for (const name of ["routine-long", "routine-renamed"] as const) {
				const card = note(page, name);
				await card.getByRole("button", { name: "Run now" }).click();
				const asked = card.getByTestId("inline-confirm-question");
				await expect(asked).toBeVisible();
				await pane(page, name).screenshot({
					path: path.join(
						SHOTS_DIR,
						`after-${name}-confirm-${theme}-${viewport.name}.png`
					),
				});
			}
			const routine = note(page, "routine-created");
			const question = routine.getByTestId("inline-confirm-question");
			await routine.getByRole("button", { name: "Run now" }).click();
			await expect(question).toBeVisible();
			await pane(page, "routine-created").screenshot({
				path: path.join(
					SHOTS_DIR,
					`after-routine-confirm-${theme}-${viewport.name}.png`
				),
			});
			await routine.getByRole("button", { name: "Cancel" }).click();
			await expect(question).toHaveCount(0);
			await pane(page, "routine-created").screenshot({
				path: path.join(
					SHOTS_DIR,
					`after-routine-cancelled-${theme}-${viewport.name}.png`
				),
			});
			await routine.getByRole("button", { name: "Run now" }).click();
			await expect(question).toBeVisible();
			await routine.getByRole("button", { name: "Run now" }).click();
			await expect(routine.getByTestId("routine-card-last-run")).toContainText(
				"Last run"
			);
			await pane(page, "routine-created").screenshot({
				path: path.join(
					SHOTS_DIR,
					`after-routine-ran-${theme}-${viewport.name}.png`
				),
			});
		}
	}
});
