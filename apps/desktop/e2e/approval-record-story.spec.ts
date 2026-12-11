// Real-browser spec for the approval record story
// (`e2e/harness/approval-record-story.html`): the approval card in the
// transcript.
//
// The unit tests cover the pairing of a prompt with its record and the state a
// card shows. This spec covers what only a painted page shows: that the card
// sits in the real transcript, that an answer freezes it and the frozen card
// survives the reload, and that it keeps its shape in both themes, at phone
// width and on a right-to-left page. It also writes the screenshots a
// reviewer looks at.

import { mkdirSync } from "node:fs";
import path from "node:path";
import { expect, type Locator, type Page, test } from "@playwright/test";

// Cold Vite compiles the transcript's module graph on first navigation.
test.describe.configure({ mode: "serial", timeout: 240_000 });

const STORY_URL = "/approval-record-story.html";
const SHOTS_DIR =
	process.env.RYU_APPROVAL_SHOTS ?? "test-results/approval-record-story";

const VIEWPORTS = [
	{ height: 900, name: "desktop", width: 1280 },
	{ height: 844, name: "phone", width: 390 },
] as const;
const THEMES = ["light", "dark"] as const;

/** Every pane of `?view=states` with its state and the words the card shows. */
const PANES = [
	{
		buttons: 3,
		id: "pending-command",
		label: "Approval required",
		state: "pending",
	},
	{
		buttons: 3,
		id: "pending-files",
		label: "Approval required",
		state: "pending",
	},
	{
		buttons: 3,
		id: "pending-own",
		label: "Approval required",
		state: "pending",
	},
	{
		buttons: 3,
		id: "pending-api",
		label: "Approval required",
		state: "pending",
	},
	{
		buttons: 0,
		id: "waiting",
		label: "Waiting for an answer",
		state: "waiting",
	},
	{ buttons: 0, id: "allowed", label: "Allowed", state: "allowed" },
	{
		buttons: 0,
		id: "always-allowed",
		label: "Always allowed",
		state: "always_allowed",
	},
	{ buttons: 0, id: "denied", label: "Denied", state: "denied" },
	{ buttons: 0, id: "expired", label: "Expired", state: "expired" },
	{
		buttons: 0,
		id: "unanswered",
		label: "No answer recorded",
		state: "unanswered",
	},
	{ buttons: 0, id: "long", label: "Denied", state: "denied" },
	{ buttons: 3, id: "rtl", label: "Approval required", state: "pending" },
] as const;

type Theme = (typeof THEMES)[number];

async function openChat(page: Page, theme: Theme = "light") {
	await page.goto(`${STORY_URL}?theme=${theme}`, {
		waitUntil: "domcontentloaded",
	});
	await expect(chatCard(page)).toBeVisible({ timeout: 180_000 });
}

async function openStates(page: Page, theme: Theme = "light") {
	await page.goto(`${STORY_URL}?view=states&theme=${theme}`, {
		waitUntil: "domcontentloaded",
	});
	await expect(paneCard(page, "rtl")).toBeVisible({ timeout: 180_000 });
}

function chatCard(page: Page): Locator {
	return page
		.getByTestId("story-transcript")
		.getByTestId("approval-record-card");
}

function paneCard(page: Page, pane: string): Locator {
	return page.getByTestId(`story-${pane}`).getByTestId("approval-record-card");
}

function stateLabel(card: Locator): Locator {
	return card.getByTestId("approval-record-state");
}

test("the open request is a card in the transcript with Core's options", async ({
	page,
}) => {
	await openChat(page);
	const card = chatCard(page);
	await expect(card).toHaveCount(1);
	await expect(card).toHaveAttribute("data-state", "pending");
	await expect(card).toHaveAttribute("data-approval-request", "perm-1");
	await expect(card).toHaveAttribute("aria-label", "Run a command");
	await expect(
		card.getByText("remove the old build output and build again")
	).toBeVisible();
	await expect(card.locator("pre")).toHaveText(
		"rm -rf apps/desktop/dist && bun run build"
	);
	await expect(card.getByRole("button")).toHaveText([
		"Allow once",
		"Always allow",
		"Deny",
	]);
	// The card sits in the reply, below the sentence and the command row.
	const transcript = page.getByTestId("story-transcript");
	const sentence = await transcript
		.getByText("I will clear the old build output first.")
		.boundingBox();
	const box = await card.boundingBox();
	if (!(sentence && box)) {
		throw new Error("the reply is not laid out");
	}
	expect(box.y).toBeGreaterThan(sentence.y);
});

test("an answer freezes the card, and the frozen card survives a reload", async ({
	page,
}) => {
	await openChat(page);
	const card = chatCard(page);
	await card.getByRole("button", { name: "Always allow" }).click();

	// The window's own answer shows at once; Core's record then confirms it.
	await expect(card).toHaveAttribute("data-state", "always_allowed");
	await expect(stateLabel(card)).toHaveText("Always allowed");
	await expect(card.getByRole("button")).toHaveCount(0);
	await expect(page.getByTestId("story-sent")).toHaveText("perm-1:always");
	await expect(page.getByTestId("story-record-parts")).toHaveText("1");

	await page.getByTestId("story-reload").click();
	// The stored message has no prompt part, and the reloaded chat does not
	// know this window's click: the record alone draws the card.
	await expect(page.getByTestId("story-prompt-parts")).toHaveText("0");
	await expect(card).toHaveCount(1);
	await expect(card).toHaveAttribute("data-state", "always_allowed");
	await expect(stateLabel(card)).toHaveText("Always allowed");
	await expect(card.locator("pre")).toHaveText(
		"rm -rf apps/desktop/dist && bun run build"
	);
	await expect(card.getByRole("button")).toHaveCount(0);
	// One answer went out, whatever was clicked afterwards.
	await expect(page.getByTestId("story-sent")).toHaveText("perm-1:always");
});

test("Deny is kept as Denied", async ({ page }) => {
	await openChat(page);
	const card = chatCard(page);
	await card.getByRole("button", { name: "Deny" }).click();
	await expect(card).toHaveAttribute("data-state", "denied");
	await expect(page.getByTestId("story-sent")).toHaveText("perm-1:no");
	await expect(page.getByTestId("story-record-parts")).toHaveText("1");
	await page.getByTestId("story-reload").click();
	await expect(card).toHaveAttribute("data-state", "denied");
	await expect(stateLabel(card)).toHaveText("Denied");
});

test("a request the turn left open says no answer was recorded", async ({
	page,
}) => {
	await openChat(page);
	await page.getByTestId("story-reload").click();
	const card = chatCard(page);
	await expect(card).toHaveAttribute("data-state", "unanswered");
	await expect(stateLabel(card)).toHaveText("No answer recorded");
	await expect(card.getByRole("button")).toHaveCount(0);
	await expect(page.getByTestId("story-sent")).toHaveText("");
});

test("every state shows its own words and only open requests have buttons", async ({
	page,
}) => {
	await openStates(page);
	for (const pane of PANES) {
		const card = paneCard(page, pane.id);
		await expect(card).toHaveCount(1);
		await expect(card).toHaveAttribute("data-state", pane.state);
		await expect(stateLabel(card)).toHaveText(pane.label);
		await expect(card.getByRole("button")).toHaveCount(pane.buttons);
	}
	await expect(paneCard(page, "pending-files")).toHaveAttribute(
		"aria-label",
		"Change files"
	);
	await expect(paneCard(page, "pending-files").locator("li")).toHaveText([
		"apps/desktop/src/pages/ChatPage.tsx",
		"apps/desktop/src/pages/ChatPage.test.tsx",
	]);
	// Ryu's own prompt reads from Core's localizable sentences.
	const own = paneCard(page, "pending-own");
	await expect(own).toHaveAttribute("aria-label", "Permission request");
	await expect(own.getByText("Change the agent Research helper")).toBeVisible();
	await expect(own.getByRole("button")).toHaveText([
		"Allow once",
		"Allow for this chat",
		"Deny",
	]);
	await expect(
		paneCard(page, "long").getByText(
			"The full request was too large to keep here."
		)
	).toBeVisible();
});

test("a call of Ryu's own API shows the rows of the composer prompt", async ({
	page,
}) => {
	await openStates(page);
	const card = paneCard(page, "pending-api");
	const call = card.getByTestId("permission-call-detail");
	// The endpoint and the deciding fields are on the card without a click.
	await expect(call.locator("[data-permission-call]")).toContainText(
		"POST /api/mcp/servers"
	);
	await expect(call.locator("[data-permission-call]")).toContainText("npx");
	// A value of the environment is never drawn, open or folded.
	await expect(card).not.toContainText("story-value-that-must-stay-hidden");
	// The choice for the chat says what else it covers.
	await expect(
		card.getByText(/also allows every later call to this endpoint/)
	).toBeVisible();
	await expect(card.getByRole("button")).toHaveText([
		"Allow once",
		"Allow for this chat",
		"Deny",
	]);
	// A surface with no host shows the request and offers no buttons.
	await expect(paneCard(page, "waiting").getByRole("button")).toHaveCount(0);
});

test("the card never grows wider than its column at phone width", async ({
	page,
}) => {
	await page.setViewportSize({ height: 844, width: 390 });
	await openStates(page);
	for (const pane of PANES) {
		const box = await paneCard(page, pane.id).boundingBox();
		if (!box) {
			throw new Error(`${pane.id} card is not laid out`);
		}
		expect(box.x).toBeGreaterThanOrEqual(0);
		expect(box.x + box.width).toBeLessThanOrEqual(390);
	}
	const overflow = await page.evaluate(
		() => document.documentElement.scrollWidth - window.innerWidth
	);
	expect(overflow).toBeLessThanOrEqual(0);
	// The long command stays inside the card. Under a host it is the composer
	// prompt's code block, which scrolls inside itself instead of wrapping.
	const long = paneCard(page, "long");
	const cardBox = await long.boundingBox();
	const codeBox = await long.locator("pre").boundingBox();
	if (!(cardBox && codeBox)) {
		throw new Error("the long command is not laid out");
	}
	expect(codeBox.x).toBeGreaterThanOrEqual(cardBox.x);
	expect(codeBox.x + codeBox.width).toBeLessThanOrEqual(
		cardBox.x + cardBox.width + 1
	);
});

test("on a right-to-left page the card is mirrored", async ({ page }) => {
	await openStates(page);
	const card = paneCard(page, "rtl");
	const heading = await card.getByText("Change files").boundingBox();
	const state = await stateLabel(card).boundingBox();
	if (!(heading && state)) {
		throw new Error("the right-to-left card is not laid out");
	}
	// Heading at the right, state at the left: the mirror of left-to-right.
	expect(state.x).toBeLessThan(heading.x);
	// File paths stay left-to-right inside it.
	await expect(card.locator("ul")).toHaveAttribute("dir", "ltr");
});

test("screenshots of every state, both themes, desktop and phone", async ({
	page,
}) => {
	mkdirSync(SHOTS_DIR, { recursive: true });
	const shot = (name: string) => path.join(SHOTS_DIR, `${name}.png`);
	for (const viewport of VIEWPORTS) {
		await page.setViewportSize({
			height: viewport.height,
			width: viewport.width,
		});
		for (const theme of THEMES) {
			const suffix = `${theme}-${viewport.name}`;
			await openStates(page, theme);
			await page.evaluate(async () => {
				await document.fonts.ready;
			});
			for (const pane of PANES) {
				await paneCard(page, pane.id).screenshot({
					path: shot(`${pane.id}-${suffix}`),
				});
			}
			await page.screenshot({ fullPage: true, path: shot(`all-${suffix}`) });

			// Before this card existed: the same turn, nothing in the transcript.
			await page.goto(`${STORY_URL}?view=before&theme=${theme}`, {
				waitUntil: "domcontentloaded",
			});
			await expect(
				page
					.getByTestId("story-before")
					.getByText("I will clear the old build output first.")
			).toBeVisible({ timeout: 180_000 });
			await expect(page.getByTestId("approval-record-card")).toHaveCount(0);
			await page.screenshot({ path: shot(`before-${suffix}`) });

			await openChat(page, theme);
			await page.evaluate(async () => {
				await document.fonts.ready;
			});
			await page.screenshot({ path: shot(`chat-open-${suffix}`) });
			await chatCard(page).getByRole("button", { name: "Allow once" }).click();
			await expect(chatCard(page)).toHaveAttribute("data-state", "allowed");
			await expect(page.getByTestId("story-record-parts")).toHaveText("1");
			await page.getByTestId("story-reload").click();
			await expect(page.getByTestId("story-prompt-parts")).toHaveText("0");
			await page.screenshot({ path: shot(`chat-reloaded-${suffix}`) });
		}
	}
});
