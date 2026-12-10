// Real-browser spec for the Graph view of the Sessions panel, on the story of
// `e2e/harness/thread-hierarchy-story.{html,tsx}`. The story mounts the REAL
// `ThreadHierarchyBar` over a nest of sessions and fakes Core at `fetch`.
//
// The contract under test:
//   • Sessions opens as the list; Graph shows the same nest top down, one box
//     per thread with its title, bot and state, a line from parent to child;
//   • a box opens its own thread, and the box of the open thread is marked;
//   • a branch folds and unfolds, and the arrow keys walk the nest;
//   • a deep nest opens around the open thread, a wide one fits on request;
//   • neither the zoom buttons nor the small map cover the open thread or the
//     boxes beside it, and the map only shows for a nest larger than the frame;
//   • the picture follows the nest while its sessions run;
//   • the graph fits a phone and keeps its shape in Arabic, where every label
//     and state word reads in Arabic.
//
// Screenshots for review go to THREAD_HIERARCHY_SHOTS when it is set.

import { mkdirSync } from "node:fs";
import path from "node:path";
import { expect, type Page, type TestInfo, test } from "@playwright/test";

// Cold Vite compiles the bar's module graph on the first navigation.
test.describe.configure({ timeout: 120_000 });

const STORY_URL = "/thread-hierarchy-story.html";
const SHOTS_DIR = process.env.THREAD_HIERARCHY_SHOTS;
const DESKTOP = { height: 800, width: 1280 };
const PHONE = { height: 844, width: 390 };

// A small nest (`depth=3&beside=1`) and the story's default one, as
// [thread, the thread it hangs under].
const SMALL = "&depth=3&beside=1";
const SMALL_NEST: [string, string | null][] = [
	["scout", null],
	["triage", "scout"],
	["session-1", "scout"],
	["session-2", "session-1"],
	["session-3", "session-2"],
	["changelog", "session-2"],
];
const NEST: [string, string | null][] = [
	["scout", null],
	["triage", "scout"],
	["session-1", "scout"],
	["session-2", "session-1"],
	["session-3", "session-2"],
	["session-4", "session-3"],
	["session-5", "session-4"],
	["macos", "session-4"],
	["docs", "session-4"],
	["changelog", "session-4"],
];

const panel = (page: Page) => page.getByTestId("sessions-panel");
const frame = (page: Page) => page.getByTestId("thread-graph");
const nodes = (page: Page) => page.getByTestId("thread-graph-node");
const box = (page: Page, id: string) =>
	page.locator(`[data-graph-node="${id}"]`);
/** The whole node of a thread: its box and its fold control. */
const node = (page: Page, id: string) =>
	nodes(page).filter({ has: box(page, id) });
const currentThread = (page: Page) => page.getByTestId("current-thread");

async function openPanel(page: Page, query: string, viewport = DESKTOP) {
	await page.setViewportSize(viewport);
	await page.goto(`${STORY_URL}${query}`);
	await expect(page.getByTestId("thread-hierarchy-bar")).toBeVisible();
	await page.getByTestId("sessions-trigger").click();
	await expect(panel(page)).toBeVisible();
}

async function showGraph(page: Page) {
	if (!(await panel(page).isVisible())) {
		await page.getByTestId("sessions-trigger").click();
	}
	await page.getByTestId("sessions-view-graph").click();
	await expect(panel(page)).toHaveAttribute("data-view", "graph");
	await expect(frame(page)).toBeVisible();
	await expect(nodes(page).first()).toBeVisible();
}

async function openGraph(page: Page, query: string, viewport = DESKTOP) {
	await openPanel(page, query, viewport);
	await showGraph(page);
}

async function shot(page: Page, testInfo: TestInfo, name: string) {
	if (SHOTS_DIR) {
		mkdirSync(SHOTS_DIR, { recursive: true });
	}
	// Let the popover and the canvas come to rest before the picture is taken.
	await page.waitForTimeout(500);
	await page.screenshot({
		path: SHOTS_DIR ? path.join(SHOTS_DIR, name) : testInfo.outputPath(name),
	});
}

/** Whether the whole box of a thread lies inside the frame of the graph. */
async function inFrame(page: Page, id: string): Promise<boolean> {
	const outer = await frame(page).boundingBox();
	const inner = await box(page, id).boundingBox();
	if (!(outer && inner)) {
		return false;
	}
	return (
		inner.x >= outer.x &&
		inner.y >= outer.y &&
		inner.x + inner.width <= outer.x + outer.width &&
		inner.y + inner.height <= outer.y + outer.height
	);
}

/** The zoom buttons and, when shown, the map: the controls over the canvas. */
async function controlRects(page: Page) {
	const rects: { height: number; width: number; x: number; y: number }[] = [];
	for (const selector of [".react-flow__controls", ".react-flow__minimap"]) {
		const rect =
			(await page.locator(selector).count()) > 0
				? await page.locator(selector).boundingBox()
				: null;
		if (rect) {
			rects.push(rect);
		}
	}
	return rects;
}

/** Whether no control over the canvas covers any part of a thread's box. */
async function clearOfControls(page: Page, id: string): Promise<boolean> {
	const inner = await box(page, id).boundingBox();
	if (!inner) {
		return false;
	}
	return (await controlRects(page)).every(
		(rect) =>
			inner.x + inner.width <= rect.x ||
			rect.x + rect.width <= inner.x ||
			inner.y + inner.height <= rect.y ||
			rect.y + rect.height <= inner.y
	);
}

/** Every child box starts below the lower edge of its parent's box. */
async function expectTopDown(page: Page, nest: [string, string | null][]) {
	for (const [id, parent] of nest) {
		if (parent === null) {
			continue;
		}
		const above = await box(page, parent).boundingBox();
		const below = await box(page, id).boundingBox();
		expect(below?.y ?? 0).toBeGreaterThanOrEqual(
			(above?.y ?? 0) + (above?.height ?? 0)
		);
	}
}

test("Sessions opens as the list, and Graph draws the same nest top down", async ({
	page,
}, testInfo) => {
	await openPanel(page, `?theme=light${SMALL}`);
	// The list is still the first view; the graph is one click away.
	await expect(panel(page)).toHaveAttribute("data-view", "list");
	await expect(page.getByRole("tree")).toBeVisible();
	await expect(page.getByTestId("thread-tree-row")).toHaveCount(6);
	await expect(page.getByTestId("sessions-view-list")).toHaveAttribute(
		"aria-pressed",
		"true"
	);
	await shot(page, testInfo, "graph-list-view-light.png");

	await showGraph(page);
	await expect(page.getByRole("tree")).toHaveCount(0);
	await expect(nodes(page)).toHaveCount(SMALL_NEST.length);
	await expect(page.locator(".react-flow__edge")).toHaveCount(
		SMALL_NEST.length - 1
	);
	await expectTopDown(page, SMALL_NEST);
	// A small nest is shown whole, needs no map, and no control covers a box.
	for (const [id] of SMALL_NEST) {
		expect(await inFrame(page, id)).toBe(true);
		expect(await clearOfControls(page, id)).toBe(true);
	}
	await expect(page.locator(".react-flow__minimap")).toHaveCount(0);
	// The open thread is the marked box, and the only one.
	await expect(box(page, "session-3")).toHaveAttribute("aria-current", "page");
	await expect(page.locator("[data-graph-node][aria-current]")).toHaveCount(1);
	// A box carries the title, the bot and the state of its thread.
	await expect(box(page, "session-3")).toContainText(
		"Bisect the upload regression"
	);
	await expect(
		box(page, "session-3").getByTestId("thread-graph-state")
	).toHaveText("Failed");
	await expect(node(page, "session-3")).toHaveAttribute("data-state", "failed");
	await expect(node(page, "triage")).toHaveAttribute(
		"data-state",
		"interrupted"
	);
	await expect(node(page, "session-1")).toHaveAttribute("data-state", "done");
	await expect(
		box(page, "changelog").getByTestId("thread-graph-agent")
	).toHaveText("Quill");
	await shot(page, testInfo, "graph-small-light.png");

	// Back to the list: the same threads, as rows.
	await page.getByTestId("sessions-view-list").click();
	await expect(page.getByTestId("thread-tree-row")).toHaveCount(6);
	await expect(frame(page)).toHaveCount(0);

	await openGraph(page, `?theme=dark${SMALL}`);
	await expect(nodes(page)).toHaveCount(SMALL_NEST.length);
	await shot(page, testInfo, "graph-small-dark.png");
});

test("every state has its box, and a box opens its own thread", async ({
	page,
}) => {
	await openGraph(page, "?theme=light");
	await expect(nodes(page)).toHaveCount(NEST.length);
	await expectTopDown(page, NEST);
	const states: [string, number][] = [
		["running", 3],
		["done", 3],
		["failed", 2],
		["waiting", 1],
		["interrupted", 1],
	];
	for (const [state, count] of states) {
		await expect(
			page.locator(`[data-testid="thread-graph-node"][data-state="${state}"]`)
		).toHaveCount(count);
	}
	await expect(node(page, "docs")).toHaveAttribute("data-state", "waiting");

	await openGraph(page, `?theme=light${SMALL}`);
	for (const [id] of SMALL_NEST) {
		if (!(await frame(page).isVisible())) {
			await showGraph(page);
		}
		await box(page, id).click();
		await expect(currentThread(page)).toHaveText(id);
	}
	await showGraph(page);
	await expect(box(page, "changelog")).toHaveAttribute("aria-current", "page");
});

test("a branch folds and unfolds, and the arrow keys walk the nest", async ({
	page,
}, testInfo) => {
	await openGraph(page, `?theme=dark${SMALL}`);
	await node(page, "session-1").getByTestId("thread-graph-toggle").click();
	await expect(nodes(page)).toHaveCount(3);
	await expect(
		node(page, "session-1").getByTestId("thread-graph-toggle")
	).toHaveAttribute("aria-expanded", "false");
	await expect(
		node(page, "session-1").getByTestId("thread-graph-hidden")
	).toHaveText("3");
	// Folding is not opening.
	await expect(currentThread(page)).toHaveText("session-3");
	await shot(page, testInfo, "graph-small-dark-folded.png");

	await box(page, "session-1").focus();
	await page.keyboard.press("ArrowDown");
	await expect(nodes(page)).toHaveCount(SMALL_NEST.length);
	await expect(box(page, "session-1")).toBeFocused();
	await page.keyboard.press("ArrowDown");
	await expect(box(page, "session-2")).toBeFocused();
	await page.keyboard.press("ArrowUp");
	await expect(box(page, "session-1")).toBeFocused();
	await page.keyboard.press("ArrowLeft");
	await expect(box(page, "triage")).toBeFocused();
	await page.keyboard.press("ArrowRight");
	await expect(box(page, "session-1")).toBeFocused();
	await page.keyboard.press("Home");
	await expect(box(page, "scout")).toBeFocused();
	await page.keyboard.press("End");
	await expect(box(page, "changelog")).toBeFocused();
	await page.keyboard.press("Enter");
	await expect(currentThread(page)).toHaveText("changelog");
});

test("a deep nest opens around the open thread and the keys bring the rest", async ({
	page,
}, testInfo) => {
	await openGraph(page, "?theme=light&depth=7");
	await expect(nodes(page)).toHaveCount(12);
	await expect(box(page, "session-7")).toHaveAttribute("aria-current", "page");
	expect(await inFrame(page, "session-7")).toBe(true);
	expect(await inFrame(page, "scout")).toBe(false);
	// Part of the nest is out of sight, so the map shows; it covers nothing
	// the graph opened on.
	await expect(page.locator(".react-flow__minimap")).toBeVisible();
	for (const id of ["session-7", "session-6", "macos"]) {
		expect(await clearOfControls(page, id)).toBe(true);
	}
	await shot(page, testInfo, "graph-deep-light.png");

	await box(page, "session-7").focus();
	await page.keyboard.press("Home");
	await expect(box(page, "scout")).toBeFocused();
	await expect.poll(() => inFrame(page, "scout")).toBe(true);

	await openGraph(page, "?theme=dark&depth=7");
	await page.locator(".react-flow__controls-fitview").click();
	await expect.poll(() => inFrame(page, "scout")).toBe(true);
	await expect.poll(() => inFrame(page, "session-7")).toBe(true);
	await shot(page, testInfo, "graph-deep-dark-fit.png");
});

test("a wide nest gets a map, and Fit shows all of it", async ({
	page,
}, testInfo) => {
	await openGraph(page, "?theme=light&wide=12");
	await expect(nodes(page)).toHaveCount(NEST.length + 12);
	const map = page.locator(".react-flow__minimap");
	await expect(map).toBeVisible();
	// A small map: far less than the 200 by 150 of the canvas library.
	const mapRect = await map.boundingBox();
	expect(mapRect?.width ?? 999).toBeLessThanOrEqual(120);
	expect(mapRect?.height ?? 999).toBeLessThanOrEqual(80);
	expect(await inFrame(page, "session-5")).toBe(true);
	// The open thread, its parent and the box beside it are not covered.
	for (const id of ["session-5", "session-4", "macos"]) {
		expect(await clearOfControls(page, id)).toBe(true);
	}
	await shot(page, testInfo, "graph-wide-light.png");

	await page.locator(".react-flow__controls-fitview").click();
	for (const id of ["scout", "triage", "wide-12", "session-5", "changelog"]) {
		await expect.poll(() => inFrame(page, id)).toBe(true);
	}
	// Fit keeps every box out of the corners of the controls.
	for (const [id] of NEST) {
		await expect.poll(() => clearOfControls(page, id)).toBe(true);
	}
	await shot(page, testInfo, "graph-wide-light-fit.png");

	await openGraph(page, "?theme=dark&wide=12");
	await expect(nodes(page)).toHaveCount(NEST.length + 12);
	await shot(page, testInfo, "graph-wide-dark.png");

	// In Arabic the canvas stays a map: the zoom buttons keep the lower left
	// corner, the map the lower right one, and neither covers the open thread.
	await openGraph(page, "?theme=light&locale=ar&wide=12");
	await expect(map).toBeVisible();
	const buttons = await page.locator(".react-flow__controls").boundingBox();
	const arabicMap = await map.boundingBox();
	expect(buttons?.x ?? 0).toBeLessThan(arabicMap?.x ?? 0);
	for (const id of ["session-5", "session-4", "macos"]) {
		expect(await clearOfControls(page, id)).toBe(true);
	}
	await shot(page, testInfo, "graph-wide-ar.png");
});

test("the picture follows the nest while its sessions run", async ({
	page,
}) => {
	await openGraph(page, "?theme=light");
	await expect(nodes(page)).toHaveCount(NEST.length);
	await expect(node(page, "docs")).toHaveAttribute("data-state", "waiting");
	// Core's next answer differs. The panel asks again on its own: nothing is
	// clicked from here on.
	await page.evaluate(() => {
		window.dispatchEvent(new Event("story:nest-moved"));
	});
	await expect(box(page, "followup")).toHaveCount(1, { timeout: 20_000 });
	await expect(nodes(page)).toHaveCount(NEST.length + 1);
	await expect(node(page, "docs")).toHaveAttribute("data-state", "done");
	await expect(node(page, "followup")).toHaveAttribute("data-state", "running");
	// The list beside it reads the same tree.
	await page.getByTestId("sessions-view-list").click();
	await expect(page.locator('[data-tree-row="followup"]')).toHaveCount(1);
});

test("the graph fits a phone and keeps its shape in Arabic", async ({
	page,
}, testInfo) => {
	await openGraph(page, `?theme=dark${SMALL}`, PHONE);
	const outer = await panel(page).boundingBox();
	expect(outer?.x ?? -1).toBeGreaterThanOrEqual(0);
	expect((outer?.x ?? 0) + (outer?.width ?? 0)).toBeLessThanOrEqual(
		PHONE.width
	);
	await expect(nodes(page)).toHaveCount(SMALL_NEST.length);
	expect(await inFrame(page, "session-3")).toBe(true);
	// The frame is too narrow for a map; the zoom buttons cover no box near
	// the open thread.
	await expect(page.locator(".react-flow__minimap")).toHaveCount(0);
	for (const id of ["session-3", "session-2", "changelog"]) {
		expect(await clearOfControls(page, id)).toBe(true);
	}
	await shot(page, testInfo, "graph-phone-dark.png");

	await openGraph(page, `?theme=light&locale=ar${SMALL}`);
	await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
	await expect(nodes(page)).toHaveCount(SMALL_NEST.length);
	// The canvas is a map: it stays left to right, the text in a box does not.
	await expect(frame(page)).toHaveAttribute("dir", "ltr");
	await expect(box(page, "session-3")).toHaveAttribute("dir", "rtl");
	await expectTopDown(page, SMALL_NEST);
	// Every label reads in Arabic, as the official catalog says (locales/ar.json):
	// the view switch, the state of a box, and the Defaults button of the bar.
	await expect(page.getByTestId("sessions-view-list")).toHaveText("قائمة");
	await expect(page.getByTestId("sessions-view-graph")).toHaveText(
		"الرسم البياني"
	);
	const state = (id: string) => box(page, id).getByTestId("thread-graph-state");
	await expect(state("scout")).toHaveText("قيد التشغيل");
	await expect(state("triage")).toHaveText("تمت المقاطعة");
	await expect(state("session-1")).toHaveText("تم");
	await expect(state("session-3")).toHaveText("فشل");
	await expect(
		page.getByRole("button", { name: "الإعدادات الافتراضية" })
	).toBeVisible();
	await shot(page, testInfo, "graph-small-ar.png");
});
