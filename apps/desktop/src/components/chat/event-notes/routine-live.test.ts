import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import type { RoutineSnapshot } from "@ryu/blocks/desktop/agent-elements/tools/event-note-logic.ts";
import { formatMessage } from "@ryu/i18n/lite";
import type { LiteralMessage } from "@ryu/i18n/react";
import type { ScheduledJob } from "@/src/lib/api/schedules.ts";

// The reader sits in Singapore (UTC+8, no daylight saving), so every clock
// time below is fixed whatever zone the machine running the test is in.
const { getDisplayLocale, resetTimezone, setTimezonePreference } = await import(
	"@ryu/ui/lib/timezone.ts"
);
const { describeRoutineSchedule, nextCronFire, routineSnapshotFromJob } =
	await import("./routine-live.ts");

beforeAll(() => {
	setTimezonePreference("Asia/Singapore");
});
afterAll(() => {
	resetTimezone();
});

const tl: LiteralMessage = (source, values) => formatMessage(source, values);

/** A clock time or a weekday as Singapore reads it, in the test machine's
 *  language, so no assertion depends on that language. */
function inSingapore(
	instant: number,
	options: Intl.DateTimeFormatOptions
): string {
	return new Intl.DateTimeFormat(getDisplayLocale(), {
		...options,
		timeZone: "Asia/Singapore",
	}).format(new Date(instant));
}
const CLOCK: Intl.DateTimeFormatOptions = {
	hour: "numeric",
	minute: "2-digit",
};

/** Monday 16 November 2026, 00:00 UTC. */
const NOW = Date.UTC(2026, 10, 16, 0, 0, 0);

function job(overrides: Partial<ScheduledJob> = {}): ScheduledJob {
	return {
		appId: null,
		createdAt: "2026-11-01T00:00:00Z",
		enabled: true,
		history: [],
		id: "job-1",
		lastOutcome: null,
		lastRunAt: null,
		name: "Morning brief",
		ownerApp: null,
		requireApproval: false,
		schedule: { expr: "0 9 * * *", kind: "cron", tz: "Europe/Lisbon" },
		system: false,
		target: {
			agentId: "ryu-assistant",
			conversationId: "conv-7",
			prompt: "Summarise my inbox",
			type: "agent",
		},
		updatedAt: "2026-11-01T00:00:00Z",
		...overrides,
	};
}

function routine(overrides: Partial<RoutineSnapshot> = {}): RoutineSnapshot {
	return { ...routineSnapshotFromJob(job()), ...overrides };
}

describe("routineSnapshotFromJob", () => {
	test("reads an agent routine with its chat, zone and last run", () => {
		expect(
			routineSnapshotFromJob(
				job({ lastOutcome: "failure", lastRunAt: "2026-11-15T09:00:04Z" })
			)
		).toEqual({
			agentId: "ryu-assistant",
			conversationId: "conv-7",
			enabled: true,
			id: "job-1",
			lastOutcome: "failure",
			lastRunAt: "2026-11-15T09:00:04Z",
			name: "Morning brief",
			schedule: { expr: "0 9 * * *", kind: "cron", tz: "Europe/Lisbon" },
		});
	});

	test("a cron schedule with no zone keeps a null zone, an interval stays an interval", () => {
		expect(
			routineSnapshotFromJob(
				job({ schedule: { expr: "*/5 * * * *", kind: "cron" } })
			).schedule
		).toEqual({ expr: "*/5 * * * *", kind: "cron", tz: null });
		expect(
			routineSnapshotFromJob(
				job({ schedule: { interval: "30m", kind: "every" } })
			).schedule
		).toEqual({ interval: "30m", kind: "every" });
	});

	test("a workflow job has no agent and no chat to open", () => {
		const snapshot = routineSnapshotFromJob(
			job({ target: { type: "workflow", workflowId: "wf-1" } })
		);
		expect(snapshot.agentId).toBeNull();
		expect(snapshot.conversationId).toBeNull();
	});

	test("an agent routine with no chat and an empty agent id reads as none", () => {
		const snapshot = routineSnapshotFromJob(
			job({ target: { agentId: "", prompt: "x", type: "agent" } })
		);
		expect(snapshot.agentId).toBeNull();
		expect(snapshot.conversationId).toBeNull();
	});
});

describe("nextCronFire", () => {
	test("reads the expression in the routine's own zone", () => {
		// 09:00 in Lisbon on 16 November is 09:00 UTC (winter time).
		expect(
			nextCronFire(
				{ expr: "0 9 * * *", kind: "cron", tz: "Europe/Lisbon" },
				NOW
			)
		).toBe(Date.UTC(2026, 10, 16, 9, 0, 0));
		// 08:00 in Tokyo on the 16th was an hour before NOW, so the next firing
		// is 08:00 Tokyo on the 17th, which is 23:00 UTC on the 16th.
		expect(
			nextCronFire({ expr: "0 8 * * *", kind: "cron", tz: "Asia/Tokyo" }, NOW)
		).toBe(Date.UTC(2026, 10, 16, 23, 0, 0));
	});

	test("an expression with no zone is read in UTC, as Core reads it", () => {
		expect(
			nextCronFire({ expr: "30 6 * * *", kind: "cron", tz: null }, NOW)
		).toBe(Date.UTC(2026, 10, 16, 6, 30, 0));
	});

	test("is null for an expression or a zone the parser refuses", () => {
		expect(
			nextCronFire({ expr: "not a cron", kind: "cron", tz: null }, NOW)
		).toBeNull();
		expect(
			nextCronFire({ expr: "0 9 * * *", kind: "cron", tz: "Mars/Olympus" }, NOW)
		).toBeNull();
	});
});

describe("describeRoutineSchedule", () => {
	test("a daily routine reads with the reader's clock time, not the hour in the expression", () => {
		// 09:00 Lisbon is 17:00 in Singapore.
		const fire = Date.UTC(2026, 10, 16, 9, 0, 0);
		const view = describeRoutineSchedule(routine(), NOW, tl);
		expect(view.nextRunAt).toBe(fire);
		expect(view.scheduleLabel).toBe(`Daily at ${inSingapore(fire, CLOCK)}`);
		// Five in the afternoon, written as 5 or as 17. Never the 9 of the expression.
		expect(view.scheduleLabel).toMatch(/\b(?:5|17)[:.]00/u);
		expect(view.scheduleLabel).not.toMatch(/\b0?9[:.]00/u);
	});

	test("a weekly routine names the reader's weekday", () => {
		// Sunday 23:30 UTC is Monday 07:30 in Singapore.
		const view = describeRoutineSchedule(
			routine({ schedule: { expr: "30 23 * * 0", kind: "cron", tz: null } }),
			NOW,
			tl
		);
		const fire = Date.UTC(2026, 10, 22, 23, 30, 0);
		expect(view.nextRunAt).toBe(fire);
		expect(view.scheduleLabel).toBe(
			`Weekly on ${inSingapore(fire, { weekday: "long" })} at ${inSingapore(fire, CLOCK)}`
		);
		// The weekday is the reader's Monday, not the Sunday of the expression.
		expect(inSingapore(fire, { weekday: "long" })).not.toBe(
			new Intl.DateTimeFormat(getDisplayLocale(), {
				timeZone: "UTC",
				weekday: "long",
			}).format(new Date(fire))
		);
	});

	test("any other expression is shown as written with its zone, and still has a next run", () => {
		const view = describeRoutineSchedule(
			routine({
				schedule: { expr: "*/15 9-17 * * 1-5", kind: "cron", tz: null },
			}),
			NOW,
			tl
		);
		expect(view.scheduleLabel).toBe("*/15 9-17 * * 1-5 (UTC)");
		expect(view.nextRunAt).toBe(Date.UTC(2026, 10, 16, 9, 0, 0));
	});

	test("a paused routine keeps its schedule and has no next run", () => {
		const view = describeRoutineSchedule(routine({ enabled: false }), NOW, tl);
		expect(view.scheduleLabel).toBe(
			`Daily at ${inSingapore(Date.UTC(2026, 10, 16, 9, 0, 0), CLOCK)}`
		);
		expect(view.nextRunAt).toBeNull();
	});

	test("an interval reads as the automations list reads it and has no next run", () => {
		expect(
			describeRoutineSchedule(
				routine({ schedule: { interval: "30m", kind: "every" } }),
				NOW,
				tl
			)
		).toEqual({ nextRunAt: null, scheduleLabel: "Every 30 minutes" });
	});

	test("an expression the parser refuses is shown as written, with no next run", () => {
		expect(
			describeRoutineSchedule(
				routine({ schedule: { expr: "nonsense", kind: "cron", tz: null } }),
				NOW,
				tl
			)
		).toEqual({ nextRunAt: null, scheduleLabel: "nonsense (UTC)" });
	});

	test("a routine with no schedule has an empty label", () => {
		expect(
			describeRoutineSchedule(routine({ schedule: null }), NOW, tl)
		).toEqual({ nextRunAt: null, scheduleLabel: "" });
	});
});
