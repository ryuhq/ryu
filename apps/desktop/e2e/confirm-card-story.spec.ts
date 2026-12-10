// Real-browser spec for the confirm card story
// (`e2e/harness/confirm-card-story.html`): Core's `confirm_action` card in the
// chat transcript.
//
// The unit tests cover the card's logic. This spec covers what only a painted
// page shows: that the real tool renderer draws the card from a Question part,
// that a press reaches the host with the right payload, that a danger button
// needs two separate presses on real click timing, and that the card keeps its
// shape in both themes at desktop and phone width. It also writes the
// screenshots a reviewer looks at.

import { mkdirSync } from "node:fs";
import path from "node:path";
import { expect, type Page, test } from "@playwright/test";

// Cold Vite compiles the transcript's module graph on first navigation.
test.describe.configure({ mode: "serial", timeout: 240_000 });

const STORY_URL = "/confirm-card-story.html";
const SHOTS_DIR =
	process.env.RYU_CONFIRM_SHOTS ?? "test-results/confirm-card-story";

const VIEWPORTS = [
	{ height: 900, name: "desktop", width: 1280 },
	{ height: 844, name: "phone", width: 390 },
] as const;
const THEMES = ["light", "dark"] as const;
const PANES = [
	"email",
	"long",
	"danger",
	"rtl",
	"sent",
	"edited",
	"deferred",
	"later",
	"unanswered",
	"read-only",
] as const;

async function openStory(page: Page, theme: "dark" | "light" = "light") {
	await page.goto(`${STORY_URL}?theme=${theme}`, {
		waitUntil: "domcontentloaded",
	});
	// The Markdown renderer is a lazy chunk; bold text in the preview means it
	// has replaced the plain-text fallback.
	await expect(
		card(page, "email").getByTestId("confirm-preview").locator("strong").first()
	).toBeVisible({ timeout: 180_000 });
}

function card(page: Page, pane: string) {
	return page.getByTestId(`story-${pane}`).getByTestId("confirm-card");
}

function answers(page: Page) {
	return page.getByTestId("story-answer");
}

test("the tool renderer draws the card from a Question part", async ({
	page,
}) => {
	await openStory(page);
	const email = card(page, "email");
	await expect(email).toHaveAttribute("data-state", "waiting");
	await expect(email.getByText("Send this email to Dana?")).toBeVisible();
	await expect(email.getByText("dana.whitfield@example.com")).toBeVisible();
	await expect(email.getByText("Re: Invoice 42 for March")).toBeVisible();
	await expect(email.getByText("Waiting for your decision")).toBeVisible();
	await expect(email.getByRole("button")).toHaveText([
		"Send",
		"Edit",
		"Keep draft",
	]);
	// A short preview has no fold.
	await expect(email.getByRole("button", { name: "Show all" })).toHaveCount(0);
});

test("a press reaches the host and freezes the card", async ({ page }) => {
	await openStory(page);
	const email = card(page, "email");
	await email.getByRole("button", { exact: true, name: "Send" }).click();
	await expect(email).toHaveAttribute("data-state", "answered");
	await expect(email.getByTestId("confirm-chosen")).toHaveText("Send");
	await expect(email.getByRole("button")).toHaveCount(0);
	// What was approved stays on the card.
	await expect(email.getByText("dana.whitfield@example.com")).toBeVisible();
	await expect(answers(page)).toHaveCount(1);
	await expect(answers(page)).toContainText('"toolCallId":"story-email"');
	await expect(answers(page)).toContainText('"selectedIds":["send"]');
	await expect(answers(page)).toContainText('"async":false');
});

test("a danger button needs two separate presses", async ({ page }) => {
	await openStory(page);
	const danger = card(page, "danger");
	await expect(danger).toHaveAttribute("data-danger", "true");
	const remove = danger.getByRole("button", { name: "Delete 3 files" });
	// A double click is one decision, not two.
	await remove.dblclick();
	await expect(danger.getByText("Click again to confirm")).toBeVisible();
	await expect(danger).toHaveAttribute("data-state", "waiting");
	await expect(answers(page)).toHaveCount(0);

	await page.waitForTimeout(700);
	await remove.click();
	await expect(danger).toHaveAttribute("data-state", "answered");
	await expect(danger.getByTestId("confirm-chosen")).toHaveText(
		"Delete 3 files"
	);
	await expect(answers(page)).toContainText('"selectedIds":["delete"]');
});

test("Edit asks what should change and sends the note", async ({ page }) => {
	await openStory(page);
	const long = card(page, "long");
	await long.getByRole("button", { exact: true, name: "Edit" }).click();
	const send = long.getByRole("button", { name: "Send to agent" });
	await expect(send).toBeDisabled();
	await long.getByLabel("What should change?").fill("Shorter, please.");
	await send.click();
	await expect(long).toHaveAttribute("data-state", "answered");
	await expect(long.getByTestId("confirm-chosen")).toHaveText("Edit");
	await expect(long.getByText("Shorter, please.")).toBeVisible();
	await expect(answers(page)).toContainText('"selectedIds":["edit"]');
	await expect(answers(page)).toContainText('"text":"Shorter, please."');
});

test("a long preview folds and opens", async ({ page }) => {
	await openStory(page);
	const long = card(page, "long");
	const preview = long.getByTestId("confirm-preview");
	await expect(preview).toHaveAttribute("data-folded", "true");
	const folded = await preview.boundingBox();
	await long.getByRole("button", { name: "Show all" }).click();
	await expect(preview).toHaveAttribute("data-folded", "false");
	const open = await preview.boundingBox();
	expect(open?.height ?? 0).toBeGreaterThan((folded?.height ?? 0) + 40);
	await expect(long.getByRole("button", { name: "Show less" })).toBeVisible();
});

test("frozen cards say what happened and offer no buttons", async ({
	page,
}) => {
	await openStory(page);
	await expect(card(page, "sent")).toHaveAttribute("data-state", "answered");
	await expect(card(page, "sent").getByTestId("confirm-chosen")).toHaveText(
		"Send"
	);
	await expect(card(page, "sent").locator("time")).toHaveCount(1);
	await expect(card(page, "edited").getByTestId("confirm-chosen")).toHaveText(
		"Edit"
	);
	await expect(
		card(page, "edited").getByText("Shorter, and say thank you.")
	).toBeVisible();
	await expect(card(page, "later").getByTestId("confirm-chosen")).toHaveText(
		"Keep draft"
	);
	await expect(card(page, "unanswered")).toHaveAttribute(
		"data-state",
		"unanswered"
	);
	await expect(card(page, "unanswered").getByText("Not answered")).toBeVisible();
	for (const pane of ["sent", "edited", "later", "unanswered"]) {
		await expect(card(page, pane).getByRole("button")).toHaveCount(0);
	}
});

test("a deferred card answers as a message, a card without a host cannot answer", async ({
	page,
}) => {
	await openStory(page);
	const readOnly = card(page, "read-only");
	await expect(readOnly.getByRole("button", { exact: true, name: "Send" })).toBeDisabled();

	const deferred = card(page, "deferred");
	await expect(deferred).toHaveAttribute("data-deferred", "true");
	await deferred.getByRole("button", { name: "Keep draft" }).click();
	await expect(deferred).toHaveAttribute("data-state", "answered");
	await expect(answers(page)).toContainText('"toolCallId":"story-deferred"');
	await expect(answers(page)).toContainText('"async":true');
});

test("no card grows wider than a phone screen", async ({ page }) => {
	await page.setViewportSize({ height: 844, width: 390 });
	await openStory(page);
	for (const pane of PANES) {
		const box = await card(page, pane).boundingBox();
		if (!box) {
			throw new Error(`${pane} card is not laid out`);
		}
		expect(box.x).toBeGreaterThanOrEqual(0);
		expect(box.x + box.width).toBeLessThanOrEqual(390);
		// Nothing inside the card is wider than the card.
		const inner = await card(page, pane).evaluate(
			(node) => node.scrollWidth - node.clientWidth
		);
		expect(inner).toBeLessThanOrEqual(0);
	}
	const overflow = await page.evaluate(
		() => document.documentElement.scrollWidth - window.innerWidth
	);
	expect(overflow).toBeLessThanOrEqual(0);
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
			await openStory(page, theme);
			await page.evaluate(async () => {
				await document.fonts.ready;
			});
			const shot = (name: string) =>
				path.join(SHOTS_DIR, `${name}-${theme}-${viewport.name}.png`);
			for (const pane of PANES) {
				await card(page, pane).screenshot({ path: shot(pane) });
			}
			await page.screenshot({ fullPage: true, path: shot("all") });

			// The two states that only exist after a press.
			const danger = card(page, "danger");
			await danger.getByRole("button", { name: "Delete 3 files" }).click();
			await expect(danger.getByText("Click again to confirm")).toBeVisible();
			await danger.screenshot({ path: shot("danger-armed") });
			const email = card(page, "email");
			await email.getByRole("button", { exact: true, name: "Edit" }).click();
			await email.getByLabel("What should change?").fill("Shorter, please.");
			await email.screenshot({ path: shot("note-open") });
		}
	}
});
