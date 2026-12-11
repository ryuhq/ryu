import { expect, test } from "@playwright/test";
import {
	type CreateJobBody,
	installCoreFixture,
	makeScreenshot,
	nameRoutine,
	NOW,
	openNewRoutine,
	PROOF_PAGE,
} from "./calendar-automation-proof.fixture.ts";

test("creates a UTC daily agent routine, retains a failed draft, retries, and reads it back", async ({
	page,
}) => {
	await page.clock.install({ time: new Date(NOW) });
	const core = await installCoreFixture(page, {
		failures: [
			{
				method: "POST",
				status: 500,
				error: "Scheduled-job storage is temporarily unavailable.",
			},
		],
	});
	await page.goto(PROOF_PAGE);
	await openNewRoutine(page);

	await expect(page.getByLabel("Agent", { exact: true })).toHaveValue(
		"agent-daily"
	);
	await expect(page.getByLabel("Schedule")).toHaveValue("daily");
	await expect(page.getByLabel("Time", { exact: true })).toHaveValue("09:00");
	await expect(page.getByLabel("Time zone")).toHaveValue("UTC");
	await nameRoutine(page, "Morning digest", "Summarize the day.");
	await page.getByLabel("Time", { exact: true }).fill("14:35");
	await expect(page.getByLabel("Transcript destination")).toHaveValue("new");
	const approvalSwitch = page.getByRole("switch", {
		name: "Ask before each run",
	});
	await approvalSwitch.click();
	await expect(approvalSwitch).toBeChecked();

	await page.getByRole("button", { name: "Create routine" }).click();
	await expect(
		page.getByText("Scheduled-job storage is temporarily unavailable.", {
			exact: true,
		})
	).toBeVisible();
	await expect(page.getByLabel("Time", { exact: true })).toHaveValue("14:35");
	await expect(approvalSwitch).toBeChecked();
	await expect(core.writes).toHaveLength(1);
	expect(core.jobs).toEqual([]);
	const expectedBody: CreateJobBody = {
		enabled: true,
		name: "Morning digest",
		require_approval: true,
		schedule: { expr: "35 14 * * *", kind: "cron", tz: "UTC" },
		target: {
			agent_id: "agent-daily",
			conversation_id: null,
			prompt: "Summarize the day.",
			type: "agent",
		},
	};
	await expect(core.writes[0]).toEqual({
		body: expectedBody,
		method: "POST",
		path: "/heartbeat/jobs",
	});

	const readsBeforeSave = core.jobReads.length;
	const protocolBeforeSave = core.protocol.length;
	const freshRead = page.waitForResponse(
		(response) =>
			new URL(response.url()).pathname === "/heartbeat/jobs" &&
			response.request().method() === "GET" &&
			response.ok()
	);
	await page.getByRole("button", { name: "Create routine" }).click();
	await expect(page.getByRole("dialog")).toBeHidden();
	await expect(
		page.getByRole("button", { name: /Morning digest/ }).first()
	).toBeVisible();
	await expect(core.writes).toHaveLength(2);
	await expect(core.writes[1]).toEqual(core.writes[0]);
	const persistedReadback = await (await freshRead).json();
	expect(persistedReadback).toEqual({
		jobs: [
			{
				created_at: NOW,
				enabled: true,
				history: [],
				id: "job-proof-1",
				last_outcome: null,
				last_run_at: null,
				name: "Morning digest",
				owner_app: null,
				require_approval: true,
				schedule: { expr: "35 14 * * *", kind: "cron", tz: "UTC" },
				target: {
					agent_id: "agent-daily",
					prompt: "Summarize the day.",
					type: "agent",
				},
				updated_at: NOW,
			},
		],
	});
	expect(core.jobReads.length).toBeGreaterThan(readsBeforeSave);
	const accepted = core.protocol
		.slice(protocolBeforeSave)
		.findIndex(
			(event) =>
				event.event === "accepted-write" &&
				event.method === "POST" &&
				event.path === "/heartbeat/jobs" &&
				event.status === 200
		);
	expect(accepted).toBeGreaterThanOrEqual(0);
	expect(core.protocol.slice(protocolBeforeSave + accepted + 1)).toContainEqual(
		{ event: "read-request", method: "GET", path: "/heartbeat/jobs" }
	);

	await makeScreenshot(page, "calendar-automation-create-proof.png");
});

test("changes agent, transcript chat, and weekly UTC day/time in the Calendar routine", async ({
	page,
}) => {
	await page.clock.install({ time: new Date("2026-10-01T06:00:00.000Z") });
	const core = await installCoreFixture(page);
	await page.goto(`${PROOF_PAGE}?agent=agent-release`);
	await openNewRoutine(page);

	const agentSelect = page.getByLabel("Agent", { exact: true });
	await expect(agentSelect).toHaveValue("agent-release");
	await nameRoutine(page, "Release digest", "List what shipped this week.");
	await page.getByLabel("Schedule").selectOption("weekly");
	await page.getByLabel("Day of week").selectOption("thursday");
	await page.getByLabel("Time", { exact: true }).fill("07:45");
	await page.getByLabel("Transcript destination").selectOption("existing");
	const chatSelect = page.getByLabel("Persistent chat");
	// The editor never picks a persistent chat on its own.
	await expect(chatSelect).toHaveValue("");
	await chatSelect.selectOption("chat-release-secondary");
	await expect(chatSelect).toHaveValue("chat-release-secondary");
	// A chat belongs to one agent, so switching agents drops the choice.
	await agentSelect.selectOption("agent-daily");
	await expect(agentSelect).toHaveValue("agent-daily");
	await expect(chatSelect).toHaveValue("");
	await chatSelect.selectOption("chat-daily-primary");
	await expect(chatSelect).toHaveValue("chat-daily-primary");
	await agentSelect.selectOption("agent-release");
	await expect(agentSelect).toHaveValue("agent-release");
	await expect(chatSelect).toHaveValue("");
	await chatSelect.selectOption("chat-release-secondary");
	await expect(chatSelect).toHaveValue("chat-release-secondary");
	await expect(
		page.getByText(
			"Every firing appends to the selected chat, including when it was started from that chat.",
			{ exact: true }
		)
	).toBeVisible();
	await expect(
		page.getByRole("switch", { name: "Ask before each run" })
	).not.toBeChecked();

	const readsBeforeSave = core.jobReads.length;
	const protocolBeforeSave = core.protocol.length;
	const freshRead = page.waitForResponse(
		(response) =>
			new URL(response.url()).pathname === "/heartbeat/jobs" &&
			response.request().method() === "GET" &&
			response.ok()
	);
	await page.getByRole("button", { name: "Create routine" }).click();
	await expect(page.getByRole("dialog")).toBeHidden();
	await expect(
		page.getByRole("button", { name: /Release digest/ }).first()
	).toBeVisible();
	const expectedBody = {
		enabled: true,
		name: "Release digest",
		require_approval: false,
		schedule: { expr: "45 7 * * 4", kind: "cron", tz: "UTC" },
		target: {
			agent_id: "agent-release",
			conversation_id: "chat-release-secondary",
			prompt: "List what shipped this week.",
			type: "agent",
		},
	} satisfies CreateJobBody;
	await expect(core.writes).toHaveLength(1);
	await expect(core.writes[0]).toEqual({
		body: expectedBody,
		method: "POST",
		path: "/heartbeat/jobs",
	});
	const persistedReadback = await (await freshRead).json();
	expect(persistedReadback).toEqual({
		jobs: [
			{
				created_at: NOW,
				enabled: true,
				history: [],
				id: "job-proof-1",
				last_outcome: null,
				last_run_at: null,
				name: "Release digest",
				owner_app: null,
				require_approval: false,
				schedule: { expr: "45 7 * * 4", kind: "cron", tz: "UTC" },
				target: {
					agent_id: "agent-release",
					conversation_id: "chat-release-secondary",
					prompt: "List what shipped this week.",
					type: "agent",
				},
				updated_at: NOW,
			},
		],
	});
	expect(core.jobReads.length).toBeGreaterThan(readsBeforeSave);
	const accepted = core.protocol
		.slice(protocolBeforeSave)
		.findIndex(
			(event) =>
				event.event === "accepted-write" &&
				event.method === "POST" &&
				event.path === "/heartbeat/jobs" &&
				event.status === 200
		);
	expect(accepted).toBeGreaterThanOrEqual(0);
	expect(core.protocol.slice(protocolBeforeSave + accepted + 1)).toContainEqual(
		{ event: "read-request", method: "GET", path: "/heartbeat/jobs" }
	);

	await makeScreenshot(page, "calendar-automation-persistent-chat-proof.png");
});

test("creates intervals, surfaces Core cron validation, and discards drafts on Cancel or Escape", async ({
	page,
}) => {
	await page.clock.install({ time: new Date(NOW) });
	const core = await installCoreFixture(page, {
		failures: [
			{
				method: "POST",
				cron: "not a cron",
				status: 400,
				error: "Invalid cron expression: expected five fields.",
			},
		],
	});
	await page.goto(PROOF_PAGE);
	await openNewRoutine(page);
	await nameRoutine(page, "Hourly check", "Check the queue.");
	await page.getByLabel("Schedule").selectOption("hourly");
	await expect(page.getByLabel("Time", { exact: true })).toHaveCount(0);
	await page.getByRole("button", { name: "Create routine" }).click();
	await expect(
		page.getByRole("button", { name: /Hourly check/ }).first()
	).toBeVisible();
	await expect(core.writes[0]).toEqual({
		body: {
			enabled: true,
			name: "Hourly check",
			require_approval: false,
			schedule: { interval: "1h", kind: "every" },
			target: {
				agent_id: "agent-daily",
				conversation_id: null,
				prompt: "Check the queue.",
				type: "agent",
			},
		},
		method: "POST",
		path: "/heartbeat/jobs",
	});

	await openNewRoutine(page);
	await nameRoutine(page, "Custom check", "Check the queue.");
	await page.getByLabel("Schedule").selectOption("custom");
	const cronField = page.getByLabel("Cron expression");
	await page.getByRole("button", { name: "Create routine" }).click();
	await expect(
		page.getByText("Enter a cron expression or interval.", { exact: true })
	).toBeVisible();
	await expect(core.writes).toHaveLength(1);

	await cronField.fill("not a cron");
	await page.getByRole("button", { name: "Create routine" }).click();
	await expect(
		page.getByText("Invalid cron expression: expected five fields.", {
			exact: true,
		})
	).toBeVisible();
	await expect(cronField).toHaveValue("not a cron");
	await expect(core.writes).toHaveLength(2);
	await expect(core.writes[1]).toEqual({
		body: {
			enabled: true,
			name: "Custom check",
			require_approval: false,
			schedule: { expr: "not a cron", kind: "cron", tz: "UTC" },
			target: {
				agent_id: "agent-daily",
				conversation_id: null,
				prompt: "Check the queue.",
				type: "agent",
			},
		},
		method: "POST",
		path: "/heartbeat/jobs",
	});

	await page.keyboard.press("Escape");
	await expect(page.getByRole("dialog")).toBeHidden();
	await openNewRoutine(page);
	await expect(
		page.getByText("Invalid cron expression: expected five fields.")
	).toHaveCount(0);
	await expect(page.getByLabel("Schedule")).toHaveValue("daily");
	await expect(page.getByLabel("Time", { exact: true })).toHaveValue("09:00");
	await expect(page.getByLabel("Routine name")).toHaveValue("");
	await expect(page.getByLabel("Transcript destination")).toHaveValue("new");
	await expect(
		page.getByRole("switch", { name: "Ask before each run" })
	).not.toBeChecked();

	await page.getByLabel("Schedule").selectOption("weekends");
	await page.getByLabel("Time", { exact: true }).fill("18:20");
	await page.getByRole("button", { name: "Cancel", exact: true }).click();
	await expect(page.getByRole("dialog")).toBeHidden();
	await openNewRoutine(page);
	await expect(page.getByLabel("Schedule")).toHaveValue("daily");
	await expect(page.getByLabel("Time", { exact: true })).toHaveValue("09:00");
	await expect(page.getByLabel("Transcript destination")).toHaveValue("new");

	await nameRoutine(page, "Weekday check", "Check the queue.");
	await page.getByLabel("Schedule").selectOption("custom");
	await page.getByLabel("Cron expression").fill("15 8 * * 1-5");
	await page.getByRole("button", { name: "Create routine" }).click();
	await expect(page.getByRole("dialog")).toBeHidden();
	await expect(
		page.getByRole("button", { name: /Weekday check/ }).first()
	).toBeVisible();
	await expect(core.writes).toHaveLength(3);
	await expect(core.writes[2]).toEqual({
		body: {
			enabled: true,
			name: "Weekday check",
			require_approval: false,
			schedule: { expr: "15 8 * * 1-5", kind: "cron", tz: "UTC" },
			target: {
				agent_id: "agent-daily",
				conversation_id: null,
				prompt: "Check the queue.",
				type: "agent",
			},
		},
		method: "POST",
		path: "/heartbeat/jobs",
	});
	// Each save is its own routine: no per-agent slot replaces the first one.
	await expect
		.poll(() => core.jobReads.at(-1)?.[1]?.schedule)
		.toEqual({ expr: "15 8 * * 1-5", kind: "cron", tz: "UTC" });
	expect(core.jobs).toHaveLength(2);
	expect(core.jobs.map((job) => job.id)).toEqual([
		"job-proof-1",
		"job-proof-2",
	]);
	expect(core.jobReads.at(-1)?.[1]).toMatchObject({
		name: "Weekday check",
		schedule: { expr: "15 8 * * 1-5", kind: "cron", tz: "UTC" },
	});
});
