// Real-browser spec for the agent message rows and the fan-out list
// (`e2e/harness/agent-message-cards-story.html`).
//
// The unit tests cover which state a stored call and a stored history give.
// This spec covers what only a painted page shows: that the real transcript
// draws the rows and the fan-out list from stored parts, that a folded run
// opens in place and not in a dialog, and that the rows keep inside their
// column at phone width, with text that has no place to break, and right to
// left. It also writes the screenshots a reviewer looks at.

import { mkdirSync } from "node:fs";
import path from "node:path";
import { expect, type Locator, type Page, test } from "@playwright/test";

// Cold Vite compiles the transcript's module graph on first navigation.
test.describe.configure({ mode: "serial", timeout: 240_000 });

const STORY_URL = "/agent-message-cards-story.html";
const SHOTS_DIR =
	process.env.RYU_AGENTMSGS_SHOTS ?? "test-results/agent-message-cards-story";

const VIEWPORTS = [
	{ height: 900, name: "desktop", width: 1280 },
	{ height: 844, name: "phone", width: 390 },
] as const;
const THEMES = ["light", "dark"] as const;
/** Pane, the state of its one row, and the word on its chip. */
const MESSAGE_STATES = [
	["replied", "replied", "Replied"],
	["waiting", "waiting", "Waiting for a reply"],
	["queued", "queued", "Queued"],
	["no-reply", "no-reply", "No reply yet"],
	["delivered", "delivered", "Delivered"],
	["failed", "failed", "Not delivered"],
	["sending", "sending", "Sending…"],
] as const;
/** Pane and the state of the whole fan-out call. */
const FANOUT_STATES = [
	["fanout-running", "running"],
	["fanout-done", "done"],
	["fanout-partly", "done"],
	["fanout-failed", "failed"],
	["fanout-stopped", "stopped"],
] as const;
const SHOT_PANES = [
	"replied",
	"waiting",
	"queued",
	"no-reply",
	"delivered",
	"failed",
	"sending",
	"long",
	"fanout-running",
	"fanout-done",
	"fanout-partly",
	"fanout-failed",
	"fanout-stopped",
] as const;
/** Sub-pixel rounding between independently laid out boxes. */
const EDGE_SLACK_PX = 1;

function pane(page: Page, name: string): Locator {
	return page.getByTestId(`story-${name}`);
}

function rows(scope: Locator): Locator {
	return scope.getByTestId("agent-message-row");
}

async function openStory(page: Page, query = "") {
	await page.goto(`${STORY_URL}${query}`, { waitUntil: "domcontentloaded" });
	// The transcript pane is the slowest to appear: it pulls the whole
	// MessageList graph. The reply is read after the first paint.
	await expect(
		pane(page, "transcript").getByTestId("agent-messages-marker")
	).toBeVisible({ timeout: 180_000 });
	await expect(
		pane(page, "replied").getByTestId("agent-message-reply-row")
	).toBeVisible({ timeout: 60_000 });
	await page.evaluate(async () => {
		await document.fonts.ready;
	});
}

async function openRun(scope: Locator) {
	const toggle = scope.getByTestId("agent-messages-toggle");
	if ((await toggle.getAttribute("aria-expanded")) !== "true") {
		await toggle.click();
	}
	await expect(toggle).toHaveAttribute("aria-expanded", "true");
}

async function expectInsideViewport(page: Page, width: number) {
	for (const testId of ["agent-message-row", "delegate-fanout-row"]) {
		const boxes = await page.getByTestId(testId).evaluateAll((nodes) =>
			nodes.map((node) => {
				const box = node.getBoundingClientRect();
				return { left: box.left, right: box.right };
			})
		);
		expect(boxes.length).toBeGreaterThan(0);
		for (const box of boxes) {
			expect(box.left).toBeGreaterThanOrEqual(-EDGE_SLACK_PX);
			expect(box.right).toBeLessThanOrEqual(width + EDGE_SLACK_PX);
		}
	}
	const overflow = await page.evaluate(
		() => document.documentElement.scrollWidth - window.innerWidth
	);
	expect(overflow).toBeLessThanOrEqual(0);
}

test("the transcript draws a stored turn's messages and fan-out", async ({
	page,
}) => {
	await openStory(page);
	const transcript = pane(page, "transcript");
	// Three sends in a row are one line, folded.
	await expect(transcript.getByTestId("agent-messages-marker")).toHaveCount(1);
	await expect(rows(transcript)).toHaveCount(0);
	await expect(transcript.getByTestId("agent-messages-replied")).toHaveText(
		"· 1 of 3 replied"
	);
	await openRun(transcript);
	await expect(rows(transcript)).toHaveCount(3);
	await expect(rows(transcript).nth(0)).toHaveAttribute(
		"data-state",
		"replied"
	);
	await expect(
		rows(transcript).nth(0).getByTestId("agent-message-reply-row")
	).toContainText("Merge it after the clock in the test is pinned.");
	// The rows opened in place: no dialog.
	await expect(page.getByTestId("agent-conversation-dialog")).toHaveCount(0);
	// The fan-out call is a list, one row per task.
	const fanout = transcript.getByTestId("delegate-fanout");
	await expect(fanout).toHaveCount(1);
	await expect(fanout.getByTestId("delegate-fanout-row")).toHaveCount(3);
	await expect(
		fanout.getByTestId("delegate-fanout-row").nth(1)
	).toHaveAttribute("data-state", "failed");
});

test("each message state says where the message is", async ({ page }) => {
	await openStory(page);
	for (const [name, state, word] of MESSAGE_STATES) {
		const row = rows(pane(page, name));
		await expect(row).toHaveCount(1);
		await expect(row).toHaveAttribute("data-state", state);
		await expect(row.getByTestId("agent-message-state")).toHaveText(word);
	}
	await expect(
		pane(page, "failed").getByTestId("agent-message-detail")
	).toContainText("one more relay between agents than the limit allows");
	await expect(
		pane(page, "queued").getByTestId("agent-message-detail")
	).toHaveText("Release Notes Agent reads it at the start of its next turn.");
	// Only a row that can still change offers to look again.
	await expect(
		pane(page, "waiting").getByTestId("agent-messages-refresh")
	).toBeVisible();
	await expect(
		pane(page, "replied").getByTestId("agent-messages-refresh")
	).toHaveCount(0);
});

test("a folded run opens and closes in place", async ({ page }) => {
	await openStory(page);
	const run = pane(page, "run");
	const toggle = run.getByTestId("agent-messages-toggle");
	await expect(toggle).toHaveAttribute("aria-expanded", "false");
	await expect(rows(run)).toHaveCount(0);
	await toggle.focus();
	await page.keyboard.press("Enter");
	await expect(toggle).toHaveAttribute("aria-expanded", "true");
	await expect(rows(run)).toHaveCount(4);
	await expect(run.getByTestId("agent-messages-replied")).toHaveText(
		"· 1 of 4 replied"
	);
	await page.keyboard.press("Enter");
	await expect(toggle).toHaveAttribute("aria-expanded", "false");
	await expect(rows(run)).toHaveCount(0);
});

test("each fan-out state lists its tasks", async ({ page }) => {
	await openStory(page);
	for (const [name, state] of FANOUT_STATES) {
		const fanout = pane(page, name).getByTestId("delegate-fanout");
		await expect(fanout).toHaveAttribute("data-state", state);
	}
	const partly = pane(page, "fanout-partly");
	await expect(partly.getByTestId("delegate-fanout-row")).toHaveCount(3);
	await expect(partly.getByTestId("delegate-fanout-error")).toContainText(
		"is not available on this computer"
	);
	await expect(partly.getByText("· 1 failed")).toBeVisible();
	// A task the call defined itself has no agent to name.
	await expect(partly.getByTestId("delegate-fanout-row").nth(2)).toContainText(
		"Sub-agent 3"
	);
	await expect(
		pane(page, "fanout-failed").getByTestId("delegate-fanout-call-error")
	).toHaveText("delegate.fanout takes at most 8 tasks.");
});

test("the rows never grow wider than a phone column", async ({ page }) => {
	await page.setViewportSize({ height: 844, width: 390 });
	await openStory(page);
	await openRun(pane(page, "transcript"));
	await openRun(pane(page, "run"));
	await expectInsideViewport(page, 390);
	// Text with no place to break wraps inside the row instead of widening it.
	const long = pane(page, "long");
	const row = await rows(long).boundingBox();
	const text = await long.getByTestId("agent-message-text").boundingBox();
	if (!(row && text)) {
		throw new Error("the long row is not laid out");
	}
	expect(text.x).toBeGreaterThanOrEqual(row.x - EDGE_SLACK_PX);
	expect(text.x + text.width).toBeLessThanOrEqual(
		row.x + row.width + EDGE_SLACK_PX
	);
});

test("right to left keeps the rows inside their column and mirrors them", async ({
	page,
}) => {
	await page.setViewportSize({ height: 844, width: 390 });
	await openStory(page, "?dir=rtl");
	await openRun(pane(page, "transcript"));
	await openRun(pane(page, "run"));
	await expectInsideViewport(page, 390);
	// The state chip sits at the end of the line, which is the left here.
	const row = rows(pane(page, "queued"));
	const chip = await row.getByTestId("agent-message-state").boundingBox();
	const text = await row.getByTestId("agent-message-text").boundingBox();
	if (!(chip && text)) {
		throw new Error("the row is not laid out");
	}
	expect(chip.x + chip.width).toBeLessThan(text.x + text.width);
	mkdirSync(SHOTS_DIR, { recursive: true });
	await page.screenshot({
		fullPage: true,
		path: path.join(SHOTS_DIR, "all-light-phone-rtl.png"),
	});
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
			// Folded first: the state a reader sees before opening anything.
			await pane(page, "run").screenshot({
				path: path.join(SHOTS_DIR, `run-folded-${suffix}.png`),
			});
			await openRun(pane(page, "run"));
			await pane(page, "run").screenshot({
				path: path.join(SHOTS_DIR, `run-open-${suffix}.png`),
			});
			await openRun(pane(page, "transcript"));
			await pane(page, "transcript").screenshot({
				path: path.join(SHOTS_DIR, `transcript-${suffix}.png`),
			});
			for (const name of SHOT_PANES) {
				await pane(page, name).screenshot({
					path: path.join(SHOTS_DIR, `${name}-${suffix}.png`),
				});
			}
			await page.screenshot({
				fullPage: true,
				path: path.join(SHOTS_DIR, `all-${suffix}.png`),
			});
		}
	}
});
