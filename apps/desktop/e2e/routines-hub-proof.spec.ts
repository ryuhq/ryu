import { mkdir } from "node:fs/promises";
import path from "node:path";
import { expect, type Page, test } from "@playwright/test";

// The one Routines page: every agent's routines, their calendar and their
// runs, one "New routine" button and the one routine editor. Pictures go to
// ROUTINES_SHOTS_DIR when set (the screenshot job), else the test output.
const PROOF_PAGE = "/routines-hub-proof.html";
const APP_MIN_WIDTH = 800;

interface RecordedRequest {
	body: unknown;
	method: string;
	path: string;
}

async function shot(page: Page, name: string): Promise<void> {
	const directory = process.env.ROUTINES_SHOTS_DIR;
	const file = directory
		? path.join(directory, `${name}.png`)
		: test.info().outputPath(`${name}.png`);
	await mkdir(path.dirname(file), { recursive: true });
	await page.screenshot({ animations: "disabled", fullPage: true, path: file });
}

function requests(page: Page): Promise<RecordedRequest[]> {
	return page.evaluate(
		() =>
			(
				Reflect.get(window, "__routinesHubFixture") as {
					requests: RecordedRequest[];
				}
			).requests
	);
}

function openedTabs(page: Page): Promise<string[]> {
	return page.evaluate(
		() =>
			(Reflect.get(window, "__routinesHubFixture") as { openedTabs: string[] })
				.openedTabs
	);
}

async function openPage(page: Page, search = ""): Promise<void> {
	await page.goto(`${PROOF_PAGE}${search}`);
	await expect(page.getByRole("heading", { name: "Routines" })).toBeVisible();
}

function row(page: Page, name: string | RegExp) {
	return page.getByTestId("routine-row").filter({ hasText: name });
}

test("the Routines tab lists every agent's routines, hides system jobs and pauses in place", async ({
	page,
}) => {
	await page.addInitScript(() => localStorage.clear());
	await openPage(page);
	await expect(page.getByText("Times in UTC")).toBeVisible();
	const tabs = page.getByRole("tablist", { name: "Routines views" });
	await expect(tabs.getByRole("tab")).toHaveText([
		"Routines",
		"Calendar",
		"History",
	]);
	await expect(tabs.getByRole("tab", { name: "Routines" })).toHaveAttribute(
		"aria-selected",
		"true"
	);
	await expect(page.getByRole("heading", { name: "Active" })).toBeVisible();
	await expect(page.getByRole("heading", { name: "Paused" })).toBeVisible();
	await expect(page.getByTestId("routine-row")).toHaveCount(4);
	await expect(page.getByText("Identity vault health")).toHaveCount(0);
	await expect(row(page, "Nightly sync")).toContainText("Workflow");
	await expect(row(page, "Nightly sync").getByRole("switch")).toHaveCount(0);
	await expect(row(page, "Release watch")).toContainText("Failed");
	await expect(row(page, "Release watch")).toContainText("Release Watch");
	await expect(row(page, "Weekly planning review")).toContainText("Paused");
	await expect(row(page, /Morning research brief/)).toContainText(
		"Weekdays at"
	);
	// The page shows UTC: a routine in UTC names no zone, a routine that keeps
	// its clock in another zone names it, and the raw schedule can be hovered.
	const utcSchedule = row(page, /Morning research brief/).getByTestId(
		"routine-schedule"
	);
	await expect(utcSchedule).toHaveText(/^Weekdays at 9:00(\s?AM)?$/);
	await expect(utcSchedule).toHaveAttribute("title", "0 9 * * 1-5");
	const zonedSchedule = row(page, "Weekly planning review").getByTestId(
		"routine-schedule"
	);
	await expect(zonedSchedule).toHaveText(
		/^Every Friday at 4:30(\s?PM)? Asia\/Singapore$/
	);
	await expect(zonedSchedule).toHaveAttribute(
		"title",
		"30 16 * * 5 (Asia/Singapore)"
	);
	await utcSchedule.hover({ trial: true });
	await expect(page.getByLabel("Agent", { exact: true })).toBeVisible();
	await shot(page, "routines-light");

	const toggle = page.getByRole("switch", { name: "Release watch is active" });
	await expect(toggle).toBeChecked();
	await toggle.click();
	await expect(toggle).not.toBeChecked();
	await expect(page.getByRole("dialog")).toHaveCount(0);
	const puts = (await requests(page)).filter(
		(request) =>
			request.method === "PUT" &&
			request.path === "/heartbeat/jobs/routine-release-watch"
	);
	expect(puts.map((request) => request.body)).toEqual([{ enabled: false }]);
	await expect(row(page, "Release watch")).toContainText("Paused");

	await page.getByRole("button", { name: "More actions" }).click();
	await page.getByRole("menuitem", { name: "Show system jobs" }).click();
	const system = row(page, "Identity vault health");
	await expect(system).toContainText("System");
	await expect(system.getByRole("switch")).toHaveCount(0);
	await expect(
		system.getByRole("button", { name: /^Actions for/ })
	).toHaveCount(0);
});

test("the agent filter narrows the list to one agent", async ({ page }) => {
	await page.addInitScript(() => localStorage.clear());
	await openPage(page);
	await page.getByLabel("Agent", { exact: true }).selectOption("agent-ops");
	await expect(page.getByTestId("routine-row")).toHaveCount(1);
	await expect(row(page, "Weekly planning review")).toBeVisible();
});

test("the chosen tab is kept for the page's tab and the calendar opens on Week", async ({
	page,
}) => {
	await page.addInitScript(() => {
		if (!sessionStorage.getItem("routines-proof-started")) {
			sessionStorage.setItem("routines-proof-started", "1");
			localStorage.clear();
		}
	});
	await openPage(page);
	await page.getByRole("tab", { name: "Calendar" }).click();
	await expect(page.getByRole("tab", { name: "Calendar" })).toHaveAttribute(
		"aria-selected",
		"true"
	);
	await expect(
		page.getByRole("button", { name: "Week", exact: true })
	).toHaveAttribute("aria-pressed", "true");
	expect(
		await page.evaluate(() => localStorage.getItem("ryu:routines-tab"))
	).toBe(JSON.stringify({ routines: "calendar" }));
	await shot(page, "calendar-light");
	await page.reload();
	await expect(page.getByRole("tab", { name: "Calendar" })).toHaveAttribute(
		"aria-selected",
		"true"
	);
});

test("History lists runs of all routines newest first and opens their chat", async ({
	page,
}) => {
	await page.addInitScript(() => localStorage.clear());
	await openPage(page);
	await page.getByRole("tab", { name: "History" }).click();
	const runs = page.getByTestId("routine-run-row");
	await expect(runs).toHaveCount(4);
	await expect(runs.first()).toContainText("Release watch");
	await expect(runs.first()).toContainText("Failed");
	await shot(page, "history-light");
	// The button is named by its visible words and described by its routine.
	const openChat = runs
		.first()
		.getByRole("button", { name: "Open in chat", exact: true });
	await expect(openChat).toHaveAccessibleDescription("Release watch");
	await openChat.click();
	expect(await openedTabs(page)).toContain("/chat");
	expect(
		await page.evaluate(() => Reflect.get(window, "__routinesHubOpenedChats"))
	).toEqual(["chat-release-notes"]);
});

test("one editor creates with an Agent picker and edits from a row", async ({
	page,
}) => {
	await page.addInitScript(() => localStorage.clear());
	await openPage(page);
	await page
		.getByRole("button", { name: "New routine", exact: true })
		.first()
		.click();
	const create = page.getByRole("dialog", { name: "New routine" });
	await expect(create.getByLabel("Agent", { exact: true })).toHaveValue(
		"agent-research"
	);
	await expect(create.getByLabel("Schedule")).toHaveValue("daily");
	await expect(
		create.getByRole("switch", { name: "Ask before each run" })
	).not.toBeChecked();
	await create.getByLabel("Agent", { exact: true }).selectOption("agent-ops");
	await create.getByLabel("Routine name").fill("Inbox sweep");
	await create.getByLabel("Instructions").fill("Sort the inbox.");
	await shot(page, "editor-create");
	await create.getByRole("button", { name: "Create routine" }).click();
	await expect(create).toBeHidden();
	const posts = (await requests(page)).filter(
		(request) =>
			request.method === "POST" && request.path === "/heartbeat/jobs"
	);
	expect(posts.map((request) => request.body)).toEqual([
		{
			enabled: true,
			name: "Inbox sweep",
			require_approval: false,
			schedule: { expr: "0 9 * * *", kind: "cron", tz: "UTC" },
			target: {
				agent_id: "agent-ops",
				conversation_id: null,
				prompt: "Sort the inbox.",
				type: "agent",
			},
		},
	]);
	await expect(row(page, "Inbox sweep")).toBeVisible();

	await row(page, "Weekly planning review")
		.getByRole("button", { name: "Weekly planning review", exact: true })
		.click();
	const edit = page.getByRole("dialog", { name: "Edit routine" });
	await expect(edit.getByLabel("Routine name")).toHaveValue(
		"Weekly planning review"
	);
	await expect(edit.getByLabel("Schedule")).toHaveValue("weekly");
	await expect(edit.getByLabel("Day of week")).toHaveValue("friday");
	await expect(edit.getByLabel("Time zone")).toHaveValue("Asia/Singapore");
	await shot(page, "editor-edit");
	await page.keyboard.press("Escape");
	await expect(edit).toBeHidden();
});

test("the row menu runs, edits and deletes behind a confirmation, and a workflow trigger is read-only", async ({
	page,
}) => {
	await page.addInitScript(() => localStorage.clear());
	await openPage(page);
	await row(page, "Release watch")
		.getByRole("button", { name: "Actions for Release watch" })
		.click();
	await expect(page.getByRole("menuitem", { name: "Run now" })).toBeVisible();
	await expect(page.getByRole("menuitem", { name: "Edit" })).toBeVisible();
	await expect(page.getByRole("menuitem", { name: "Delete" })).toBeVisible();
	await shot(page, "row-menu");
	await page.getByRole("menuitem", { name: "Delete" }).click();
	const confirm = page.getByRole("alertdialog", {
		name: "Delete this routine?",
	});
	await expect(confirm).toBeVisible();
	await confirm.getByRole("button", { name: "Delete routine" }).click();
	await expect(row(page, "Release watch")).toHaveCount(0);

	// A workflow's schedule trigger: no switch, no Run now, no Delete. Its one
	// action opens the workflow, and nothing here asks Core to change or run it.
	const trigger = row(page, "Nightly sync");
	await expect(trigger.getByRole("switch")).toHaveCount(0);
	await trigger
		.getByRole("button", { name: "Actions for Nightly sync" })
		.click();
	await expect(page.getByRole("menuitem")).toHaveText(["Open workflow"]);
	await expect(page.getByRole("menuitem", { name: "Run now" })).toHaveCount(0);
	await expect(page.getByRole("menuitem", { name: "Delete" })).toHaveCount(0);
	await page.getByRole("menuitem", { name: "Open workflow" }).click();
	expect(await openedTabs(page)).toContain("/workflows/flow-nightly");
	const triggerWrites = (await requests(page)).filter(
		(request) =>
			request.method !== "GET" &&
			request.path.includes("wf-sched-flow-nightly-0")
	);
	expect(triggerWrites).toEqual([]);
});

test("a refresh that fails keeps the list and shows a notice with Retry", async ({
	page,
}) => {
	await page.addInitScript(() => localStorage.clear());
	await openPage(page);
	await expect(page.getByTestId("routine-row")).toHaveCount(4);
	const failJobs = (fail: boolean) =>
		page.evaluate((value) => {
			Reflect.set(
				Reflect.get(window, "__routinesHubFixture") as object,
				"failJobs",
				value
			);
		}, fail);
	await failJobs(true);
	await page.getByRole("button", { name: "More actions" }).click();
	await page.getByRole("menuitem", { name: "Refresh" }).click();
	const notice = page.getByTestId("routines-refresh-error");
	await expect(notice).toContainText("We couldn't load your routines.");
	await expect(page.getByTestId("routine-row")).toHaveCount(4);
	await shot(page, "refresh-error");
	await failJobs(false);
	await notice.getByRole("button", { name: "Retry" }).click();
	await expect(notice).toHaveCount(0);
	await expect(page.getByTestId("routine-row")).toHaveCount(4);
});

test("dark theme, the empty state, the narrow window and right to left", async ({
	page,
}) => {
	await page.addInitScript(() => localStorage.clear());
	await openPage(page, "?theme=dark");
	await shot(page, "routines-dark");
	await page.getByRole("tab", { name: "Calendar" }).click();
	await shot(page, "calendar-dark");
	await page.getByRole("tab", { name: "History" }).click();
	await shot(page, "history-dark");

	await page.evaluate(() => localStorage.clear());
	await openPage(page, "?empty=1");
	await expect(page.getByText("No routines yet.")).toBeVisible();
	await expect(
		page.getByRole("button", { name: "New routine", exact: true })
	).toHaveCount(2);
	await shot(page, "empty");

	await page.setViewportSize({ width: APP_MIN_WIDTH, height: 900 });
	await openPage(page);
	const name = row(page, /Morning research brief/).getByRole("button", {
		name: /^Morning research brief/,
	});
	await expect(name).toHaveAttribute(
		"title",
		"Morning research brief with a very long name that truncates"
	);
	const overflow = await page.evaluate(
		() => document.documentElement.scrollWidth - window.innerWidth
	);
	expect(overflow).toBeLessThanOrEqual(0);
	await shot(page, "narrow");

	await page.setViewportSize({ width: 1280, height: 900 });
	await page.goto(`${PROOF_PAGE}?locale=ar`);
	await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
	await expect(page.getByTestId("routine-row")).toHaveCount(4);
	await shot(page, "rtl-ar");
});

test("the agent editor's Triggers tab shows the same rows and links to all routines", async ({
	page,
}) => {
	await page.addInitScript(() => localStorage.clear());
	await page.goto(`${PROOF_PAGE}?view=agent`);
	await expect(page.getByTestId("agent-routine-row")).toHaveCount(1);
	await expect(page.getByTestId("agent-routine-row")).toContainText(
		"Weekdays at"
	);
	await expect(
		page.getByRole("switch", {
			name: "Morning research brief with a very long name that truncates is active",
		})
	).toBeVisible();
	await shot(page, "agent-triggers-tab");
	await page.getByRole("button", { name: "All routines" }).click();
	expect(await openedTabs(page)).toContain("/routines");
});
