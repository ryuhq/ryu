// Real-browser spec for the shopping shortlist card story
// (`e2e/harness/shopping-card-story.html`): the in-chat comparison card of
// `shopping.shortlist`.
//
// The unit tests cover the card's logic. This spec covers what only a painted
// page shows: that the card keeps its shape in both themes at desktop and
// phone width with the longest text Core accepts, that the keyboard reaches
// every control, and that the only way to a store is a plain link. It also
// writes the screenshots a reviewer looks at.
//
// The spec never follows a store link, so no request leaves the machine.

import { mkdirSync } from "node:fs";
import path from "node:path";
import { expect, type Page, test } from "@playwright/test";

// Cold Vite compiles the card's module graph on first navigation.
test.describe.configure({ mode: "serial", timeout: 180_000 });

const STORY_URL = "/shopping-card-story.html";
const SHOTS_DIR =
	process.env.RYU_SHOPPING_SHOTS ?? "test-results/shopping-card-story";
const SEND = "Send my choice";
const NONE = "None of these";
const MONEY_WORDS = /\b(buy|pay|checkout|order|purchase)\b/i;
const SGD_PRICE = /SGD\s349\.90/;

const VIEWPORTS = [
	{ height: 900, name: "desktop", width: 1280 },
	{ height: 844, name: "phone", width: 390 },
] as const;
const THEMES = ["light", "dark"] as const;
const SHOT_PANES = [
	"open",
	"chosen",
	"none",
	"flaky",
	"read-only",
	"crowded",
] as const;

async function openStory(page: Page, theme: "dark" | "light" = "light") {
	await page.goto(`${STORY_URL}?theme=${theme}`, {
		waitUntil: "domcontentloaded",
	});
	await expect(card(page, "crowded")).toBeVisible({ timeout: 120_000 });
}

function card(page: Page, pane: string) {
	return page
		.getByTestId(`story-${pane}`)
		.getByTestId("shopping-shortlist-card");
}

test("an open card shows each option with its price, store and host", async ({
	page,
}) => {
	await openStory(page);
	const open = card(page, "open");
	await expect(open).toHaveAttribute("data-state", "open");
	await expect(
		open.getByText("You open the store and pay there. Ryu buys nothing for you.")
	).toBeVisible();
	const rows = open.getByTestId("shortlist-option");
	await expect(rows).toHaveCount(3);
	await expect(rows.nth(0)).toContainText("Recommended");
	await expect(rows.nth(0).getByTestId("shortlist-price")).toHaveText(
		SGD_PRICE
	);
	await expect(rows.nth(0)).toContainText("In stock");
	await expect(rows.nth(1)).toContainText("Out of stock");
	await expect(rows.nth(1)).not.toContainText("Recommended");
	await expect(rows.nth(2)).toContainText("See the price at the store");
	// The host is the address the link opens, not a name a page chose.
	await expect(open.getByTestId("shortlist-host")).toHaveText([
		"audio.example.com",
		"www.example.org",
		"store.example.net",
	]);
});

test("the only way to a store is a plain link, and nothing buys", async ({
	page,
}) => {
	await openStory(page);
	const open = card(page, "open");
	const links = open.getByRole("link");
	await expect(links).toHaveCount(3);
	const first = open.getByRole("link", {
		name: "Open store at audio.example.com",
	});
	await expect(first).toHaveAttribute(
		"href",
		"https://audio.example.com/products/aria-pro?color=black"
	);
	for (const link of await links.all()) {
		await expect(link).toHaveAttribute("target", "_blank");
		await expect(link).toHaveAttribute("rel", "noopener noreferrer");
		expect(await link.getAttribute("href")).toMatch(/^https:\/\//);
	}
	// No control on any card buys, pays, orders or checks out.
	const controls = page
		.getByTestId("shopping-shortlist-card")
		.locator("button, [role=checkbox], a");
	for (const control of await controls.all()) {
		const name =
			(await control.getAttribute("aria-label")) ??
			(await control.textContent()) ??
			"";
		expect(name).not.toMatch(MONEY_WORDS);
	}
	await expect(open.getByRole("button")).toHaveText([NONE, SEND]);
});

test("the card never grows wider than its column", async ({ page }) => {
	await page.setViewportSize({ height: 844, width: 390 });
	await openStory(page);
	for (const pane of ["open", "crowded"]) {
		const box = await card(page, pane).boundingBox();
		if (!box) {
			throw new Error(`${pane} card is not laid out`);
		}
		expect(box.x).toBeGreaterThanOrEqual(0);
		expect(box.x + box.width).toBeLessThanOrEqual(390);
	}
	const overflow = await page.evaluate(
		() => document.documentElement.scrollWidth - window.innerWidth
	);
	expect(overflow).toBeLessThanOrEqual(0);
});

test("the keyboard ticks an option and sends the choice", async ({ page }) => {
	await openStory(page);
	const open = card(page, "open");
	const send = open.getByRole("button", { name: SEND });
	await expect(send).toBeDisabled();
	const second = open.getByRole("checkbox", { name: "Choose Aria Lite" });
	await second.focus();
	await page.keyboard.press("Space");
	await expect(second).toBeChecked();
	await expect(send).toBeEnabled();
	// Tab moves on to that row's store link, in reading order.
	await page.keyboard.press("Tab");
	await expect(
		open.getByRole("link", { name: "Open store at www.example.org" })
	).toBeFocused();
	await send.focus();
	await page.keyboard.press("Enter");
	await expect(open).toHaveAttribute("data-state", "chosen");
	await expect(open.getByRole("checkbox")).toHaveCount(0);
	await expect(open.getByRole("button")).toHaveCount(0);
	// The links stay, so the user can still open the store.
	await expect(open.getByRole("link")).toHaveCount(3);
	// The agent hears positions in fixed wording, nothing a page wrote.
	const told = page.getByTestId("story-follow-ups");
	await expect(told).toContainText(
		"I pick these positions from the shortlist: 2."
	);
	await expect(told).toContainText("Do not buy anything for me.");
	await expect(told).not.toContainText("Aria");
	await expect(told).not.toContainText("example.org");
});

test("None of these closes the card and says nothing was bought", async ({
	page,
}) => {
	await openStory(page);
	const open = card(page, "open");
	await open.getByRole("button", { name: NONE }).click();
	await expect(open).toHaveAttribute("data-state", "none");
	await expect(
		open.getByText("You chose none of these. Nothing was bought.")
	).toBeVisible();
	await expect(page.getByTestId("story-follow-ups")).toContainText(
		"None of these options fit. Do not buy anything."
	);
});

test("an answer that could not be sent can be sent again", async ({ page }) => {
	await openStory(page);
	const flaky = card(page, "flaky");
	await flaky.getByRole("checkbox", { name: "Choose Studio One" }).click();
	await flaky.getByRole("button", { name: SEND }).click();
	await expect(flaky.getByRole("alert")).toBeVisible();
	await expect(page.getByTestId("story-follow-ups")).toBeEmpty();
	await flaky.getByRole("button", { name: "Send again" }).click();
	await expect(flaky.getByRole("alert")).toHaveCount(0);
	await expect(flaky).toHaveAttribute("data-state", "chosen");
	await expect(page.getByTestId("story-follow-ups")).toContainText(
		"I pick these positions from the shortlist: 3."
	);
});

test("closed, read-only and refused cards offer nothing to send", async ({
	page,
}) => {
	await openStory(page);
	await expect(card(page, "chosen")).toHaveAttribute("data-state", "chosen");
	await expect(card(page, "chosen")).toContainText("You chose 2 options.");
	await expect(card(page, "none")).toHaveAttribute("data-state", "none");
	for (const pane of ["chosen", "none", "read-only"]) {
		await expect(card(page, pane).getByRole("button")).toHaveCount(0);
		await expect(card(page, pane).getByRole("checkbox")).toHaveCount(0);
		await expect(card(page, pane).getByRole("link")).toHaveCount(3);
	}
	// A call Core refused draws no card and no link at all.
	const refused = page.getByTestId("story-refused");
	await expect(refused.getByTestId("shopping-shortlist-card")).toHaveCount(0);
	await expect(refused.getByRole("link")).toHaveCount(0);
	const streaming = page.getByTestId("story-streaming");
	await expect(streaming).toContainText("Putting together a shortlist");
	await expect(streaming.getByRole("link")).toHaveCount(0);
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
			// One ticked option on the open card, and the retry row on the
			// card whose first answer fails.
			await card(page, "open")
				.getByRole("checkbox", { name: "Choose Aria Lite" })
				.click();
			await card(page, "flaky").getByRole("button", { name: NONE }).click();
			await expect(card(page, "flaky").getByRole("alert")).toBeVisible();
			for (const pane of SHOT_PANES) {
				await card(page, pane).screenshot({
					path: path.join(SHOTS_DIR, `${pane}-${theme}-${viewport.name}.png`),
				});
			}
			await page.screenshot({
				fullPage: true,
				path: path.join(SHOTS_DIR, `all-${theme}-${viewport.name}.png`),
			});
		}
	}
});
