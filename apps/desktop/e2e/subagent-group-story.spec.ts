// Real-browser spec for the subagent group story
// (`e2e/harness/subagent-group-story.html`).
//
// The unit tests cover which rows a group has and what each row says. This
// spec covers what only a painted page shows: that the real transcript draws
// one group from stored parts, that an opened row renders its reply as
// Markdown, and that the card keeps inside its column at phone width, with
// text that has no place to break, and right to left. It also writes the
// screenshots a reviewer looks at.

import { mkdirSync } from "node:fs";
import path from "node:path";
import { expect, type Locator, type Page, test } from "@playwright/test";

// Cold Vite compiles the transcript's module graph on first navigation.
test.describe.configure({ mode: "serial", timeout: 240_000 });

const STORY_URL = "/subagent-group-story.html";
const SHOTS_DIR =
	process.env.RYU_SUBAGENT_SHOTS ?? "test-results/subagent-group-story";

const VIEWPORTS = [
	{ height: 900, name: "desktop", width: 1280 },
	{ height: 844, name: "phone", width: 390 },
] as const;
const THEMES = ["light", "dark"] as const;
const PANES = [
	"transcript",
	"running",
	"settled",
	"single-done",
	"single-failed",
	"single-stopped",
	"long",
] as const;
/** Sub-pixel rounding between independently laid out boxes. */
const EDGE_SLACK_PX = 1;

async function openStory(page: Page, query = "") {
	await page.goto(`${STORY_URL}${query}`, { waitUntil: "domcontentloaded" });
	// The transcript pane is the slowest to appear: it pulls the whole
	// MessageList graph.
	await expect(
		pane(page, "transcript").getByTestId("subagent-group")
	).toBeVisible({ timeout: 180_000 });
	await page.evaluate(async () => {
		await document.fonts.ready;
	});
}

function pane(page: Page, name: string): Locator {
	return page.getByTestId(`story-${name}`);
}

function rows(scope: Locator): Locator {
	return scope.getByTestId("subagent-group-row");
}

async function openRow(scope: Locator, index: number) {
	const button = rows(scope).nth(index).getByRole("button").first();
	if ((await button.getAttribute("aria-expanded")) !== "true") {
		await button.click();
	}
	await expect(button).toHaveAttribute("aria-expanded", "true");
}

/** Open the rows a reviewer wants to see in the screenshots. */
async function openForShots(page: Page) {
	await openRow(pane(page, "settled"), 0);
	await openRow(pane(page, "settled"), 1);
	await openRow(pane(page, "settled"), 2);
	await openRow(pane(page, "single-done"), 0);
	await openRow(pane(page, "single-failed"), 0);
	await openRow(pane(page, "single-stopped"), 0);
	await openRow(pane(page, "long"), 0);
	// The replies are Markdown, rendered by a lazily loaded chunk.
	await expect(
		pane(page, "settled").getByRole("heading", { name: "Findings" })
	).toBeVisible({ timeout: 120_000 });
	await expect(
		pane(page, "single-done").getByRole("listitem").filter({
			hasText: "#1308 Daytona proxy",
		})
	).toBeVisible({ timeout: 60_000 });
}

async function expectInsideViewport(page: Page, width: number) {
	for (const name of PANES) {
		const box = await pane(page, name)
			.getByTestId("subagent-group")
			.boundingBox();
		if (!box) {
			throw new Error(`${name} group is not laid out`);
		}
		expect(box.x).toBeGreaterThanOrEqual(-EDGE_SLACK_PX);
		expect(box.x + box.width).toBeLessThanOrEqual(width + EDGE_SLACK_PX);
	}
	const overflow = await page.evaluate(
		() => document.documentElement.scrollWidth - window.innerWidth
	);
	expect(overflow).toBeLessThanOrEqual(0);
}

test("the transcript draws a stored turn's subagents as one group", async ({
	page,
}) => {
	await openStory(page);
	const transcript = pane(page, "transcript");
	await expect(transcript.getByTestId("subagent-group")).toHaveCount(1);
	await expect(transcript.getByTestId("subagent-group-summary")).toHaveText(
		"Ran 4 subagents"
	);
	await expect(transcript.getByTestId("subagent-group-progress")).toHaveText(
		"4 of 4 subagents finished"
	);
	await expect(transcript.getByTestId("subagent-group-status")).toHaveText([
		"Done",
		"Failed",
		"Stopped",
		"Done",
	]);
	// The prose of the turn is still there, around the group.
	await expect(
		transcript.getByText("I will hand this to four subagents.")
	).toBeVisible();
	// A reply is only in the page once its row is opened.
	await expect(transcript.getByText("Three merged pull requests")).toHaveCount(
		0
	);
	await openRow(transcript, 3);
	await expect(
		rows(transcript).nth(3).getByTestId("subagent-group-reply")
	).toContainText("Three merged pull requests have no changelog line");
});

test("a running group counts who is back and keeps the rest working", async ({
	page,
}) => {
	await openStory(page);
	const running = pane(page, "running");
	await expect(running.getByTestId("subagent-group")).toHaveAttribute(
		"data-state",
		"working"
	);
	await expect(running.getByTestId("subagent-group-summary")).toHaveText(
		"Running 3 subagents"
	);
	await expect(running.getByTestId("subagent-group-progress")).toHaveText(
		"1 of 3 subagents finished"
	);
	await expect(running.getByTestId("subagent-group-status")).toHaveText([
		"Done",
		"Working",
		"Working",
	]);
	// A working row counts up from Core's start stamp.
	const clock = rows(running).nth(1).getByTestId("subagent-group-duration");
	const first = await clock.textContent();
	await expect(clock).not.toHaveText(first ?? "", { timeout: 15_000 });
});

test("an opened row shows the task, the reply as Markdown and the steps", async ({
	page,
}) => {
	await openStory(page);
	const settled = pane(page, "settled");
	await expect(settled.getByTestId("subagent-group")).toHaveAttribute(
		"data-state",
		"settled"
	);
	await expect(settled.getByTestId("subagent-group-detail")).toHaveCount(0);
	await openRow(settled, 0);
	const first = rows(settled).nth(0);
	await expect(first.getByTestId("subagent-group-task")).toContainText(
		"Find every bug in the frame parser."
	);
	const reply = first.getByTestId("subagent-group-reply");
	await expect(reply.getByRole("heading", { name: "Findings" })).toBeVisible({
		timeout: 120_000,
	});
	await expect(
		reply.getByRole("listitem").filter({ hasText: "one byte past the end" })
	).toHaveCount(1);
	// Rendered, not shown as source.
	await expect(reply).not.toContainText("## Findings");
	await expect(first.getByText("3 steps")).toBeVisible();
	await expect(first.getByTestId("subagent-group-step")).toHaveCount(3);
	await expect(first.getByTestId("subagent-group-step").nth(2)).toHaveAttribute(
		"data-state",
		"failed"
	);
	// The other rows stay closed.
	await expect(settled.getByTestId("subagent-group-detail")).toHaveCount(1);
});

test("failed and stopped rows say what happened", async ({ page }) => {
	await openStory(page);
	const settled = pane(page, "settled");
	await openRow(settled, 1);
	await expect(
		rows(settled).nth(1).getByTestId("subagent-group-error")
	).toContainText("The model stopped answering after 3 attempts");
	await openRow(settled, 2);
	await expect(
		rows(settled).nth(2).getByTestId("subagent-group-note")
	).toHaveText("The subagent stopped before it finished.");

	const failed = pane(page, "single-failed");
	await expect(failed.getByTestId("subagent-group-summary")).toHaveCount(0);
	await expect(failed.getByTestId("subagent-group-status")).toHaveText(
		"Failed"
	);
	await openRow(failed, 0);
	await expect(failed.getByTestId("subagent-group-error")).toContainText(
		"exited with code 127"
	);

	const stopped = pane(page, "single-stopped");
	await expect(stopped.getByTestId("subagent-group-status")).toHaveText(
		"Stopped"
	);
	await expect(stopped.getByTestId("subagent-group-duration")).toHaveCount(0);
});

test("a row opens and closes from the keyboard", async ({ page }) => {
	await openStory(page);
	const button = rows(pane(page, "single-done"))
		.first()
		.getByRole("button")
		.first();
	await button.focus();
	await page.keyboard.press("Enter");
	await expect(button).toHaveAttribute("aria-expanded", "true");
	await expect(
		pane(page, "single-done").getByTestId("subagent-group-detail")
	).toBeVisible();
	await page.keyboard.press("Space");
	await expect(button).toHaveAttribute("aria-expanded", "false");
	await expect(
		pane(page, "single-done").getByTestId("subagent-group-detail")
	).toHaveCount(0);
});

test("the card never grows wider than a phone column", async ({ page }) => {
	await page.setViewportSize({ height: 844, width: 390 });
	await openStory(page);
	await expectInsideViewport(page, 390);
	await openForShots(page);
	await expectInsideViewport(page, 390);
	// Text with no place to break wraps inside the card instead of widening it.
	const long = pane(page, "long");
	const card = await long.getByTestId("subagent-group").boundingBox();
	for (const testId of [
		"subagent-group-title",
		"subagent-group-kind",
		"subagent-group-task",
		"subagent-group-error",
		"subagent-group-step",
	]) {
		const box = await long.getByTestId(testId).first().boundingBox();
		if (!(box && card)) {
			throw new Error(`${testId} is not laid out`);
		}
		expect(box.x).toBeGreaterThanOrEqual(card.x - EDGE_SLACK_PX);
		expect(box.x + box.width).toBeLessThanOrEqual(
			card.x + card.width + EDGE_SLACK_PX
		);
	}
});

test("right to left keeps the card inside its column and mirrors the row", async ({
	page,
}) => {
	await page.setViewportSize({ height: 844, width: 390 });
	await openStory(page, "?dir=rtl");
	await openForShots(page);
	await expectInsideViewport(page, 390);
	// The title starts at the right: it sits to the right of the time.
	const row = rows(pane(page, "single-done")).first();
	const title = await row.getByTestId("subagent-group-title").boundingBox();
	const time = await row.getByTestId("subagent-group-duration").boundingBox();
	if (!(title && time)) {
		throw new Error("the row is not laid out");
	}
	expect(title.x).toBeGreaterThan(time.x);
	mkdirSync(SHOTS_DIR, { recursive: true });
	await page.screenshot({
		fullPage: true,
		path: path.join(SHOTS_DIR, "all-light-phone-rtl.png"),
	});
});

test("the before pane draws the same turn without the group", async ({
	page,
}) => {
	await openStory(page);
	const before = pane(page, "before");
	// A host renderer keeps the old path: no group, so no reply to open.
	await expect(before.getByTestId("subagent-group")).toHaveCount(0);
	await expect(
		before.getByText("I will hand this to four subagents.")
	).toBeVisible();
});

test("screenshots of every state, both themes, desktop and phone", async ({
	page,
}) => {
	mkdirSync(SHOTS_DIR, { recursive: true });
	for (const viewport of VIEWPORTS) {
		await page.setViewportSize({
			height: viewport.height,
			width: viewport.width,
		});
		for (const theme of THEMES) {
			await openStory(page, `?theme=${theme}`);
			const suffix = `${theme}-${viewport.name}`;
			// Closed first: the state a reader sees before opening anything.
			await pane(page, "settled").screenshot({
				path: path.join(SHOTS_DIR, `settled-closed-${suffix}.png`),
			});
			await pane(page, "running").screenshot({
				path: path.join(SHOTS_DIR, `running-${suffix}.png`),
			});
			await pane(page, "transcript").screenshot({
				path: path.join(SHOTS_DIR, `transcript-${suffix}.png`),
			});
			await pane(page, "before").screenshot({
				path: path.join(SHOTS_DIR, `before-${suffix}.png`),
			});
			await openForShots(page);
			for (const name of PANES) {
				if (name === "running" || name === "transcript") {
					continue;
				}
				await pane(page, name).screenshot({
					path: path.join(SHOTS_DIR, `${name}-open-${suffix}.png`),
				});
			}
			await page.screenshot({
				fullPage: true,
				path: path.join(SHOTS_DIR, `all-${suffix}.png`),
			});
		}
	}
});
